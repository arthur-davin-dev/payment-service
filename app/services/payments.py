import asyncio
import logging
from datetime import UTC, datetime, timedelta

from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.clients.bakong import BakongClient, BakongError
from app.clients.ecommerce import EcommerceClient, EcommerceServiceError
from app.database import SessionLocal
from app.config import get_settings
from app.models import Payment, PaymentMethod, PaymentStatus
from app.schemas.bakong import Md5Result, Transaction
from app.schemas.payment import CreatePaymentRequest
from app.services.khqr import CURRENCY_CODES, generate_dynamic_khqr


class PaymentNotFound(Exception):
    pass


class PaymentConflict(Exception):
    pass


async def active_payment(session: AsyncSession, order_id: str, *, lock: bool = False):
    query = select(Payment).where(
        Payment.order_id == order_id,
        Payment.status.in_([PaymentStatus.PENDING, PaymentStatus.PAID]),
    ).order_by((Payment.status == PaymentStatus.PAID).desc(), Payment.id.desc()).limit(1)
    if lock:
        query = query.with_for_update()
    return await session.scalar(query)


async def lock_order_payment_slot(session: AsyncSession, order_id: str) -> None:
    """Serialize payment creation for one order across API workers."""
    if session.get_bind().dialect.name == "postgresql":
        await session.execute(
            text("SELECT pg_advisory_xact_lock(hashtextextended(:order_id, 0))"),
            {"order_id": order_id},
        )


async def create_payment(session: AsyncSession, request: CreatePaymentRequest) -> Payment:
    settings = get_settings()
    if request.amount is None:
        raise ValueError("Trusted order total is required")
    await lock_order_payment_slot(session, request.order_id)
    if await active_payment(session, request.order_id, lock=True) is not None:
        raise PaymentConflict("This order already has an active or paid payment")
    currency = request.currency.upper()

    if currency not in CURRENCY_CODES:
        raise ValueError("Bakong KHQR supports USD or KHR")
    if not settings.bakong_account_id:
        raise ValueError("BAKONG_ACCOUNT_ID is not configured")
    if currency != settings.bakong_currency:
        raise ValueError("Payment currency must match BAKONG_CURRENCY")

    payment = Payment(
        order_id=request.order_id,
        amount=request.amount,
        currency=currency,
        method=PaymentMethod.BAKONG,
        status=PaymentStatus.PENDING,
    )
    session.add(payment)
    await session.flush()

    bill_number = f"PAY-{payment.id}"
    payload, md5, expires_at = generate_dynamic_khqr(
        account_id=settings.bakong_account_id,
        amount=request.amount,
        currency=currency,
        bill_number=bill_number,
        merchant_name=settings.bakong_merchant_name,
        merchant_city=settings.bakong_merchant_city,
        expiry_seconds=settings.bakong_qr_expiry_seconds,
        merchant_category_code=settings.bakong_merchant_category_code,
    )
    payment.qr_payload = payload
    payment.qr_md5 = md5
    payment.expires_at = expires_at
    payment.transaction_reference = bill_number

    await session.commit()
    await session.refresh(payment)
    return payment


async def get_payment(payment_id: int, session: AsyncSession) -> Payment:
    payment = await session.get(Payment, payment_id)
    if payment is None:
        raise PaymentNotFound
    return payment


def _apply_transaction(payment: Payment, transaction: Transaction, receiver: str) -> None:
    numeric_currency = CURRENCY_CODES[payment.currency]
    if (
        transaction.toAccountId == receiver
        and transaction.currency in (numeric_currency, payment.currency)
        and transaction.amount == payment.amount
    ):
        payment.status = PaymentStatus.PAID
        payment.transaction_reference = transaction.hash
    else:
        payment.status = PaymentStatus.FAILED


