"""Paid interview retakes (Razorpay) routes."""

from __future__ import annotations

import asyncio
import json as _json

from fastapi import APIRouter, Body, Request
from fastapi.responses import Response
from psycopg.rows import dict_row

from app.db import store as db_store
from app.db.finders import find_user
from app.db.persistence import persistence_ready
from app.node_config import config
from app.routes._common import ApiJsonRoute, AuthEmail, api_json, safe_error_message
from app.routes.schemas import RetakeVerifyBody
from app.server import runtime
from app.services import retake_payments as rp

router = APIRouter(route_class=ApiJsonRoute)


def _db_ready() -> bool:
    return persistence_ready(config.database_url)


async def _is_employer(email: str) -> bool:
    db = runtime.load_db()
    user = await asyncio.to_thread(find_user, db, email=email)
    return bool(user and user.get("role") == "employer")


def _with_conn(fn, *args):
    pool = db_store.db_pool(config.database_url)

    def run():
        with pool.connection() as conn:
            conn.row_factory = dict_row
            out = fn(conn, *args)
            conn.commit()
            return out

    return asyncio.to_thread(run)


def _conn_factory():
    pool = db_store.db_pool(config.database_url)
    conn_cm = pool.connection()

    class _Cm:
        def __enter__(self_inner):
            c = conn_cm.__enter__()
            c.row_factory = dict_row
            return c

        def __exit__(self_inner, *exc):
            return conn_cm.__exit__(*exc)

    return _Cm()


@router.get("/payments/retake/status")
async def retake_status(email: str = AuthEmail) -> Response:
    if await _is_employer(email):
        return api_json(403, {"error": "Candidates only."})
    if not _db_ready():
        return api_json(503, {"error": "Payments need the database.", "code": "PAYMENTS_NOT_CONFIGURED"})
    try:
        return api_json(200, await _with_conn(rp.retake_status, email))
    except rp.RetakePaymentError as err:
        return api_json(err.status, {"error": safe_error_message(err, err.status), "code": err.code})


@router.post("/payments/retake/order")
async def create_retake_order(email: str = AuthEmail) -> Response:
    if await _is_employer(email):
        return api_json(403, {"error": "Candidates only."})
    if not _db_ready():
        return api_json(503, {"error": "Payments need the database.", "code": "PAYMENTS_NOT_CONFIGURED"})
    if not runtime.rate_limit(f"retake-order:{email}", 10, 60_000):
        return api_json(429, {"error": "Too many payment attempts. Try again in a minute."})
    try:
        return api_json(201, await rp.create_order(_conn_factory, email))
    except rp.RetakePaymentError as err:
        return api_json(err.status, {"error": safe_error_message(err, err.status), "code": err.code})


@router.post("/payments/retake/verify")
async def verify_retake_payment(
    payload: RetakeVerifyBody = Body(default_factory=RetakeVerifyBody),
    email: str = AuthEmail,
) -> Response:
    if await _is_employer(email):
        return api_json(403, {"error": "Candidates only."})
    if not _db_ready():
        return api_json(503, {"error": "Payments need the database.", "code": "PAYMENTS_NOT_CONFIGURED"})
    if not runtime.rate_limit(f"retake-verify:{email}", 20, 60_000):
        return api_json(429, {"error": "Too many payment attempts. Try again in a minute."})
    try:
        out = await _with_conn(
            rp.verify_payment,
            email,
            str(payload.razorpay_order_id or "")[:100],
            str(payload.razorpay_payment_id or "")[:100],
            str(payload.razorpay_signature or "")[:200],
        )
        return api_json(200, out)
    except rp.RetakePaymentError as err:
        return api_json(err.status, {"error": safe_error_message(err, err.status), "code": err.code})


@router.post("/payments/razorpay/webhook")
async def razorpay_webhook(request: Request) -> Response:
    if not rp.razorpay_webhook_secret():
        return api_json(503, {"error": "Webhook not configured."})
    raw = await request.body()
    if not rp.valid_webhook_signature(raw, request.headers.get("x-razorpay-signature") or ""):
        return api_json(400, {"error": "Invalid signature."})
    try:
        event = _json.loads(raw.decode("utf-8"))
    except ValueError:
        return api_json(400, {"error": "Invalid body."})
    if event.get("event") not in ("payment.captured", "order.paid"):
        return api_json(200, {"ok": True, "ignored": True})
    if not _db_ready():
        return api_json(503, {"error": "Payments need the database.", "code": "PAYMENTS_NOT_CONFIGURED"})
    payment = ((event.get("payload") or {}).get("payment") or {}).get("entity") or {}
    order_id = str(payment.get("order_id") or "")[:100]
    payment_id = str(payment.get("id") or "")[:100]
    currency = str(payment.get("currency") or "").upper()
    if not order_id or not payment_id or currency != "INR":
        return api_json(200, {"ok": True, "ignored": True})
    amount = payment.get("amount")
    amount_paise = amount if isinstance(amount, int) and not isinstance(amount, bool) else None
    pool = db_store.db_pool(config.database_url)

    def run() -> str:
        with pool.connection() as conn:
            conn.row_factory = dict_row
            out = rp.record_paid_order_from_webhook(
                conn, order_id, payment_id, amount_paise
            )
            conn.commit()
            return out

    outcome = await asyncio.to_thread(run)
    return api_json(200, {"ok": True, "result": outcome})
