import asyncio
import os
import shutil
import subprocess
import unittest
from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock, patch
from uuid import uuid4

from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.schema import CreateSchema, DropSchema

from app.clients.ecommerce import EcommerceServiceError, OrderNotAccessible
from app.database import reserve_bakong_request
from app.main import app
from app.models import Base, Payment
from app.services.payments import sync_paid_orders
from tests.test_bakong import HASH, TRANSFER, MockAPI, reply


@unittest.skipUnless(
    os.getenv("TEST_DATABASE_URL"), "Set TEST_DATABASE_URL to run PostgreSQL tests"
)
class DatabaseTestCase(MockAPI):
    async def asyncSetUp(self):
        await super().asyncSetUp()
        # Each test has a unique schema, even if the database already contains payments.
        schema = "test_" + uuid4().hex
        engine = create_async_engine(
            os.environ["TEST_DATABASE_URL"],
            connect_args={"server_settings": {"search_path": schema}},
        )
        self.addAsyncCleanup(engine.dispose)
        async with engine.begin() as connection:
            await connection.execute(CreateSchema(schema))
            await connection.run_sync(Base.metadata.create_all)

        async def cleanup():
            async with engine.begin() as connection:
                await connection.execute(DropSchema(schema, cascade=True))

        self.addAsyncCleanup(cleanup)
        self.sessions = async_sessionmaker(engine, expire_on_commit=False)
        self.enterContext(patch("app.database.SessionLocal", self.sessions))
        self.client._reserve_request = reserve_bakong_request
        self.enterContext(patch("app.routers.payments.get_settings", return_value=self.settings))
        self.api.headers["Authorization"] = "Bearer test-customer"
        self.enterContext(patch(
            "app.dependencies.verify_access_token", return_value={"sub": "demo-customer"}
        ))
        self.ecommerce = AsyncMock()
        self.ecommerce.get_order.return_value = {
            "orderStatus": "PENDING", "price": {"amount": "1.00"}, "currency": "USD"
        }
        self.enterContext(patch.object(app.state, "ecommerce_client", self.ecommerce, create=True))



