"""Dynamic Bakong KHQR encoding and payment lookup identifiers."""

from datetime import UTC, datetime, timedelta
from decimal import Decimal

from app.services.md5 import md5_hex

CURRENCY_CODES = {"KHR": "116", "USD": "840"}


def tlv(tag: str, value: str) -> str:
    if len(tag) != 2 or not tag.isdigit():
        raise ValueError("TLV tag must be two digits")
    if not value or len(value) > 99:
        raise ValueError(f"TLV value for tag {tag} must contain 1 to 99 characters")
    return f"{tag}{len(value):02d}{value}"


def crc16_ccitt_false(data: bytes) -> int:
    crc = 0xFFFF
    for byte in data:
        crc ^= byte << 8
        for _ in range(8):
            high_bit = crc & 0x8000
            crc = (crc << 1) & 0xFFFF
            if high_bit:
                crc ^= 0x1021
    return crc


def generate_dynamic_khqr(
    *,
    account_id: str,
    amount: Decimal,
    currency: str,
    bill_number: str,
    merchant_name: str,
    merchant_city: str,
    expiry_seconds: int,
    merchant_category_code: str = "5999",
    now: datetime | None = None,
) -> tuple[str, str, datetime]:
    if len(account_id) > 32 or account_id.count("@") != 1 or not all(account_id.split("@")):
        raise ValueError("Bakong account ID must have the form user@bank and at most 32 characters")

    currency = currency.upper()
    currency_code = CURRENCY_CODES.get(currency)
    if currency_code is None:
        raise ValueError("KHQR currency must be KHR or USD")
    if not 1 <= expiry_seconds <= 600:
        raise ValueError("Expiry must be between 1 and 600 seconds")
    if not amount.is_finite() or amount <= 0:
        raise ValueError("amount must be positive")
    if currency == "KHR" and amount != amount.to_integral_value():
        raise ValueError("KHR amount must be a whole number")

    if not bill_number or len(bill_number) > 25:
        raise ValueError("bill number must contain 1 to 25 characters")
    if not merchant_name or len(merchant_name) > 25 or not merchant_city or len(merchant_city) > 15:
        raise ValueError("merchant name/city exceeds KHQR field limits")
    if len(merchant_category_code) != 4 or not merchant_category_code.isdigit():
        raise ValueError("merchant category code must be four digits")

    created = now or datetime.now(UTC)
    expiry = created + timedelta(seconds=expiry_seconds)
    amount_value = f"{amount:.0f}" if currency == "KHR" else f"{amount:.2f}"
    if len(amount_value) > 13 or Decimal(amount_value) != amount:
        raise ValueError("Invalid KHQR amount length or decimal precision")

    created_ms = str(int(created.timestamp() * 1000))
    expires_ms = str(int(expiry.timestamp() * 1000))
    timestamps = tlv("00", created_ms) + tlv("01", expires_ms)
    fields = (
        tlv("00", "01"),
        tlv("01", "12"),
        tlv("29", tlv("00", account_id)),
        tlv("52", merchant_category_code),
        tlv("53", currency_code),
        tlv("54", amount_value),
        tlv("58", "KH"),
        tlv("59", merchant_name),
        tlv("60", merchant_city),
        tlv("62", tlv("01", bill_number)),
        tlv("99", timestamps),
    )

    # The CRC covers its own tag and length, excluding the four checksum digits.
    prefix = "".join(fields) + "6304"
    checksum = crc16_ccitt_false(prefix.encode("utf-8"))
    payload = f"{prefix}{checksum:04X}"
    return payload, md5_hex(payload.encode("utf-8")), expiry
