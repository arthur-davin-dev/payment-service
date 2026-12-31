import asyncio
from contextlib import asynccontextmanager, suppress

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from app.clients.bakong import BakongClient, BakongError, BakongLimitExceeded
from app.clients.ecommerce import EcommerceClient
from app.clients.stripe import StripeUnavailable
from app.config import get_settings
from app.database import engine, initialize_database, reserve_bakong_request
from app.routers.bakong import router as bakong_router
from app.routers.payments import router as payments_router
from app.services.payments import PaymentConflict, PaymentNotFound, retry_order_updates


@asynccontextmanager
async def lifespan(app: FastAPI):
    bakong_client = BakongClient(reserve_request=reserve_bakong_request)
    app.state.bakong_client = bakong_client
    settings = get_settings()
    ecommerce_client = EcommerceClient(
        order_base_url=settings.order_service_url,
        customer_base_url=settings.customer_service_url,
        timeout_seconds=settings.spring_service_timeout_seconds,
    )
    app.state.ecommerce_client = ecommerce_client
    try:
        await initialize_database()
        worker = asyncio.create_task(retry_order_updates(ecommerce_client))
        try:
            yield
        finally:
            worker.cancel()
            with suppress(asyncio.CancelledError):
                await worker
    finally:
        await bakong_client.close()
        await ecommerce_client.close()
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


@app.exception_handler(StripeUnavailable)
async def stripe_unavailable(request: Request, exc: StripeUnavailable) -> JSONResponse:
    return JSONResponse(status_code=503, content={"detail": str(exc)})


@app.exception_handler(PaymentConflict)
async def payment_conflict(request: Request, exc: PaymentConflict) -> JSONResponse:
    return JSONResponse(status_code=409, content={"detail": str(exc)})


@app.get("/health")
async def health():
    return {"status": "ok"}
