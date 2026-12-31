from datetime import UTC, datetime
from io import BytesIO
from uuid import UUID

import qrcode
from fastapi import APIRouter, HTTPException, Request, Response, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.clients.bakong import BakongClient
from app.clients.ecommerce import EcommerceClient, EcommerceServiceError, OrderNotAccessible, order_total
from app.clients.stripe import InvalidWebhook, StripeUnavailable
from app.config import get_settings
from app.dependencies import (
    BakongClientDep, CurrentUserDep, EcommerceClientDep, SessionDep,
)
from app.models import Payment, PaymentStatus
from app.schemas.payment import (
    BakongCheckoutResponse,
    BatchCheckRequest,
    CreatePaymentRequest,
    PaymentResponse,
    QRResponse,
    StripeCheckoutResponse,
    WebhookResponse,
)
from app.services.payments import (
    active_payment,
    check_bakong_payments,
    create_payment,
    get_payment,
)
from app.services.stripe import cancel_stripe_checkout, handle_webhook, load_stripe_checkout, start_checkout

router = APIRouter(prefix="/api/payments", tags=["payments"])


@router.post("", status_code=status.HTTP_201_CREATED)
async def create(
    request: CreatePaymentRequest,
    session: SessionDep,
    response: Response,
    ecommerce: EcommerceClientDep,
    user: CurrentUserDep,
) -> BakongCheckoutResponse | StripeCheckoutResponse | PaymentResponse:
    try:
        order = await _order_for_user(request.order_id, ecommerce, user)
        if str(order.get("orderStatus", order.get("status", ""))).upper() != "PENDING":
            raise HTTPException(409, "Order is not waiting for payment")
        amount, currency = order_total(order)
        trusted_request = request.model_copy(update={"amount": amount, "currency": currency})
        if request.amount is not None and request.amount != amount:
            raise ValueError("Payment amount must match the Order Service total")
        if request.method.upper() == "STRIPE":
            response.headers["Cache-Control"] = "no-store"
            return await start_checkout(session, trusted_request)
        payment = await create_payment(session, trusted_request)
        return _bakong_checkout(payment)
    except EcommerceServiceError as exc:
        raise HTTPException(502, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.post("/webhooks/stripe")
async def stripe_webhook(
    request: Request, session: SessionDep, ecommerce: EcommerceClientDep
) -> WebhookResponse:
    try:
        await handle_webhook(
            session, await request.body(), request.headers.get("stripe-signature"), ecommerce
        )
    except InvalidWebhook as exc:
        raise HTTPException(400, "Invalid Stripe event or signature") from exc
    except StripeUnavailable as exc:
        raise HTTPException(503, str(exc)) from exc
    return WebhookResponse(received=True)


def _bakong_checkout(payment: Payment) -> BakongCheckoutResponse:
    return BakongCheckoutResponse(
        **PaymentResponse.model_validate(payment).model_dump(),
        merchant_name=get_settings().bakong_merchant_name,
    )


async def _order_for_user(order_id: str, ecommerce: EcommerceClient, user: dict) -> dict:
    try:
        return await ecommerce.get_order(order_id, user["_access_token"])
    except OrderNotAccessible as exc:
        raise HTTPException(404, "Order not found") from exc
    except EcommerceServiceError as exc:
        raise HTTPException(502, str(exc)) from exc


@router.get("/orders/{order_id}/active")
async def get_active_checkout(
    order_id: UUID,
    response: Response,
    session: SessionDep,
    ecommerce: EcommerceClientDep,
    user: CurrentUserDep,
) -> BakongCheckoutResponse | StripeCheckoutResponse | PaymentResponse | None:
    await _order_for_user(str(order_id), ecommerce, user)
    payment = await active_payment(session, str(order_id))
    response.headers["Cache-Control"] = "no-store"
    if payment is None:
        return None
    if payment.method == "STRIPE":
        return await load_stripe_checkout(session, payment)
    return _bakong_checkout(payment)


async def _payment_for_user(
    payment_id: int,
    session: AsyncSession,
    ecommerce: EcommerceClient,
    user: dict,
) -> Payment:
    payment = await get_payment(payment_id, session)
    try:
        await ecommerce.get_order(payment.order_id, user["_access_token"])
    except OrderNotAccessible as exc:
        raise HTTPException(404, "Payment not found") from exc
    except EcommerceServiceError as exc:
        raise HTTPException(502, str(exc)) from exc
    return payment


async def _get_active_qr(
    payment_id: int,
    session: AsyncSession,
    ecommerce: EcommerceClient,
    user: dict,
) -> Payment:
    payment = await _payment_for_user(payment_id, session, ecommerce, user)
    if not payment.qr_payload or not payment.qr_md5 or not payment.expires_at:
        raise HTTPException(404, "KHQR is not available")
    if payment.status != PaymentStatus.PENDING or datetime.now(UTC) >= payment.expires_at:
        raise HTTPException(410, "KHQR is no longer active")
    return payment


@router.get("/{payment_id}", response_model=PaymentResponse)
async def payment_status(
    payment_id: int,
    session: SessionDep,
    ecommerce: EcommerceClientDep,
    user: CurrentUserDep,
) -> Payment:
    return await _payment_for_user(payment_id, session, ecommerce, user)


@router.get("/{payment_id}/qr/data", response_model=QRResponse)
async def payment_qr_data(
    payment_id: int, session: SessionDep, ecommerce: EcommerceClientDep, user: CurrentUserDep
) -> QRResponse:
    payment = await _get_active_qr(payment_id, session, ecommerce, user)
    return QRResponse(
        payment_id=payment.id,
        qr_payload=payment.qr_payload,
        qr_md5=payment.qr_md5,
        expires_at=payment.expires_at,
    )


@router.get(
    "/{payment_id}/qr",
    response_class=Response,
    responses={200: {"content": {"image/png": {}}}},
)
async def payment_qr_png(
    payment_id: int, session: SessionDep, ecommerce: EcommerceClientDep, user: CurrentUserDep
) -> Response:
    payment = await _get_active_qr(payment_id, session, ecommerce, user)
    # Leave extra error correction capacity for the currency mark on the KHQR card.
    image = qrcode.make(
        payment.qr_payload, box_size=10, border=4, error_correction=qrcode.constants.ERROR_CORRECT_H
    )
    buffer = BytesIO()
    image.save(buffer, format="PNG")
    return Response(
        buffer.getvalue(), media_type="image/png", headers={"Cache-Control": "no-store"}
    )


async def _check_payments(
    ids: list[int], session: AsyncSession, client: BakongClient, ecommerce: EcommerceClient
) -> list[Payment]:
    try:
        return await check_bakong_payments(session, ids, client, ecommerce)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    except IntegrityError as exc:
        await session.rollback()
        raise HTTPException(409, "Transaction reference already used") from exc


@router.post("/{payment_id}/check", response_model=PaymentResponse)
async def check_payment(
    payment_id: int,
    client: BakongClientDep,
    session: SessionDep,
    ecommerce: EcommerceClientDep,
    user: CurrentUserDep,
) -> Payment:
    await _payment_for_user(payment_id, session, ecommerce, user)
    payments = await _check_payments([payment_id], session, client, ecommerce)
    return payments[0]


@router.post("/check-batch", response_model=list[PaymentResponse])
async def check_batch(
    body: BatchCheckRequest,
    client: BakongClientDep,
    session: SessionDep,
    ecommerce: EcommerceClientDep,
    user: CurrentUserDep,
) -> list[Payment]:
    """Check up to 50 payment IDs with one Bakong lookup."""
    for payment_id in body.payment_ids:
        await _payment_for_user(payment_id, session, ecommerce, user)
    return await _check_payments(body.payment_ids, session, client, ecommerce)


@router.post("/{payment_id}/cancel", response_model=PaymentResponse)
async def cancel_payment(
    payment_id: int, session: SessionDep, ecommerce: EcommerceClientDep, user: CurrentUserDep
) -> Payment:
    await _payment_for_user(payment_id, session, ecommerce, user)
    return await cancel_stripe_checkout(session, payment_id)
