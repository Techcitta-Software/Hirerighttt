from __future__ import annotations

import asyncio
import logging
import os
import time
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.node_config import assert_production_config, config, is_prod_like
from app.routes.admin_routes import router as admin_routes_router
from app.routes.assessment_routes import router as assessment_routes_router
from app.routes.auth_node import router as auth_node_router
from app.routes.candidate_routes import router as candidate_routes_router
from app.routes.confidential_routes import router as confidential_routes_router
from app.routes.health_node import router as health_node_router
from app.routes.interview_routes import router as interview_routes_router
from app.routes.jobs_routes import router as jobs_routes_router
from app.routes.meta_node import router as meta_node_router
from app.routes.payment_routes import router as payment_routes_router
from app.routes.schedule_routes import router as schedule_routes_router
from app.routes.tts_node import router as tts_node_router
from app.routes.vendor_routes import router as vendor_routes_router
from app.server import observability, runtime

logger = logging.getLogger("hireright.api")


def _storage_startup_checks() -> None:
    """S3 diagnostics (HIRERIGHTTT_S3_DESIGN.md 1.1 / 2.3). The key-env check runs inline (it may refuse to start
    when S3_KEY_ENV is set explicitly and contradicts the bucket); HeadBucket runs in a daemon thread so a slow or
    denied S3 never delays startup; a failure is only logged (no secrets). S3_STARTUP_CHECK=false disables both."""
    if (os.environ.get("S3_STARTUP_CHECK") or "true").strip().lower() in ("0", "false", "no", "off"):
        return
    import threading

    from app.services.storage.s3_storage import log_storage_startup_check, s3_storage_configured

    log_storage_startup_check(check_bucket=False)
    if not s3_storage_configured():
        return

    def _head() -> None:
        try:
            log_storage_startup_check(check_env=False)
        except Exception:
            logger.warning("S3 startup check failed", exc_info=True)

    threading.Thread(target=_head, name="s3-startup-check", daemon=True).start()


@asynccontextmanager
async def lifespan(_: FastAPI):
    assert_production_config()
    _storage_startup_checks()
    if config.database_url.strip():
        await asyncio.to_thread(runtime.load_db_sync)
    yield
    # Drain in-flight fire-and-forget tasks (audit logs, emails, notifications) before closing pools.
    try:
        from app.server import background

        await background.drain(timeout=10.0)
    except Exception:
        logger.warning("Background tasks did not drain cleanly on shutdown", exc_info=True)
    # Close the Postgres pool while the interpreter is still running. Left to garbage collection it logged a
    # "PythonFinalizationError: cannot join thread at interpreter shutdown" traceback on every stop / reload.
    try:
        from app.services.gemini_client import close_shared_http_client

        await close_shared_http_client()
    except Exception:
        logger.warning("Could not close the Gemini HTTP client cleanly", exc_info=True)
    try:
        from app.db import close_store

        await asyncio.to_thread(close_store)
    except Exception:
        logger.warning("Could not close the database pool cleanly", exc_info=True)


