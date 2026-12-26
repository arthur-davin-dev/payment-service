import asyncio
import hashlib
import json
import os
import unittest
from datetime import UTC, datetime
from decimal import Decimal
from unittest.mock import patch

import httpx

from app.clients.bakong import BakongClient
from app.config import Settings
from app.main import app
from app.services.khqr import crc16_ccitt_false, generate_dynamic_khqr, tlv
from app.services.md5 import md5_hex

MD5 = "f" * 32
HASH = "a" * 64
TRANSFER = {"hash": HASH, "toAccountId": "shop@bank", "amount": 1, "currency": "USD"}


def reply(data=None, error=None):
    return httpx.Response(
        200,
        json={
            "responseCode": int(error is not None),
            "errorCode": error,
            "responseMessage": "test",
            "data": data,
        },
    )


class KHQRTests(unittest.TestCase):
    def test_encoding(self):
        self.assertEqual(tlv("01", "12"), "010212")
        self.assertEqual(crc16_ccitt_false(b"123456789"), 0x29B1)
        for length in (0, 1, 55, 56, 63, 64, 65, 120, 250):
            data = bytes(range(length))
            self.assertEqual(md5_hex(data), hashlib.md5(data, usedforsecurity=False).hexdigest())

    def test_dynamic_fields(self):
        args = {
            "account_id": "shop@bank",
            "bill_number": "PAY-1",
            "merchant_name": "Shop",
            "merchant_city": "Phnom Penh",
            "expiry_seconds": 300,
            "now": datetime(2026, 1, 1, tzinfo=UTC),
        }
        for currency, amount, fields in [
            ("USD", "1.25", "530384054041.25"),
            ("KHR", "100", "53031165403100"),
        ]:
            payload, digest, expiry = generate_dynamic_khqr(
                **args, amount=Decimal(amount), currency=currency
            )
            self.assertTrue(payload.startswith("00020101021229130009shop@bank"))
            self.assertIn(fields, payload)
            self.assertIn("62090105PAY-1993400131767225600000011317672259000006304", payload)
            self.assertEqual(int(expiry.timestamp()), 1767225900)
            self.assertEqual(crc16_ccitt_false(payload[:-4].encode()), int(payload[-4:], 16))
            self.assertEqual(
                digest, hashlib.md5(payload.encode(), usedforsecurity=False).hexdigest()
            )
        with self.assertRaises(ValueError):
            generate_dynamic_khqr(**args, amount=Decimal("1.25"), currency="KHR")

    def test_existing_env_names(self):
        with patch.dict(
            os.environ,
            {
                "KHQR_ACCOUNT_ID": "shop@bank",
                "BAKONG_ACCESS_TOKEN": "abc",
                "KHQR_NAME": "Shop",
            },
            clear=True,
        ):
            settings = Settings(_env_file=None)
        self.assertEqual(settings.bakong_token, "abc")
        self.assertEqual(settings.bakong_account_id, "shop@bank")
        self.assertEqual(settings.bakong_merchant_name, "Shop")


