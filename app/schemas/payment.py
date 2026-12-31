from datetime import datetime
from decimal import Decimal
from enum import StrEnum
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator

StripeMode = Literal["hosted_page", "embedded_page", "form", "elements"]


class CreatePaymentRequest(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    order_id: str = Field(min_length=1, max_length=100)
    amount: Decimal | None = Field(default=None, gt=0, max_digits=12, decimal_places=2)
    currency: str = Field(default="USD", min_length=3, max_length=3)
    method: str = "BAKONG"
    ui_mode: StripeMode = "elements"

    @field_validator("order_id")
    @classmethod
    def canonical_order_id(cls, value: str) -> str:
        return str(UUID(value))

    @field_validator("method")
    @classmethod
    def payment_method(cls, value: str) -> str:
        value = value.upper()
        if value not in {"BAKONG", "STRIPE"}:
            raise ValueError("Payment method must be BAKONG or STRIPE")
        return value


class PaymentStatusValue(StrEnum):
    PENDING = "PENDING"
    PAID = "PAID"
    FAILED = "FAILED"
    EXPIRED = "EXPIRED"


class PaymentResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    order_id: str
    amount: Decimal
    currency: str
    method: str
    status: PaymentStatusValue
    transaction_reference: str | None
    expires_at: datetime | None
    order_synced_at: datetime | None


class QRResponse(BaseModel):
    payment_id: int
    qr_payload: str
    qr_md5: str
    expires_at: datetime


class BatchCheckRequest(BaseModel):
    payment_ids: list[int] = Field(min_length=1, max_length=50)


class BakongCheckoutResponse(PaymentResponse):
    merchant_name: str


class StripeCheckoutResponse(PaymentResponse):
    ui_mode: StripeMode
    client_secret: str | None
    checkout_url: str | None
    publishable_key: str | None


class WebhookResponse(BaseModel):
    received: bool