def create_app() -> FastAPI:
    observability.configure_logging(json_logs=is_prod_like)
    observability.init_sentry(config.environment)
    app = FastAPI(title="FynTalent API", lifespan=lifespan)

    allow_origins = config.cors_origins if is_prod_like else list(
        dict.fromkeys([*config.cors_origins, "http://localhost:5173", "http://127.0.0.1:5173"])
    )
    app.include_router(health_node_router, prefix="/api")
    app.include_router(auth_node_router, prefix="/api")
    app.include_router(meta_node_router, prefix="/api")
    app.include_router(tts_node_router, prefix="/api")
    app.include_router(jobs_routes_router, prefix="/api")
    app.include_router(vendor_routes_router, prefix="/api")
    # Schedule routes register /interview-invites/{token}/reschedule before /interview-invites/{token}.
    app.include_router(schedule_routes_router, prefix="/api")
    app.include_router(interview_routes_router, prefix="/api")
    app.include_router(admin_routes_router, prefix="/api")
    app.include_router(candidate_routes_router, prefix="/api")
    app.include_router(confidential_routes_router, prefix="/api")
    app.include_router(payment_routes_router, prefix="/api")
    app.include_router(assessment_routes_router, prefix="/api")

    @app.exception_handler(RequestValidationError)
    async def _validation_error(_: Request, __: RequestValidationError) -> JSONResponse:
        return JSONResponse(status_code=400, content={"error": "Invalid JSON body."})

    @app.exception_handler(StarletteHTTPException)
    async def _http_exception(request: Request, exc: StarletteHTTPException) -> JSONResponse:
        if exc.status_code == 404 and request.url.path.startswith("/api"):
            return JSONResponse(status_code=404, content={"error": "Not found"})
        return JSONResponse(
            status_code=exc.status_code,
            content={"detail": exc.detail},
            headers=getattr(exc, "headers", None),
        )

    @app.exception_handler(Exception)
    async def _unhandled(request: Request, exc: Exception) -> JSONResponse:
        # Native routes (signup, login, profile, ...) have no dispatch catch-all: answer JSON, never a bare text 500.
        logger.exception("Unhandled error for %s %s", request.method, request.url.path)
        observability.capture_exception(exc)
        return JSONResponse(status_code=500, content={"error": "Server error"})

    @app.get("/api/health/live", include_in_schema=False)
    async def live() -> dict[str, bool]:
        return {"ok": True}

    @app.middleware("http")
    async def request_context(request: Request, call_next):
        rid = observability.new_request_id(request.headers.get("x-request-id"))
        token = observability.request_id_var.set(rid)
        started = time.perf_counter()
        try:
            response = await call_next(request)
            response.headers["X-Request-ID"] = rid
            response.headers.setdefault("X-Content-Type-Options", "nosniff")
            response.headers.setdefault("X-Frame-Options", "DENY")
            response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
            response.headers.setdefault(
                "Permissions-Policy", "camera=(self), microphone=(self), geolocation=()"
            )
            response.headers.setdefault("Content-Security-Policy", "frame-ancestors 'none'")
            if (
                request.url.path.startswith("/api")
                and request.url.path != "/api/logout"
                and response.status_code < 400
            ):
                from app.server.session_cookie import (
                    COOKIE_NAME,
                    response_already_sets_cookie,
                    set_session_cookie,
                )

                held = (request.cookies.get(COOKIE_NAME) or "").strip()
                if held and not response_already_sets_cookie(response):
                    set_session_cookie(response, request, held)
            if request.url.path.startswith("/api") and request.url.path not in ("/api/health", "/api/health/live"):
                logger.info(
                    "%s %s -> %s in %dms",
                    request.method,
                    request.url.path,
                    response.status_code,
                    (time.perf_counter() - started) * 1000,
                )
            return response
        finally:
            observability.request_id_var.reset(token)

    # Registered LAST so it is the OUTERMOST middleware: every response — including the ones the
    # dispatch middleware above returns directly for /api/vendor/*, /api/interview/* … — gets the
    # Access-Control-Allow-* headers. Registered first, only native routes got them and browsers
    # blocked the rest whenever the frontend and API are on different origins (Vercel → Render).
    app.add_middleware(
        CORSMiddleware,
        allow_origins=allow_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type"],
        expose_headers=["X-Request-ID", "Content-Disposition"],
    )
    # Compress JSON responses (the vendor candidate list is ~600 KB of text) for deployments without a compressing
    # CDN in front (CloudFront already compresses /api/*; compressed origin responses pass through it unchanged).
    # Streamed TTS audio is left alone. API_GZIP=0 turns it off.
    if os.environ.get("API_GZIP", "1").strip().lower() not in ("0", "false", "no", "off"):
        from starlette.middleware.gzip import GZipMiddleware

        class _GzipExceptStreams:
            def __init__(self, inner) -> None:
                self.inner = inner
                self.gzip = GZipMiddleware(inner, minimum_size=1024)

            async def __call__(self, scope, receive, send):
                if scope.get("type") == "http" and str(scope.get("path") or "").startswith("/api/tts"):
                    return await self.inner(scope, receive, send)
                return await self.gzip(scope, receive, send)

        app.add_middleware(_GzipExceptStreams)
    # Outermost of all: each HTTP request gets its own unit of work (app/db/uow.py), so the routes below only load
    # the rows they touch and nothing is shared between requests or API instances.
    from app.db.uow import UnitOfWorkMiddleware

    app.add_middleware(UnitOfWorkMiddleware, database_url_fn=lambda: config.database_url)
    # V-12 / V-08: security headers on every response, and the request-size limit checked before anything reads a
    # body (both pure ASGI, outermost).
    from app.server.security import BodyLimitMiddleware, SecurityHeadersMiddleware

    app.add_middleware(SecurityHeadersMiddleware)
    app.add_middleware(BodyLimitMiddleware)

    @app.get("/", include_in_schema=False)
    async def root() -> dict[str, str]:
        return {"service": "hireright-api", "runtime": "python", "health": "/api/health"}

    return app
