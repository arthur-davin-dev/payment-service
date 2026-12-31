from typing import Annotated, Any

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.ext.asyncio import AsyncSession

from app.clients.bakong import BakongClient
from app.clients.ecommerce import EcommerceClient
from app.config import get_settings
from app.database import get_session
from app.security import IAMKeysUnavailable, verify_access_token

bearer = HTTPBearer(auto_error=False)


async def get_bakong_client(request: Request) -> BakongClient:
    return request.app.state.bakong_client


async def get_ecommerce_client(request: Request) -> EcommerceClient:
    return request.app.state.ecommerce_client


async def get_current_user(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
) -> dict[str, Any]:
    if credentials is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Bearer access token required")
    try:
        claims = await verify_access_token(credentials.credentials, get_settings())
        return {**claims, "_access_token": credentials.credentials}
    except IAMKeysUnavailable as exc:
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE, "Payment Service could not reach IAM. Try again."
        ) from exc
    except ValueError as exc:
        raise HTTPException(
            status.HTTP_401_UNAUTHORIZED,
            "Invalid or expired IAM access token",
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc


BakongClientDep = Annotated[BakongClient, Depends(get_bakong_client)]
EcommerceClientDep = Annotated[EcommerceClient, Depends(get_ecommerce_client)]
CurrentUserDep = Annotated[dict[str, Any], Depends(get_current_user)]
SessionDep = Annotated[AsyncSession, Depends(get_session)]
