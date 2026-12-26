from typing import Annotated

from fastapi import Depends, Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.clients.bakong import BakongClient
from app.database import get_session


async def get_bakong_client(request: Request) -> BakongClient:
    return request.app.state.bakong_client


BakongClientDep = Annotated[BakongClient, Depends(get_bakong_client)]
SessionDep = Annotated[AsyncSession, Depends(get_session)]