class MockAPI(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.settings = Settings(
            _env_file=None,
            bakong_token="old",
            bakong_email="shop@example.com",
            bakong_account_id="shop@bank",
            bakong_admin_key="local-admin",
            bakong_currency="USD",
        )
        self.enterContext(patch("app.routers.bakong.get_settings", return_value=self.settings))
        self.enterContext(patch("app.services.payments.get_settings", return_value=self.settings))
        self.calls = []
        self.replies = []

        async def respond(request):
            self.calls.append(
                (
                    request.method,
                    request.url.path,
                    json.loads(request.content),
                    request.headers.get("Authorization"),
                )
            )
            await asyncio.sleep(0)
            return self.replies.pop(0)

        upstream = await self.enterAsyncContext(
            httpx.AsyncClient(
                base_url="https://mock.invalid", transport=httpx.MockTransport(respond)
            )
        )
        self.client = BakongClient(self.settings, upstream)
        self.enterContext(patch.object(app.state, "bakong_client", self.client, create=True))
        self.api = await self.enterAsyncContext(
            httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")
        )
        self.headers = {"X-Bakong-Admin-Key": "local-admin"}

    async def operation(self, name, body=None):
        return await self.api.post("/api/bakong/v1/" + name, json=body, headers=self.headers)


class BakongTests(MockAPI):
    async def test_ten_operations(self):
        cases = [
            ("renew_token", None, {"token": "renewed"}),
            (
                "generate_deeplink_by_qr",
                {"qr": "abc"},
                {"shortLink": "https://example.com/a"},
            ),
            ("check_transaction_by_md5", {"md5": MD5}, TRANSFER),
            ("check_transaction_by_hash", {"hash": HASH}, TRANSFER),
            (
                "check_transaction_by_short_hash",
                {"hash": HASH[:8], "amount": 1, "currency": "USD"},
                TRANSFER,
            ),
            ("check_bakong_account", {"accountId": "shop@bank"}, None),
            (
                "check_transaction_by_instruction_ref",
                {"instructionRef": "ABC"},
                TRANSFER,
            ),
            ("check_transaction_by_external_ref", {"externalRef": "ABC"}, TRANSFER),
            (
                "check_transaction_by_md5_list",
                [MD5],
                [{"md5": MD5, "status": "SUCCESS", "data": TRANSFER}],
            ),
            (
                "check_transaction_by_hash_list",
                [HASH],
                [{"hash": HASH, "status": "NOT_FOUND", "data": None}],
            ),
        ]
        for name, body, data in cases:
            with self.subTest(name=name):
                self.replies.append(reply(data))
                response = await self.operation(name, body)
                self.assertEqual(response.status_code, 200, response.text)
                requires_token = name not in {"renew_token", "generate_deeplink_by_qr"}
                self.assertEqual(
                    self.calls[-1],
                    (
                        "POST",
                        "/v1/" + name,
                        body or {"email": "shop@example.com"},
                        "Bearer renewed" if requires_token else None,
                    ),
                )
                if name == "renew_token":
                    self.assertIsNone(response.json()["data"])
                    self.assertNotIn("token", response.text)

    async def test_authorization_and_validation(self):
        url = "/api/bakong/v1/check_transaction_by_md5_list"
        self.assertEqual((await self.api.post(url, json=[MD5])).status_code, 401)
        for invalid in [[], [MD5] * 51, [""], {"md5": [MD5]}]:
            self.assertEqual(
                (await self.api.post(url, json=invalid, headers=self.headers)).status_code,
                422,
            )
        self.assertFalse(self.calls)

    async def test_retry_once(self):
        self.replies.extend([httpx.Response(401), reply({"token": "new"}), httpx.Response(401)])
        response = await self.operation("check_transaction_by_md5", {"md5": MD5})
        self.assertEqual(response.status_code, 502)
        self.assertEqual([c[3] for c in self.calls], ["Bearer old", None, "Bearer new"])
        self.assertEqual(self.calls[0][1:3], self.calls[2][1:3])
        self.assertEqual(self.calls[1][1], "/v1/renew_token")

    async def test_concurrent_renewal(self):
        self.replies.extend(
            [
                httpx.Response(401),
                httpx.Response(401),
                reply({"token": "new"}),
                reply(),
                reply(),
            ]
        )
        responses = await asyncio.gather(
            *(self.client.check_bakong_account("shop@bank") for _ in range(2))
        )
        self.assertEqual([r.responseCode for r in responses], [0, 0])
        self.assertEqual(
            [c[3] for c in self.calls],
            ["Bearer old", "Bearer old", None, "Bearer new", "Bearer new"],
        )

    async def test_limits_and_sanitized_errors(self):
        self.settings.bakong_daily_request_limit = 2
        self.replies.extend([reply({"token": "secret"}), httpx.Response(429)])
        for status in [502, 429, 429]:
            response = await self.operation("check_transaction_by_md5", {"md5": MD5})
            self.assertEqual(response.status_code, status)
            self.assertNotIn("secret", response.text)
        self.assertEqual(len(self.calls), 2)
