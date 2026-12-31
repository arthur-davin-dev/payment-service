from collections.abc import AsyncIterator
from datetime import date

from sqlalchemy import text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.config import get_settings
from app.models import BakongUsage, Base

engine = create_async_engine(get_settings().database_url, pool_pre_ping=True)
SessionLocal = async_sessionmaker(engine, expire_on_commit=False)


async def get_session() -> AsyncIterator[AsyncSession]:
    async with SessionLocal() as session:
        yield session


async def reserve_bakong_request(day: date, limit: int) -> bool:
    """Count each outgoing call atomically, even if payment processing later fails."""
    stmt = (
        insert(BakongUsage)
        .values(day=day, requests=1)
        .on_conflict_do_update(
            index_elements=[BakongUsage.day],
            set_={"requests": BakongUsage.requests + 1},
            where=BakongUsage.requests < limit,
        )
        .returning(BakongUsage.requests)
    )
    async with SessionLocal.begin() as session:
        return await session.scalar(stmt) is not None


async def initialize_database() -> None:
    async with engine.begin() as connection:
        # Serialize schema setup when multiple API workers start together.
        await connection.execute(text("SELECT pg_advisory_xact_lock(648287136)"))
        await connection.run_sync(Base.metadata.create_all)
        await connection.execute(text(
            "ALTER TABLE payments ADD COLUMN IF NOT EXISTS stripe_ui_mode VARCHAR(20), "
            "ADD COLUMN IF NOT EXISTS order_synced_at TIMESTAMPTZ"
        ))
