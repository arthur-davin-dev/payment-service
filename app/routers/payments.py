from io import BytesIO

import qrcode
from fastapi import APIRouter, HTTPException, Request, Response, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.clients.bakong import BakongClient
from app.clients.stripe import InvalidWebhook, StripeUnavailable
from app.config import get_settings
from app.dependencies import BakongClientDep, SessionDep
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
    check_bakong_payments,
    create_payment,
    get_payment,
)
from app.services.stripe import handle_webhook, start_checkout

router = APIRouter(prefix="/api/payments", tags=["payments"])


@router.post("", status_code=status.HTTP_201_CREATED)
async def create(
    request: CreatePaymentRequest, session: SessionDep, response: Response
) -> BakongCheckoutResponse | StripeCheckoutResponse:
    try:
        if request.method.upper() == "STRIPE":
            response.headers["Cache-Control"] = "no-store"
            return await start_checkout(session, request)
        payment = await create_payment(session, request)
        return BakongCheckoutResponse(
            **PaymentResponse.model_validate(payment).model_dump(),
            merchant_name=get_settings().bakong_merchant_name,
        )
    except StripeUnavailable as exc:
        raise HTTPException(503, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.post("/webhooks/stripe")
async def stripe_webhook(request: Request, session: SessionDep) -> WebhookResponse:
    try:
        await handle_webhook(session, await request.body(), request.headers.get("stripe-signature"))
    except InvalidWebhook as exc:
        raise HTTPException(400, "Invalid Stripe event or signature") from exc
    except StripeUnavailable as exc:
        raise HTTPException(503, str(exc)) from exc
    return WebhookResponse(received=True)


async def _get_active_qr(payment_id: int, session: AsyncSession) -> Payment:
    payment = await get_payment(payment_id, session)
    if not payment.qr_payload or not payment.qr_md5 or not payment.expires_at:
        raise HTTPException(404, "KHQR is not available")
    if payment.status != PaymentStatus.PENDING:
        raise HTTPException(410, "KHQR is no longer active")
    return payment


@router.get("/{payment_id}", response_model=PaymentResponse)
async def payment_status(payment_id: int, session: SessionDep) -> Payment:
    return await get_payment(payment_id, session)


@router.get("/{payment_id}/qr/data", response_model=QRResponse)
async def payment_qr_data(payment_id: int, session: SessionDep) -> QRResponse:
    payment = await _get_active_qr(payment_id, session)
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
async def payment_qr_png(payment_id: int, session: SessionDep) -> Response:
    payment = await _get_active_qr(payment_id, session)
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
    ids: list[int], session: AsyncSession, client: BakongClient
) -> list[Payment]:
    try:
        return await check_bakong_payments(session, ids, client)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    except IntegrityError as exc:
        await session.rollback()
        raise HTTPException(409, "Transaction reference already used") from exc


@router.post("/{payment_id}/check", response_model=PaymentResponse)
async def check_payment(payment_id: int, client: BakongClientDep, session: SessionDep) -> Payment:
    payments = await _check_payments([payment_id], session, client)
    return payments[0]


@router.post("/check-batch", response_model=list[PaymentResponse])
async def check_batch(
    body: BatchCheckRequest,
    client: BakongClientDep,
    session: SessionDep,
) -> list[Payment]:
    """Check up to 50 payment IDs with one Bakong lookup."""
    return await _check_payments(body.payment_ids, session, client)
