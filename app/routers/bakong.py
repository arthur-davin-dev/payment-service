from secrets import compare_digest
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from fastapi.security import APIKeyHeader

from app.config import get_settings
from app.dependencies import BakongClientDep
from app.schemas import bakong as schema

admin_key = APIKeyHeader(name="X-Bakong-Admin-Key", auto_error=False)


async def require_admin(key: Annotated[str | None, Depends(admin_key)]) -> None:
    expected = get_settings().bakong_admin_key.get_secret_value()
    if not expected:
        raise HTTPException(503, "Bakong diagnostic routes are disabled")
    if not key or not compare_digest(key.encode(), expected.encode()):
        raise HTTPException(401, "Invalid Bakong admin key")


router = APIRouter(
    prefix="/api/bakong/v1",
    tags=["Bakong Open API"],
    dependencies=[Depends(require_admin)],
)


@router.post("/renew_token")
async def renew_token(client: BakongClientDep) -> schema.EmptyResponse:
    """Renew using the configured email. The access token stays on the server."""
    return await client.renew_token()


@router.post("/generate_deeplink_by_qr")
async def generate_deeplink_by_qr(
    body: schema.GenerateDeeplinkRequest, client: BakongClientDep
) -> schema.DeeplinkResponse:
    return await client.generate_deeplink_by_qr(body.qr, body.sourceInfo)


@router.post("/check_transaction_by_md5")
async def check_transaction_by_md5(
    body: schema.Md5Request, client: BakongClientDep
) -> schema.TransactionResponse:
    return await client.check_transaction_by_md5(body.md5)


@router.post("/check_transaction_by_hash")
async def check_transaction_by_hash(
    body: schema.HashRequest, client: BakongClientDep
) -> schema.TransactionResponse:
    return await client.check_transaction_by_hash(body.hash)


@router.post("/check_transaction_by_short_hash")
async def check_transaction_by_short_hash(
    body: schema.ShortHashRequest, client: BakongClientDep
) -> schema.TransactionResponse:
    return await client.check_transaction_by_short_hash(body.hash, body.amount, body.currency)


@router.post("/check_bakong_account")
async def check_bakong_account(
    body: schema.AccountRequest, client: BakongClientDep
) -> schema.EmptyResponse:
    return await client.check_bakong_account(body.accountId)


@router.post("/check_transaction_by_instruction_ref")
async def check_transaction_by_instruction_ref(
    body: schema.InstructionReferenceRequest, client: BakongClientDep
) -> schema.TransactionResponse:
    return await client.check_transaction_by_instruction_ref(body.instructionRef)


@router.post("/check_transaction_by_external_ref")
async def check_transaction_by_external_ref(
    body: schema.ExternalReferenceRequest, client: BakongClientDep
) -> schema.TransactionResponse:
    return await client.check_transaction_by_external_ref(body.externalRef)


@router.post("/check_transaction_by_md5_list")
async def check_transaction_by_md5_list(
    body: schema.Md5ListRequest, client: BakongClientDep
) -> schema.Md5ListResponse:
    return await client.check_transaction_by_md5_list(body.root)


@router.post("/check_transaction_by_hash_list")
async def check_transaction_by_hash_list(
    body: schema.HashListRequest, client: BakongClientDep
) -> schema.HashListResponse:
    return await client.check_transaction_by_hash_list(body.root)
