"""HTTP adapters for the existing Spring e-commerce services."""

from decimal import Decimal, InvalidOperation
from typing import Any
from urllib.parse import quote

import httpx


class EcommerceServiceError(Exception):
    """A configured Spring service could not complete a request."""


class OrderNotAccessible(EcommerceServiceError):
    pass


class EcommerceClient:
    def __init__(
        self,
        *,
        order_base_url: str,
        customer_base_url: str,
        timeout_seconds: float = 8,
    ) -> None:
        self.order_base_url = order_base_url.rstrip("/")
        self.customer_base_url = customer_base_url.rstrip("/")
        self.client = httpx.AsyncClient(timeout=timeout_seconds)

    async def close(self) -> None:
        await self.client.aclose()

    async def get_order(self, order_id: str, access_token: str) -> dict[str, Any]:
        order = await self._request(
            "GET", f"{self.order_base_url}/api/orders/{quote(order_id, safe='')}", access_token
        )
        if not isinstance(order, dict):
            raise EcommerceServiceError("Order Service returned an invalid order")
        return order

    async def mark_order_paid(self, order_id: str, callback_key: str) -> None:
        if not callback_key:
            raise EcommerceServiceError("ORDER_PAYMENT_CALLBACK_KEY is not configured")
        try:
            response = await self.client.post(
                f"{self.order_base_url}/api/orders/{quote(order_id, safe='')}/paid",
                headers={"X-Payment-Service-Key": callback_key},
            )
            response.raise_for_status()
        except httpx.HTTPStatusError as exc:
            raise EcommerceServiceError(
                f"Order Service rejected payment confirmation (HTTP {exc.response.status_code})"
            ) from exc
        except httpx.HTTPError as exc:
            raise EcommerceServiceError("Could not confirm payment with Order Service") from exc

    async def get_customer(self, customer_id: str, access_token: str) -> dict[str, Any]:
        return await self._request(
            "GET", f"{self.customer_base_url}/api/customers/{customer_id}", access_token
        )

    async def _request(
        self,
        method: str,
        url: str,
        access_token: str,
        **kwargs: Any,
    ) -> Any:
        if not access_token:
            raise EcommerceServiceError("An IAM access token is required")
        try:
            response = await self.client.request(
                method,
                url,
                headers={"Authorization": f"Bearer {access_token}"},
                **kwargs,
            )
            response.raise_for_status()
        except httpx.HTTPStatusError as exc:
            status_code = exc.response.status_code
            if status_code in (403, 404):
                raise OrderNotAccessible("Order not found") from exc
            raise EcommerceServiceError(
                f"E-commerce service returned HTTP {status_code}"
            ) from exc
        except httpx.HTTPError as exc:
            raise EcommerceServiceError("Could not reach an e-commerce service") from exc
        if response.status_code == 204 or not response.content:
            return None
        try:
            return response.json()
        except ValueError as exc:
            raise EcommerceServiceError("E-commerce service returned invalid JSON") from exc


def order_total(order: dict[str, Any]) -> tuple[Decimal, str]:
    """Extract the server-owned order total and currency from supported DTO shapes."""
    raw_amount = next(
        (order[key] for key in ("total", "totalAmount", "price", "amount") if key in order),
        None,
    )
    if raw_amount is None:
        raise EcommerceServiceError("Order Service response has no trusted total")
    if isinstance(raw_amount, dict):
        raw_amount = raw_amount.get("amount")
    try:
        amount = Decimal(str(raw_amount))
    except (InvalidOperation, ValueError) as exc:
        raise EcommerceServiceError("Order Service returned an invalid total") from exc
    currency = str(order.get("currency", "USD")).upper()
    if not amount.is_finite() or not 0 < amount <= Decimal("9999999999.99"):
        raise EcommerceServiceError("Order Service returned an unsupported total")
    unit = Decimal("0.01") if currency == "USD" else Decimal("1")
    if currency not in {"USD", "KHR"} or amount != amount.quantize(unit):
        raise EcommerceServiceError("Order Service returned an unsupported total")
    return amount, currency