async def _lookup_transactions(client: BakongClient, digests: list[str]) -> dict[str, Md5Result]:
    if len(digests) == 1:
        digest = digests[0]
        body = await client.check_transaction_by_md5(digest)
        if body.responseCode == 0:
            item = Md5Result(md5=digest, status="SUCCESS", data=body.data)
        else:
            item = Md5Result(md5=digest, status="NOT_FOUND" if body.errorCode == 1 else "FAILED")
        return {digest: item}

    body = await client.check_transaction_by_md5_list(digests)
    if body.responseCode != 0 or body.data is None:
        raise BakongError("Bakong could not check the MD5 list")
    results = {item.md5: item for item in body.data}
    if len(results) != len(body.data) or results.keys() != set(digests):
        raise BakongError("Bakong returned an inconsistent MD5 list")
    if any(item.status == "SUCCESS" and item.data is None for item in body.data):
        raise BakongError("Missing Bakong transaction details")
    return results


async def _lock_payments(session: AsyncSession, ids: list[int]) -> list[Payment]:
    # Lock in a consistent order, then restore the caller's order for the response.
    query = (
        select(Payment)
        .where(Payment.id.in_(ids))
        .order_by(Payment.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    rows = await session.scalars(query)
    payments = {payment.id: payment for payment in rows}
    if len(payments) != len(ids):
        raise PaymentNotFound
    return [payments[payment_id] for payment_id in ids]


def _claim_due_payments(
    payments: list[Payment], now: datetime, interval: timedelta
) -> dict[int, str]:
    due = {}
    for payment in payments:
        if payment.method != PaymentMethod.BAKONG or not payment.qr_md5:
            raise ValueError("Payment is not a Bakong KHQR payment")

        if payment.status != PaymentStatus.PENDING:
            continue
        if payment.last_checked_at and now - payment.last_checked_at < interval:
            continue

        payment.last_checked_at = now
        due[payment.id] = payment.qr_md5
    return due


async def check_bakong_payments(
    session: AsyncSession,
    ids: list[int],
    client: BakongClient,
    ecommerce: EcommerceClient | None = None,
) -> list[Payment]:
    if len(set(ids)) != len(ids):
        raise ValueError("Payment IDs must be unique")

    payments = await _lock_payments(session, ids)
    interval = timedelta(seconds=client.settings.bakong_poll_interval_seconds)
    checked_at = datetime.now(UTC)
    due = _claim_due_payments(payments, checked_at, interval)

    # Save the polling interval and release row locks before calling Bakong.
    await session.commit()
    if not due:
        return payments

    results = await _lookup_transactions(client, list(due.values()))
    payments = await _lock_payments(session, ids)
    for payment in payments:
        digest = due.get(payment.id)
        if (not digest or payment.status != PaymentStatus.PENDING
                or payment.last_checked_at != checked_at):
            continue
        result = results[digest]
        if result.status == "SUCCESS":
            if result.data is None:
                raise BakongError("Missing Bakong transaction details")
            _apply_transaction(payment, result.data, client.settings.bakong_account_id)
        elif result.status in ("FAILED", "STATIC_QR"):
            payment.status = PaymentStatus.FAILED
        elif payment.expires_at and checked_at >= payment.expires_at:
            payment.status = PaymentStatus.EXPIRED

    # Check unique transaction references before any Order Service callback.
    await session.commit()
    if ecommerce is not None:
        await sync_paid_orders(session, ecommerce, ids=ids)
    return payments


async def sync_paid_orders(
    session: AsyncSession, ecommerce: EcommerceClient, *, ids: list[int] | None = None
) -> None:
    query = select(Payment).where(
        Payment.status == PaymentStatus.PAID, Payment.order_synced_at.is_(None)
    ).order_by(Payment.updated_at, Payment.id).limit(20).with_for_update(skip_locked=True)
    if ids is not None:
        query = query.where(Payment.id.in_(ids))
    callback_key = get_settings().order_payment_callback_key.get_secret_value()
    for payment in await session.scalars(query):
        try:
            await ecommerce.mark_order_paid(payment.order_id, callback_key)
        except EcommerceServiceError:
            logging.getLogger(__name__).warning("Order update pending for payment %s", payment.id)
        else:
            payment.order_synced_at = datetime.now(UTC)
    await session.commit()


async def retry_order_updates(ecommerce: EcommerceClient) -> None:
    while True:
        await asyncio.sleep(10)
        try:
            async with SessionLocal() as session:
                await sync_paid_orders(session, ecommerce)
        except Exception:
            logging.getLogger(__name__).exception("Could not retry pending order updates")
