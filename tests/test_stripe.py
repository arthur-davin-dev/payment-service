import hashlib
import hmac
import json
import time
from datetime import UTC, datetime, timedelta
from unittest.mock import patch
from uuid import uuid4

from pydantic import SecretStr

from app.clients.stripe import CheckoutSession, StripeClient, StripeUnavailable
from tests.test_payments import DatabaseTestCase


class StripeTests(DatabaseTestCase):
    async def asyncSetUp(self):
        await super().asyncSetUp()
        self.order_id = str(uuid4())
        self.ecommerce.get_order.return_value["price"]["amount"] = "1.23"
        self.settings.enable_stripe = True
        self.settings.stripe_secret_key = SecretStr("sk_test_dummy")
        self.settings.stripe_publishable_key = "pk_test_dummy"
        self.settings.stripe_webhook_secret = SecretStr("whsec_dummy")
        self.enterContext(patch("app.services.stripe.get_settings", return_value=self.settings))

    async def checkout(self, mode="elements", *, order_id=None):
        order_id = order_id or self.order_id
        hosted = mode == "hosted_page"
        checkout = CheckoutSession(
            id=f"cs_test_{mode}",
            expires_at=datetime.now(UTC) + timedelta(hours=1),
            client_secret=None if hosted else "browser_only",
            url="https://checkout.stripe.com/example" if hosted else None,
        )
        with patch.object(StripeClient, "create_session", return_value=checkout) as create:
            response = await self.api.post(
                "/api/payments",
                json={"method": "STRIPE", "order_id": order_id, "amount": "1.23", "ui_mode": mode},
            )
            self.assertEqual(response.status_code, 201, response.text)
            self.assertEqual(create.await_args.kwargs["ui_mode"], mode)
        payment = response.json()
        self.assertNotIn("sk_test_", response.text)
        self.assertNotIn("whsec_", response.text)
        self.assertEqual(payment["client_secret"], checkout.client_secret)
        self.assertEqual(payment["checkout_url"], checkout.url)
        self.assertEqual(payment["status"], "PENDING")
        self.id = payment["id"]
        self.session = {
            "object": "checkout.session",
            "id": checkout.id,
            "mode": "payment",
            "metadata": {"payment_id": str(self.id), "order_id": order_id},
            "client_reference_id": str(self.id),
            "currency": "usd",
            "amount_total": 123,
            "payment_status": "paid",
        }

    async def status(self):
        result = await self.api.get(f"/api/payments/{self.id}")
        self.assertNotIn("client_secret", result.text)
        return result.json()["status"]

    async def notify(
        self, event_type="checkout.session.completed", *, valid=True, age=0, **changes
    ):
        timestamp = int(time.time()) - age
        payload = json.dumps(
            {
                "id": "evt_test",
                "object": "event",
                "type": event_type,
                "livemode": False,
                "data": {"object": self.session | changes},
            }
        )
        signature = hmac.new(
            b"whsec_dummy", f"{timestamp}.{payload}".encode(), hashlib.sha256
        ).hexdigest()
        response = await self.api.post(
            "/api/payments/webhooks/stripe",
            content=payload if valid else payload + " ",
            headers={
                "Stripe-Signature": f"t={timestamp},v1={signature}",
                "Content-Type": "application/json",
            },
        )
        return response.status_code

    async def test_checkout_modes(self):
        for mode in ("elements", "form", "embedded_page", "hosted_page"):
            with self.subTest(mode=mode):
                await self.checkout(mode, order_id=str(uuid4()))
                self.assertEqual(await self.status(), "PENDING")

    async def test_cancel_before_switching_methods(self):
        await self.checkout()
        self.assertEqual((await self.api.post(
            "/api/payments", json={"method": "BAKONG", "order_id": self.order_id}
        )).status_code, 409)
        session = CheckoutSession(
            id=self.session["id"], expires_at=datetime.now(UTC), status="complete"
        )
        with patch.object(StripeClient, "expire_session", return_value=session) as expire:
            self.assertEqual((await self.api.post(f"/api/payments/{self.id}/cancel")).status_code, 409)
            self.assertEqual(await self.status(), "PENDING")
            expire.return_value = session.model_copy(update={"status": "expired"})
            self.assertEqual((await self.api.post(f"/api/payments/{self.id}/cancel")).status_code, 200)
        self.assertEqual(await self.status(), "EXPIRED")
        self.assertEqual((await self.api.post(
            "/api/payments", json={"method": "BAKONG", "order_id": self.order_id}
        )).status_code, 201)

    async def test_resume_after_ambiguous_create_failure(self):
        checkout = CheckoutSession(
            id="cs_recovered", expires_at=datetime.now(UTC) + timedelta(hours=1),
            client_secret="browser_only", ui_mode="elements"
        )
        body = {"method": "STRIPE", "order_id": self.order_id}
        with patch.object(StripeClient, "create_session", side_effect=[StripeUnavailable(), checkout]) as create:
            self.assertEqual((await self.api.post("/api/payments", json=body)).status_code, 503)
            first_id = create.await_args.kwargs["payment_id"]
            active = (await self.api.get(f"/api/payments/orders/{self.order_id}/active")).json()
            self.assertEqual(active["id"], first_id)
            resumed = await self.api.post("/api/payments", json=body)
            self.assertEqual(resumed.status_code, 201, resumed.text)
            self.assertEqual(resumed.json()["id"], first_id)
            self.assertEqual(create.await_args.kwargs["payment_id"], first_id)

    async def test_signature_replay_and_delayed_payment(self):
        await self.checkout()
        self.assertEqual(await self.notify(valid=False), 400)
        self.assertEqual(await self.notify(age=600), 400)
        self.assertEqual(await self.notify(payment_status="unpaid"), 200)
        self.assertEqual(await self.status(), "PENDING")
        for event in ("async_payment_succeeded", "async_payment_succeeded", "expired"):
            self.assertEqual(await self.notify("checkout.session." + event), 200)
            self.assertEqual(await self.status(), "PAID")

    async def test_mismatched_session(self):
        await self.checkout()
        for change in [
            {"amount_total": 122},
            {"currency": "khr"},
            {"client_reference_id": "other"},
            {"metadata": {}},
        ]:
            self.assertEqual(await self.notify(**change), 400)
        self.assertEqual(await self.notify(id="cs_unrelated"), 200)
        self.assertEqual(await self.status(), "PENDING")
        self.assertEqual(await self.notify(), 200)
        self.assertEqual(await self.status(), "PAID")

    async def test_failure_and_expiry(self):
        await self.checkout()
        self.assertEqual(
            await self.notify("checkout.session.async_payment_failed", payment_status="unpaid"), 200
        )
        self.assertEqual(await self.status(), "FAILED")
        await self.checkout("form")
        self.assertEqual(
            await self.notify("checkout.session.expired", payment_status="unpaid"), 200
        )
        self.assertEqual(await self.status(), "EXPIRED")
