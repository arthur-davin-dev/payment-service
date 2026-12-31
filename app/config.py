from functools import lru_cache
from typing import Literal

from pydantic import AliasChoices, Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        populate_by_name=True,
    )

    database_url: str = "postgresql+asyncpg://payment:payment@localhost:5432/payment"
    enable_stripe: bool = True
    stripe_secret_key: SecretStr = SecretStr("")
    stripe_publishable_key: str = ""
    stripe_webhook_secret: SecretStr = SecretStr("")
    checkout_url: str = "http://localhost:3000"

    iam_issuer: str = "http://localhost:9000"
    iam_jwks_url: str = ""
    iam_audience: str = ""
    order_service_url: str = "http://localhost:8081"
    customer_service_url: str = "http://localhost:8083"
    spring_service_timeout_seconds: float = Field(default=8, gt=0)
    order_payment_callback_key: SecretStr = SecretStr("")

    bakong_base_url: str = "https://api-bakong.nbc.gov.kh"
    bakong_email: str = Field(default="", max_length=30)
    bakong_token: str = Field(
        default="",
        repr=False,
        validation_alias=AliasChoices("BAKONG_TOKEN", "BAKONG_ACCESS_TOKEN"),
    )
    bakong_admin_key: SecretStr = SecretStr("")
    bakong_account_id: str = Field(
        default="",
        validation_alias=AliasChoices("BAKONG_ACCOUNT_ID", "KHQR_ACCOUNT_ID"),
    )
    bakong_merchant_name: str = Field(
        default="Payment Service",
        validation_alias=AliasChoices("BAKONG_MERCHANT_NAME", "KHQR_NAME"),
    )
    bakong_merchant_city: str = Field(
        default="Phnom Penh",
        validation_alias=AliasChoices("BAKONG_MERCHANT_CITY", "KHQR_CITY"),
    )
    bakong_merchant_category_code: str = Field(
        default="5999",
        validation_alias=AliasChoices("BAKONG_MERCHANT_CATEGORY_CODE", "KHQR_CATEGORY"),
    )
    bakong_currency: Literal["USD", "KHR"] = "USD"
    bakong_qr_expiry_seconds: int = Field(default=300, ge=1, le=600)
    bakong_poll_interval_seconds: int = Field(default=30, ge=1)
    bakong_timeout_seconds: float = Field(default=10, gt=0)
    bakong_daily_request_limit: int = Field(default=100, ge=1, le=100)


@lru_cache
def get_settings() -> Settings:
    return Settings()
