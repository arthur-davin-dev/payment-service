from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from app.clients.bakong import BakongClient, BakongError, BakongLimitExceeded
from app.database import engine, reserve_bakong_request
from app.models import Base
from app.routers.bakong import router as bakong_router
from app.routers.payments import router as payments_router
from app.services.payments import PaymentNotFound


@asynccontextmanager
async def lifespan(app: FastAPI):
    bakong_client = BakongClient(reserve_request=reserve_bakong_request)
    app.state.bakong_client = bakong_client
    try:
        async with engine.begin() as connection:
            await connection.run_sync(Base.metadata.create_all)
        yield
    finally:
        await bakong_client.close()
        await engine.dispose()


app = FastAPI(title="Payment Service", version="0.1.0", lifespan=lifespan)
app.include_router(payments_router)
app.include_router(bakong_router)


@app.exception_handler(BakongError)
async def bakong_error(request: Request, exc: BakongError) -> JSONResponse:
    code = 429 if isinstance(exc, BakongLimitExceeded) else 502
    return JSONResponse(status_code=code, content={"detail": str(exc)})


@app.exception_handler(PaymentNotFound)
async def payment_not_found(request: Request, exc: PaymentNotFound) -> JSONResponse:
    return JSONResponse(status_code=404, content={"detail": "Payment not found"})


@app.get("/health")
async def health():
    return {"status": "ok"}