class PaymentTests(DatabaseTestCase):
    async def create(self):
        response = await self.api.post(
            "/api/payments", json={"order_id": uuid4().hex, "amount": "1.00"}
        )
        self.assertEqual(response.status_code, 201, response.text)
        self.assertEqual(response.json()["merchant_name"], self.settings.bakong_merchant_name)
        self.assertEqual(response.json()["status"], "PENDING")
        return response.json()["id"]

    async def test_missing_payment(self):
        responses = [
            await self.api.get("/api/payments/1"),
            await self.api.post("/api/payments/1/check"),
            await self.api.post("/api/payments/check-batch", json={"payment_ids": [1]}),
        ]
        for response in responses:
            self.assertEqual(response.status_code, 404)
            self.assertEqual(response.json(), {"detail": "Payment not found"})
        self.assertFalse(self.calls)

    async def test_paid_and_replay(self):
        payment = await self.create()
        url = f"/api/payments/{payment}"
        qr = (await self.api.get(url + "/qr/data")).json()
        png = await self.api.get(url + "/qr")
        self.assertEqual(png.headers["content-type"], "image/png")
        self.assertTrue(png.content.startswith(b"\x89PNG"))
        if shutil.which("zbarimg"):
            scanned = await asyncio.to_thread(
                subprocess.check_output,
                ["zbarimg", "--quiet", "--raw", "-"],
                input=png.content,
            )
            self.assertEqual(scanned.strip().decode(), qr["qr_payload"])
        self.replies.extend([reply(TRANSFER), reply(TRANSFER)])
        paid = (await self.api.post(url + "/check")).json()
        self.assertEqual(paid["status"], "PAID")
        self.assertEqual((await self.api.get(url + "/qr")).status_code, 410)
        self.assertEqual(paid["transaction_reference"], HASH)
        self.assertEqual(self.calls[0][2], {"md5": qr["qr_md5"]})
        self.assertEqual((await self.api.get(url)).json(), paid)
        self.assertEqual((await self.api.post(url + "/check")).json(), paid)
        other = await self.create()
        self.assertEqual((await self.api.post(f"/api/payments/{other}/check")).status_code, 409)
        self.assertEqual((await self.api.get(f"/api/payments/{other}")).json()["status"], "PENDING")

    async def test_mismatches_and_failed(self):
        for mismatch in [
            {"amount": "1.01"},
            {"currency": "KHR"},
            {"toAccountId": "other@bank"},
            None,
        ]:
            payment = await self.create()
            self.replies.append(reply(TRANSFER | mismatch) if mismatch else reply(error=3))
            result = await self.api.post(f"/api/payments/{payment}/check")
            self.assertEqual(result.json()["status"], "FAILED")

    async def test_pending_poll_and_expiration(self):
        payment = await self.create()
        url = f"/api/payments/{payment}/check"
        self.replies.append(reply(error=1))
        results = await asyncio.gather(self.api.post(url), self.api.post(url))
        self.assertTrue(all(r.json()["status"] == "PENDING" for r in results))
        async with self.sessions.begin() as session:
            row = await session.get(Payment, payment)
            row.expires_at = datetime.now(UTC) - timedelta(seconds=1)
        self.assertEqual((await self.api.post(url)).json()["status"], "PENDING")
        async with self.sessions.begin() as session:
            row = await session.get(Payment, payment)
            row.last_checked_at = None
        self.replies.append(reply(error=1))
        self.assertEqual((await self.api.post(url)).json()["status"], "EXPIRED")
        self.assertEqual(len(self.calls), 2)

    async def test_order_total_auth_and_duplicate_attempts(self):
        order_id = str(uuid4())
        body = {"order_id": order_id, "method": "BAKONG"}
        anonymous = await self.api.post(
            "/api/payments", json=body, headers={"Authorization": ""}
        )
        self.assertEqual(anonymous.status_code, 401)
        tampered = await self.api.post("/api/payments", json=body | {"amount": "0.01"})
        self.assertEqual(tampered.status_code, 422)
        responses = await asyncio.gather(
            self.api.post("/api/payments", json=body),
            self.api.post("/api/payments", json=body | {"order_id": order_id.upper()}),
        )
        self.assertEqual(sorted(response.status_code for response in responses), [201, 409])
        active = await self.api.get(f"/api/payments/orders/{order_id}/active")
        self.assertEqual(active.json()["amount"], "1.00")
        self.ecommerce.get_order.side_effect = OrderNotAccessible
        self.assertEqual((await self.api.get(f"/api/payments/{active.json()['id']}")).status_code, 404)

    async def test_bakong_confirmation_after_qr_expiry_and_order_sync_retry(self):
        payment = await self.create()
        async with self.sessions.begin() as session:
            row = await session.get(Payment, payment)
            row.expires_at = datetime.now(UTC) - timedelta(seconds=1)
        url = f"/api/payments/{payment}"
        self.assertEqual((await self.api.get(url + "/qr")).status_code, 410)
        self.replies.append(reply(TRANSFER))
        self.ecommerce.mark_order_paid.side_effect = EcommerceServiceError("temporarily unavailable")
        paid = (await self.api.post(url + "/check")).json()
        self.assertEqual(paid["status"], "PAID")
        self.assertIsNone(paid["order_synced_at"])
        self.ecommerce.mark_order_paid.side_effect = None
        async with self.sessions() as session:
            await sync_paid_orders(session, self.ecommerce)
        self.assertIsNotNone((await self.api.get(url)).json()["order_synced_at"])

    async def test_batch_matches_md5(self):
        ids = [await self.create() for _ in range(3)]
        digests = [(await self.api.get(f"/api/payments/{i}/qr/data")).json()["qr_md5"] for i in ids]
        self.replies.append(
            reply(
                [
                    {"md5": digests[2], "status": "FAILED"},
                    {"md5": digests[1], "status": "SUCCESS", "data": TRANSFER},
                    {"md5": digests[0], "status": "NOT_FOUND"},
                ]
            )
        )
        response = await self.api.post("/api/payments/check-batch", json={"payment_ids": ids})
        self.assertEqual([r["status"] for r in response.json()], ["PENDING", "PAID", "FAILED"])
        self.assertEqual(len(self.calls), 1)
        self.assertEqual(self.calls[0][1:3], ("/v1/check_transaction_by_md5_list", digests))

    async def test_atomic_quota(self):
        day = datetime.now(UTC).date()
        attempts = await asyncio.gather(*(reserve_bakong_request(day, 2) for _ in range(6)))
        self.assertEqual(sum(attempts), 2)
        self.assertTrue(await reserve_bakong_request(day + timedelta(days=1), 2))
