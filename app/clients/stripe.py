from datetime import UTC, datetime
from decimal import Decimal
from typing import Literal
from hashlib import sha256

import stripe
from pydantic import BaseModel, Field

from app.config import Settings
from app.schemas.payment import StripeMode

API_VERSION = "2026-03-25.dahlia"


class StripeUnavailable(Exception):
    pass


class InvalidWebhook(Exception):
    pass


class CheckoutSession(BaseModel):
    id: str
    client_secret: str | None = Field(default=None, repr=False)
    url: str | None = None
    expires_at: datetime
    status: Literal["open", "complete", "expired"] = "open"
    ui_mode: StripeMode | None = None


class StripeClient:
    """Checkout Sessions and signed events for a single Stripe sandbox."""

    def __init__(self, settings: Settings):
        self.settings = settings

    def _client(self) -> stripe.StripeClient:
        key = self.settings.stripe_secret_key.get_secret_value()
        if not key.startswith("sk_test_"):
            raise StripeUnavailable("Configure a Stripe test secret key")
        return stripe.StripeClient(key, stripe_version=API_VERSION, max_network_retries=1)

    @staticmethod
    def _checkout(result: stripe.checkout.Session) -> CheckoutSession:
        return CheckoutSession(
            id=result.id,
            client_secret=result.client_secret,
            url=result.url,
            expires_at=datetime.fromtimestamp(result.expires_at, UTC),
            status=result.status,
            ui_mode=result.ui_mode,
        )

    async def get_session(self, session_id: str) -> CheckoutSession:
        try:
            result = await self._client().v1.checkout.sessions.retrieve_async(session_id)
        except stripe.StripeError as exc:
            raise StripeUnavailable("Stripe could not load checkout") from exc
        return self._checkout(result)

    async def expire_session(self, session_id: str) -> CheckoutSession:
        try:
            result = await self._client().v1.checkout.sessions.expire_async(session_id)
        except stripe.InvalidRequestError:
            # Stripe can reject expiry because the session was completed or expired concurrently.
            return await self.get_session(session_id)
        except stripe.StripeError as exc:
            raise StripeUnavailable("Stripe could not cancel checkout") from exc
        return self._checkout(result)

    async def create_session(
        self, *, payment_id: int, order_id: str, amount: Decimal, ui_mode: StripeMode
    ) -> CheckoutSession:
        client = self._client()
        return_url = f"{self.settings.checkout_url.rstrip('/')}/?payment_id={payment_id}"
        params = {
            "mode": "payment",
            "ui_mode": ui_mode,
            "client_reference_id": str(payment_id),
            "metadata": {"payment_id": str(payment_id), "order_id": order_id},
            "line_items": [
                {
                    "price_data": {
                        "currency": "usd",
                        "unit_amount": int(amount * 100),
                        "product_data": {"name": f"Order {order_id}"},
                    },
                    "quantity": 1,
                }
            ],
        }
        if ui_mode == "hosted_page":
            params.update(success_url=return_url, cancel_url=return_url + "&cancelled=1")
        else:
            params["return_url"] = return_url

        order_key = sha256(order_id.encode()).hexdigest()
        try:
            result = await client.v1.checkout.sessions.create_async(
                params, options={"idempotency_key": f"payment-{payment_id}-{order_key}"}
            )
        except stripe.StripeError as exc:
            raise StripeUnavailable("Stripe could not start checkout") from exc

        return self._checkout(result)

    def verify_event(self, payload: bytes, signature: str | None) -> dict:
        secret = self.settings.stripe_webhook_secret.get_secret_value()
        if not secret.startswith("whsec_"):
            raise StripeUnavailable("Configure the Stripe webhook signing secret")
        if not signature:
            raise InvalidWebhook
        try:
            event = stripe.Webhook.construct_event(payload, signature, secret)
            return event.to_dict()
        except (ValueError, stripe.SignatureVerificationError, KeyError) as exc:
            raise InvalidWebhook from exc
