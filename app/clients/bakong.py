import asyncio
from collections.abc import Awaitable, Callable
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import Literal

import httpx
from pydantic import BaseModel

from app.config import Settings, get_settings
from app.schemas.bakong import (
    AccountRequest,
    BakongEnvelope,
    DeeplinkResponse,
    EmptyResponse,
    ExternalReferenceRequest,
    GenerateDeeplinkRequest,
    HashListRequest,
    HashListResponse,
    HashRequest,
    InstructionReferenceRequest,
    Md5ListRequest,
    Md5ListResponse,
    Md5Request,
    RenewTokenRequest,
    ShortHashRequest,
    SourceInfo,
    TokenData,
    TransactionResponse,
)

CAMBODIA = timezone(timedelta(hours=7))


class BakongError(RuntimeError):
    """A sanitized provider error suitable for the API response."""


class BakongLimitExceeded(BakongError):
    pass


class BakongClient:
    """The application shares one client and one renewable token per worker."""

    def __init__(
        self,
        settings: Settings | None = None,
        client: httpx.AsyncClient | None = None,
        reserve_request: Callable[[date, int], Awaitable[bool]] | None = None,
    ):
        self.settings = settings or get_settings()
        self._http = client or httpx.AsyncClient(
            base_url=self.settings.bakong_base_url.rstrip("/"),
            timeout=self.settings.bakong_timeout_seconds,
        )
        self._owns_client = client is None
        self._token = self.settings.bakong_token
        self._renew_lock = asyncio.Lock()
        self._reserve_request = reserve_request
        self._day = None
        self._requests_today = 0

    async def close(self) -> None:
        if self._owns_client:
            await self._http.aclose()

    async def _reserve_quota(self) -> None:
        today = datetime.now(CAMBODIA).date()
        limit = self.settings.bakong_daily_request_limit
        if self._reserve_request:
            available = await self._reserve_request(today, limit)
        else:
            # Standalone clients without an application database.
            if today != self._day:
                self._day, self._requests_today = today, 0
            available = self._requests_today < limit
            if available:
                self._requests_today += 1
        if not available:
            raise BakongLimitExceeded("Daily Bakong request limit reached")

    async def _send(self, endpoint: str, payload: BaseModel, token: str = "") -> httpx.Response:
        await self._reserve_quota()
        headers = {"Authorization": f"Bearer {token}"} if token else {}
        try:
            return await self._http.post(
                "/v1/" + endpoint,
                json=payload.model_dump(mode="json", exclude_none=True),
                headers=headers,
            )
        except httpx.HTTPError as exc:
            raise BakongError("Could not reach Bakong") from exc

    async def _post[Envelope: BakongEnvelope](
        self,
        endpoint: str,
        payload: BaseModel,
        model: type[Envelope],
        *,
        auth: bool = True,
    ) -> Envelope:
        token = self._token if auth else ""
        if auth and not token:
            token = await self._refresh_token(token)

        response = await self._send(endpoint, payload, token)
        if auth and response.status_code == 401:
            token = await self._refresh_token(token)
            response = await self._send(endpoint, payload, token)

        return self._parse_response(endpoint, response, model)

    async def _refresh_token(self, previous_token: str) -> str:
        async with self._renew_lock:
            # Another request may have renewed the same token while we waited.
            if self._token == previous_token:
                await self._renew()
            return self._token

    @staticmethod
    def _parse_response[Envelope: BakongEnvelope](
        endpoint: str, response: httpx.Response, model: type[Envelope]
    ) -> Envelope:
        if response.status_code == 429:
            raise BakongLimitExceeded("Bakong rate limit reached")
        if not response.is_success:
            raise BakongError(f"Bakong returned HTTP {response.status_code}")
        try:
            body = model.model_validate(response.json(parse_float=Decimal))
        except ValueError as exc:
            raise BakongError("Invalid response from Bakong") from exc

        if body.responseCode == 1:
            # A missing or failed transaction is a valid lookup result.
            if endpoint.startswith("check_transaction_by_") and body.errorCode in (1, 3):
                return body
            if endpoint == "check_bakong_account" and body.errorCode in (11, 12):
                return body
            raise BakongError(f"Bakong rejected {endpoint} (error {body.errorCode})")
        if body.errorCode not in (None, 0) or (
            body.data is None and endpoint != "check_bakong_account"
        ):
            raise BakongError("Inconsistent Bakong response")
        return body

    async def _renew(self) -> None:
        if not self.settings.bakong_email:
            raise BakongError("BAKONG_EMAIL is required for token renewal")
        body = await self._post(
            "renew_token",
            RenewTokenRequest(email=self.settings.bakong_email),
            BakongEnvelope[TokenData],
            auth=False,
        )
        if body.data is None:
            raise BakongError("Missing Bakong token")
        self._token = body.data.token.get_secret_value()

    async def renew_token(self) -> EmptyResponse:
        async with self._renew_lock:
            await self._renew()
        return EmptyResponse(responseCode=0, responseMessage="Token renewed")

    async def generate_deeplink_by_qr(
        self, qr: str, source_info: SourceInfo | None = None
    ) -> DeeplinkResponse:
        return await self._post(
            "generate_deeplink_by_qr",
            GenerateDeeplinkRequest(qr=qr, sourceInfo=source_info),
            DeeplinkResponse,
            auth=False,
        )

    async def check_transaction_by_md5(self, md5: str) -> TransactionResponse:
        return await self._post(
            "check_transaction_by_md5", Md5Request(md5=md5), TransactionResponse
        )

    async def check_transaction_by_hash(self, hash_value: str) -> TransactionResponse:
        return await self._post(
            "check_transaction_by_hash",
            HashRequest(hash=hash_value),
            TransactionResponse,
        )

    async def check_transaction_by_short_hash(
        self, hash_value: str, amount: float, currency: Literal["USD", "KHR"]
    ) -> TransactionResponse:
        return await self._post(
            "check_transaction_by_short_hash",
            ShortHashRequest(hash=hash_value, amount=amount, currency=currency),
            TransactionResponse,
        )

    async def check_bakong_account(self, account_id: str) -> EmptyResponse:
        return await self._post(
            "check_bakong_account", AccountRequest(accountId=account_id), EmptyResponse
        )

    async def check_transaction_by_instruction_ref(
        self, instruction_ref: str
    ) -> TransactionResponse:
        return await self._post(
            "check_transaction_by_instruction_ref",
            InstructionReferenceRequest(instructionRef=instruction_ref),
            TransactionResponse,
        )

    async def check_transaction_by_external_ref(self, external_ref: str) -> TransactionResponse:
        return await self._post(
            "check_transaction_by_external_ref",
            ExternalReferenceRequest(externalRef=external_ref),
            TransactionResponse,
        )

    async def check_transaction_by_md5_list(self, md5_list: list[str]) -> Md5ListResponse:
        return await self._post(
            "check_transaction_by_md5_list", Md5ListRequest(md5_list), Md5ListResponse
        )

    async def check_transaction_by_hash_list(self, hashes: list[str]) -> HashListResponse:
        return await self._post(
            "check_transaction_by_hash_list", HashListRequest(hashes), HashListResponse
        )
