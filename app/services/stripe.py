from decimal import Decimal

from pydantic import BaseModel, ValidationError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.clients.stripe import InvalidWebhook, StripeClient, StripeUnavailable
from app.config import get_settings
from app.models import Payment, PaymentMethod, PaymentStatus
from app.schemas.payment import CreatePaymentRequest, StripeCheckoutResponse

SESSION_EVENTS = {
    "checkout.session.completed",
    "checkout.session.async_payment_succeeded",
    "checkout.session.async_payment_failed",
    "checkout.session.expired",
}


class SessionEvent(BaseModel):
    id: str
    object: str
    mode: str
    payment_status: str
    currency: str
    amount_total: int
    client_reference_id: str | None
    metadata: dict[str, str]


async def start_checkout(
    session: AsyncSession, request: CreatePaymentRequest
) -> StripeCheckoutResponse:
    settings = get_settings()
    if not settings.enable_stripe:
        raise StripeUnavailable("Stripe checkout is disabled")
    if request.currency.upper() != "USD" or not Decimal("0.50") <= request.amount <= Decimal(
        "999999.99"
    ):
        raise ValueError("Stripe checkout requires USD 0.50 to 999999.99")
    if not settings.stripe_webhook_secret.get_secret_value().startswith("whsec_"):
        raise StripeUnavailable("Configure the Stripe CLI webhook secret before checkout")
    if request.ui_mode != "hosted_page" and not settings.stripe_publishable_key.startswith(
        "pk_test_"
    ):
        raise StripeUnavailable("Configure the Stripe test publishable key before checkout")

    payment = Payment(
        order_id=request.order_id,
        amount=request.amount,
        currency="USD",
        method=PaymentMethod.STRIPE,
        status=PaymentStatus.PENDING,
    )
    session.add(payment)
    await session.commit()
    try:
        result = await StripeClient(settings).create_session(
            payment_id=payment.id,
            order_id=payment.order_id,
            amount=payment.amount,
            ui_mode=request.ui_mode,
        )
    except StripeUnavailable:
        payment.status = PaymentStatus.FAILED
        await session.commit()
        raise
    payment.transaction_reference = result.id
    payment.expires_at = result.expires_at
    await session.commit()

    # Only the creation response exposes the short-lived browser credential.
    return StripeCheckoutResponse(
        id=payment.id,
        order_id=payment.order_id,
        amount=payment.amount,
        currency=payment.currency,
        method=payment.method,
        status=payment.status,
        transaction_reference=payment.transaction_reference,
        expires_at=payment.expires_at,
        ui_mode=request.ui_mode,
        client_secret=result.client_secret,
        checkout_url=result.url,
        publishable_key=settings.stripe_publishable_key or None,
    )


async def handle_webhook(session: AsyncSession, payload: bytes, signature: str | None) -> None:
    event = StripeClient(get_settings()).verify_event(payload, signature)
    event_type = event.get("type")
    if event_type not in SESSION_EVENTS or event.get("livemode") is not False:
        return
    try:
        checkout = SessionEvent.model_validate(event["data"]["object"])
    except (KeyError, TypeError, ValidationError) as exc:
        raise InvalidWebhook from exc

    # Stripe can redeliver events or deliver them out of order.
    payment = await session.scalar(
        select(Payment)
        .where(
            Payment.method == PaymentMethod.STRIPE,
            Payment.transaction_reference == checkout.id,
        )
        .with_for_update()
    )
    if payment is None or payment.status == PaymentStatus.PAID:
        return
    if (
        checkout.object != "checkout.session"
        or checkout.mode != "payment"
        or checkout.client_reference_id != str(payment.id)
        or checkout.metadata.get("payment_id") != str(payment.id)
        or checkout.metadata.get("order_id") != payment.order_id
        or checkout.currency.upper() != payment.currency
        or checkout.amount_total != payment.amount * 100
    ):
        raise InvalidWebhook

    if event_type == "checkout.session.expired":
        payment.status = PaymentStatus.EXPIRED
    elif event_type == "checkout.session.async_payment_failed":
        payment.status = PaymentStatus.FAILED
    elif checkout.payment_status == "paid":
        payment.status = PaymentStatus.PAID
    else:
        # Checkout finished, but a delayed payment method is still processing.
        payment.expires_at = None
    await session.commit()
