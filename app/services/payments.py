from datetime import UTC, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.clients.bakong import BakongClient, BakongError
from app.config import get_settings
from app.models import Payment, PaymentMethod, PaymentStatus
from app.schemas.bakong import Md5Result, Transaction
from app.schemas.payment import CreatePaymentRequest
from app.services.khqr import CURRENCY_CODES, generate_dynamic_khqr


class PaymentNotFound(Exception):
    pass


async def create_payment(session: AsyncSession, request: CreatePaymentRequest) -> Payment:
    settings = get_settings()
    currency = request.currency.upper()

    if request.method.upper() != PaymentMethod.BAKONG:
        raise ValueError("Payment method must be BAKONG or STRIPE")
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
    payment = await session.get(Payment, payment_id, with_for_update=True)
    if payment is None:
        raise PaymentNotFound

    _expire_payment(payment, datetime.now(UTC))
    await session.commit()
    return payment


def _expire_payment(payment: Payment, now: datetime) -> None:
    if payment.status == PaymentStatus.PENDING and payment.expires_at and now >= payment.expires_at:
        payment.status = PaymentStatus.EXPIRED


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

        _expire_payment(payment, now)
        if payment.status != PaymentStatus.PENDING:
            continue
        if payment.last_checked_at and now - payment.last_checked_at < interval:
            continue

        payment.last_checked_at = now
        due[payment.id] = payment.qr_md5
    return due


async def check_bakong_payments(
    session: AsyncSession, ids: list[int], client: BakongClient
) -> list[Payment]:
    if len(set(ids)) != len(ids):
        raise ValueError("Payment IDs must be unique")

    payments = await _lock_payments(session, ids)
    interval = timedelta(seconds=client.settings.bakong_poll_interval_seconds)
    due = _claim_due_payments(payments, datetime.now(UTC), interval)

    # Save the polling interval and release row locks before calling Bakong.
    await session.commit()
    if not due:
        return payments

    results = await _lookup_transactions(client, list(due.values()))
    payments = await _lock_payments(session, ids)
    for payment in payments:
        digest = due.get(payment.id)
        # A status read can expire a QR while its payment check is in flight.
        if not digest or payment.status not in (PaymentStatus.PENDING, PaymentStatus.EXPIRED):
            continue
        result = results[digest]
        if result.status == "SUCCESS":
            if result.data is None:
                raise BakongError("Missing Bakong transaction details")
            _apply_transaction(payment, result.data, client.settings.bakong_account_id)
        elif result.status in ("FAILED", "STATIC_QR"):
            payment.status = PaymentStatus.FAILED
        else:
            _expire_payment(payment, datetime.now(UTC))

    await session.commit()
    return payments
