from datetime import UTC, datetime, timedelta
from decimal import Decimal

from pydantic import BaseModel, ValidationError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.clients.stripe import CheckoutSession, InvalidWebhook, StripeClient, StripeUnavailable
from app.clients.ecommerce import EcommerceClient
from app.config import get_settings
from app.models import Payment, PaymentMethod, PaymentStatus
from app.schemas.payment import CreatePaymentRequest, PaymentResponse, StripeCheckoutResponse, StripeMode
from app.services.payments import (
    PaymentConflict, active_payment, lock_order_payment_slot, sync_paid_orders,
)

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
) -> StripeCheckoutResponse | PaymentResponse:
    settings = get_settings()
    if request.amount is None:
        raise ValueError("Trusted order total is required")
    if not settings.enable_stripe:
        raise StripeUnavailable("Stripe checkout is disabled")
    if request.currency.upper() != "USD" or not Decimal("0.50") <= request.amount <= Decimal(
        "999999.99"
    ):
        raise ValueError("Stripe checkout requires USD 0.50 to 999999.99")
    if not settings.stripe_secret_key.get_secret_value().startswith("sk_test_"):
        raise StripeUnavailable("Configure a Stripe test secret key")
    if not settings.stripe_webhook_secret.get_secret_value().startswith("whsec_"):
        raise StripeUnavailable("Configure the Stripe CLI webhook secret before checkout")
    if request.ui_mode != "hosted_page" and not settings.stripe_publishable_key.startswith(
        "pk_test_"
    ):
        raise StripeUnavailable("Configure the Stripe test publishable key before checkout")

    await lock_order_payment_slot(session, request.order_id)
    payment = await active_payment(session, request.order_id, lock=True)
    if payment is not None:
        if payment.method != PaymentMethod.STRIPE or payment.status != PaymentStatus.PENDING:
            raise PaymentConflict("This order already has an active or paid payment")
        if payment.stripe_ui_mode is not None and payment.stripe_ui_mode != request.ui_mode:
            raise PaymentConflict("Cancel the open Stripe checkout before switching modes")
    else:
        payment = Payment(
            order_id=request.order_id,
            amount=request.amount,
            currency="USD",
            method=PaymentMethod.STRIPE,
            status=PaymentStatus.PENDING,
            stripe_ui_mode=request.ui_mode,
        )
        session.add(payment)
        # Persist the payment ID used by Stripe's idempotency key before contacting Stripe.
        await session.commit()

    payment = await session.get(Payment, payment.id, with_for_update=True, populate_existing=True)
    if payment.status != PaymentStatus.PENDING:
        return PaymentResponse.model_validate(payment)

    client = StripeClient(settings)
    if payment.transaction_reference:
        result = await client.get_session(payment.transaction_reference)
        if result.ui_mode and result.ui_mode != request.ui_mode:
            raise PaymentConflict("Cancel the open Stripe checkout before switching modes")
    else:
        if payment.stripe_ui_mode is None or datetime.now(UTC) - payment.created_at >= timedelta(hours=23):
            raise PaymentConflict("This Stripe checkout requires reconciliation before retrying")
        result = await client.create_session(
            payment_id=payment.id,
            order_id=payment.order_id,
            amount=payment.amount,
            ui_mode=request.ui_mode,
        )
        payment.transaction_reference = result.id
        payment.expires_at = result.expires_at

    if result.status == "expired":
        payment.status = PaymentStatus.EXPIRED
    await session.commit()
    if result.status != "open":
        return PaymentResponse.model_validate(payment)
    return _checkout_response(payment, result, request.ui_mode)


def _checkout_response(
    payment: Payment, checkout: CheckoutSession | None, mode: StripeMode
) -> StripeCheckoutResponse:
    return StripeCheckoutResponse(
        **PaymentResponse.model_validate(payment).model_dump(),
        ui_mode=mode,
        client_secret=checkout.client_secret if checkout else None,
        checkout_url=checkout.url if checkout else None,
        publishable_key=get_settings().stripe_publishable_key or None,
    )


async def load_stripe_checkout(
    session: AsyncSession, payment: Payment,
) -> StripeCheckoutResponse | PaymentResponse:
    if payment.status != PaymentStatus.PENDING:
        return PaymentResponse.model_validate(payment)
    if not payment.transaction_reference:
        if payment.stripe_ui_mode is None:
            return PaymentResponse.model_validate(payment)
        return _checkout_response(payment, None, payment.stripe_ui_mode)
    checkout = await StripeClient(get_settings()).get_session(payment.transaction_reference)
    if checkout.status == "expired":
        payment = await session.get(Payment, payment.id, with_for_update=True, populate_existing=True)
        if payment.status == PaymentStatus.PENDING:
            payment.status = PaymentStatus.EXPIRED
        await session.commit()
        return PaymentResponse.model_validate(payment)
    mode = checkout.ui_mode or payment.stripe_ui_mode
    if checkout.status == "open" and mode is not None:
        return _checkout_response(payment, checkout, mode)
    return PaymentResponse.model_validate(payment)


async def cancel_stripe_checkout(session: AsyncSession, payment_id: int) -> Payment:
    payment = await session.get(Payment, payment_id, with_for_update=True, populate_existing=True)
    if payment.method != PaymentMethod.STRIPE:
        raise PaymentConflict("Wait for Bakong to verify the expired QR before starting another payment")
    if payment.status != PaymentStatus.PENDING:
        return payment
    if not payment.transaction_reference:
        raise PaymentConflict("Resume this Stripe checkout before cancelling it")
    result = await StripeClient(get_settings()).expire_session(payment.transaction_reference)
    if result.status != "expired":
        raise PaymentConflict("Stripe is already processing this payment")
    payment.status = PaymentStatus.EXPIRED
    await session.commit()
    return payment


async def handle_webhook(
    session: AsyncSession,
    payload: bytes,
    signature: str | None,
    ecommerce: EcommerceClient | None = None,
) -> None:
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
    if payment is None:
        # A signed event can arrive while session creation is being persisted or after a crash.
        reference = checkout.client_reference_id
        if not reference or not reference.isascii() or not reference.isdecimal() or len(reference) > 9:
            return
        payment = await session.get(Payment, int(reference), with_for_update=True, populate_existing=True)
        if (payment is None or payment.method != PaymentMethod.STRIPE
                or payment.transaction_reference not in (None, checkout.id)):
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

    if payment.status != PaymentStatus.PAID:
        payment.transaction_reference = checkout.id
        if checkout.payment_status == "paid" and event_type in {
            "checkout.session.completed", "checkout.session.async_payment_succeeded",
        }:
            payment.status = PaymentStatus.PAID
        elif payment.status == PaymentStatus.PENDING:
            if event_type == "checkout.session.expired":
                payment.status = PaymentStatus.EXPIRED
            elif event_type == "checkout.session.async_payment_failed":
                payment.status = PaymentStatus.FAILED
            else:
                # Checkout finished, and the delayed payment method is still processing.
                payment.expires_at = None
    await session.commit()
    if payment.status == PaymentStatus.PAID and ecommerce is not None:
        await sync_paid_orders(session, ecommerce, ids=[payment.id])
