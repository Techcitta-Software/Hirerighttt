"""Comprehensive edge-case tests for Payments, Retakes & Scheduling."""

from __future__ import annotations

import hashlib
import hmac
import json
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

from app.db import store as db_store
from app.node_config import config
from app.routes import payment_routes
from app.server import runtime
from app.services import interview_invites as ii
from app.services import retake_payments as rp


def _webhook_sig(raw_body: bytes, secret: str) -> str:
    return hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()


class _FakeCursor:
    def __init__(self, row=None):
        self._row = row

    def fetchone(self):
        return self._row


class _FakeConn:
    def __init__(self, row=None):
        self._row = row
        self.executed: list[tuple[str, tuple]] = []
        self.committed = False
        self.rolled_back = False

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def execute(self, sql: str, params: tuple = ()):
        self.executed.append((sql, params))
        if sql.strip().upper().startswith("SELECT"):
            return _FakeCursor(self._row)
        return _FakeCursor()

    def commit(self):
        self.committed = True

    def rollback(self):
        self.rolled_back = True


class _FakePool:
    def __init__(self, conn: _FakeConn | None = None):
        self.conn = conn or _FakeConn()

    def connection(self):
        return self.conn


# ==============================================================================
# 1. Employer role guard on retake payment endpoints (403) & auth/DB guards
# ==============================================================================


@pytest.mark.parametrize(
    "method, path, kwargs",
    [
        ("GET", "/api/payments/retake/status", {}),
        ("POST", "/api/payments/retake/order", {}),
        (
            "POST",
            "/api/payments/retake/verify",
            {"json": {"razorpay_order_id": "ord_1", "razorpay_payment_id": "pay_1", "razorpay_signature": "sig_1"}},
        ),
    ],
)
def test_employer_cannot_access_retake_payment_endpoints(
    client: TestClient, monkeypatch, method: str, path: str, kwargs: dict
) -> None:
    async def fake_auth_email(_request):
        return "employer@acme.test"

    monkeypatch.setattr(runtime, "require_auth_email", fake_auth_email)
    monkeypatch.setattr(
        runtime,
        "load_db",
        lambda: {"users": [{"id": "emp-1", "email": "employer@acme.test", "role": "employer"}]},
    )

    res = client.request(method, path, **kwargs)
    assert res.status_code == 403
    assert res.json() == {"error": "Candidates only."}


@pytest.mark.parametrize(
    "method, path",
    [
        ("GET", "/api/payments/retake/status"),
        ("POST", "/api/payments/retake/order"),
        ("POST", "/api/payments/retake/verify"),
    ],
)
def test_retake_payment_endpoints_require_authentication(client: TestClient, method: str, path: str) -> None:
    res = client.request(method, path)
    assert res.status_code == 401


@pytest.mark.parametrize(
    "method, path, kwargs",
    [
        ("GET", "/api/payments/retake/status", {}),
        ("POST", "/api/payments/retake/order", {}),
        (
            "POST",
            "/api/payments/retake/verify",
            {"json": {"razorpay_order_id": "ord_1", "razorpay_payment_id": "pay_1", "razorpay_signature": "sig_1"}},
        ),
    ],
)
def test_candidate_gets_503_when_db_unready_on_retake_endpoints(
    client: TestClient, monkeypatch, method: str, path: str, kwargs: dict
) -> None:
    async def fake_auth_email(_request):
        return "candidate@example.com"

    monkeypatch.setattr(runtime, "require_auth_email", fake_auth_email)
    monkeypatch.setattr(
        runtime,
        "load_db",
        lambda: {"users": [{"id": "cand-1", "email": "candidate@example.com", "role": "candidate"}]},
    )
    monkeypatch.setattr(payment_routes, "_db_ready", lambda: False)

    res = client.request(method, path, **kwargs)
    assert res.status_code == 503
    assert res.json().get("code") == "PAYMENTS_NOT_CONFIGURED"


# ==============================================================================
# 2. Razorpay webhook edge cases
# ==============================================================================


def test_razorpay_webhook_returns_503_when_secret_missing(client: TestClient, monkeypatch) -> None:
    monkeypatch.delenv("RAZORPAY_WEBHOOK_SECRET", raising=False)
    res = client.post("/api/payments/razorpay/webhook", content=b"{}")
    assert res.status_code == 503
    assert res.json() == {"error": "Webhook not configured."}


def test_razorpay_webhook_rejects_invalid_signature_and_invalid_json(client: TestClient, monkeypatch) -> None:
    secret = "whsec_test_123"
    monkeypatch.setenv("RAZORPAY_WEBHOOK_SECRET", secret)

    bad_sig = client.post(
        "/api/payments/razorpay/webhook",
        content=b'{"event":"payment.captured"}',
        headers={"x-razorpay-signature": "bad-sig"},
    )
    assert bad_sig.status_code == 400
    assert bad_sig.json() == {"error": "Invalid signature."}

    raw_bad_json = b"{not-json"
    bad_json = client.post(
        "/api/payments/razorpay/webhook",
        content=raw_bad_json,
        headers={"x-razorpay-signature": _webhook_sig(raw_bad_json, secret)},
    )
    assert bad_json.status_code == 400
    assert bad_json.json() == {"error": "Invalid body."}


def test_razorpay_webhook_returns_503_when_db_unready_after_signature_check(client: TestClient, monkeypatch) -> None:
    secret = "whsec_test_123"
    monkeypatch.setenv("RAZORPAY_WEBHOOK_SECRET", secret)
    monkeypatch.setattr(payment_routes, "_db_ready", lambda: False)

    payload = json.dumps(
        {
            "event": "payment.captured",
            "payload": {"payment": {"entity": {"id": "pay_1", "order_id": "order_1", "currency": "INR", "amount": 8900}}},
        }
    ).encode("utf-8")

    res = client.post(
        "/api/payments/razorpay/webhook",
        content=payload,
        headers={"x-razorpay-signature": _webhook_sig(payload, secret)},
    )
    assert res.status_code == 503
    assert res.json() == {"error": "Payments need the database.", "code": "PAYMENTS_NOT_CONFIGURED"}


def test_razorpay_webhook_ignores_non_payment_events_even_when_db_unready(client: TestClient, monkeypatch) -> None:
    secret = "whsec_test_123"
    monkeypatch.setenv("RAZORPAY_WEBHOOK_SECRET", secret)
    monkeypatch.setattr(payment_routes, "_db_ready", lambda: False)

    payload = json.dumps({"event": "payment.failed", "payload": {}}).encode("utf-8")
    res = client.post(
        "/api/payments/razorpay/webhook",
        content=payload,
        headers={"x-razorpay-signature": _webhook_sig(payload, secret)},
    )
    assert res.status_code == 200
    assert res.json() == {"ok": True, "ignored": True}


@pytest.mark.parametrize("currency", ["USD", "EUR", "", None])
def test_razorpay_webhook_ignores_non_inr_currency(client: TestClient, monkeypatch, currency) -> None:
    secret = "whsec_test_123"
    monkeypatch.setenv("RAZORPAY_WEBHOOK_SECRET", secret)
    monkeypatch.setattr(payment_routes, "_db_ready", lambda: True)

    called = []
    monkeypatch.setattr(rp, "record_paid_order_from_webhook", lambda *a, **k: called.append(a) or "recorded")

    payload = json.dumps(
        {
            "event": "order.paid",
            "payload": {
                "payment": {
                    "entity": {
                        "id": "pay_1",
                        "order_id": "order_1",
                        "currency": currency,
                        "amount": 8900,
                    }
                }
            },
        }
    ).encode("utf-8")

    res = client.post(
        "/api/payments/razorpay/webhook",
        content=payload,
        headers={"x-razorpay-signature": _webhook_sig(payload, secret)},
    )
    assert res.status_code == 200
    assert res.json() == {"ok": True, "ignored": True}
    assert called == []


@pytest.mark.parametrize("amount_val, expected_paise", [(True, None), (False, None), ("8900", None), (8900, 8900)])
def test_razorpay_webhook_rejects_bool_amount_and_accepts_int_amount(
    client: TestClient, monkeypatch, amount_val, expected_paise
) -> None:
    secret = "whsec_test_123"
    monkeypatch.setenv("RAZORPAY_WEBHOOK_SECRET", secret)
    monkeypatch.setattr(payment_routes, "_db_ready", lambda: True)
    monkeypatch.setattr(db_store, "db_pool", lambda _url: _FakePool())

    captured_amounts: list[int | None] = []

    def fake_record(_conn, _order_id: str, _payment_id: str, amount_paise: int | None) -> str:
        captured_amounts.append(amount_paise)
        return "recorded"

    monkeypatch.setattr(rp, "record_paid_order_from_webhook", fake_record)

    payload = json.dumps(
        {
            "event": "payment.captured",
            "payload": {
                "payment": {
                    "entity": {
                        "id": "pay_1",
                        "order_id": "order_1",
                        "currency": "INR",
                        "amount": amount_val,
                    }
                }
            },
        }
    ).encode("utf-8")

    res = client.post(
        "/api/payments/razorpay/webhook",
        content=payload,
        headers={"x-razorpay-signature": _webhook_sig(payload, secret)},
    )
    assert res.status_code == 200
    assert res.json() == {"ok": True, "result": "recorded"}
    assert captured_amounts == [expected_paise]


def test_record_paid_order_from_webhook_outcomes() -> None:
    assert rp.record_paid_order_from_webhook(_FakeConn(row=None), "ord_missing", "pay_1", 8900) == "unknown"
    assert (
        rp.record_paid_order_from_webhook(_FakeConn(row={"id": "1", "status": "paid", "amount_paise": 8900}), "ord_1", "pay_1", 8900)
        == "already"
    )
    assert (
        rp.record_paid_order_from_webhook(_FakeConn(row={"id": "1", "status": "used", "amount_paise": 8900}), "ord_1", "pay_1", 8900)
        == "already"
    )
    assert (
        rp.record_paid_order_from_webhook(_FakeConn(row={"id": "1", "status": "created", "amount_paise": 8900}), "ord_1", "pay_1", 100)
        == "mismatch"
    )
    # amount_paise=None (e.g. when webhook sent bool True) skips mismatch check and records
    conn = _FakeConn(row={"id": "1", "status": "created", "amount_paise": 8900})
    assert rp.record_paid_order_from_webhook(conn, "ord_1", "pay_1", None) == "recorded"
    assert len(conn.executed) == 2


def test_webhook_and_checkout_signatures_handle_non_ascii_safely() -> None:
    assert not rp.valid_signature("ord_1", "pay_1", "bad-✓-sig", secret="sec")
    assert not rp.valid_webhook_signature(b'{"a":1}', "bad-✓-sig", secret="sec")
    assert not rp.valid_webhook_signature(b"", "sig", secret="sec")


# ==============================================================================
# 3. Scheduling & invite_access_state edge cases
# ==============================================================================


def test_invite_access_state_future_open_expired_and_boundaries() -> None:
    now = datetime(2026, 12, 16, 10, 0, tzinfo=timezone.utc)
    start = now + timedelta(minutes=30)
    end = start + timedelta(minutes=15)

    # Future window -> too_early
    early = ii.invite_access_state({"scheduled_start": start, "scheduled_end": end}, now=now)
    assert early["status"] == "too_early"
    assert early["canStart"] is False
    assert early["scheduledStart"] == start
    assert early["scheduledEnd"] == end

    # Exact start boundary -> open
    at_start = ii.invite_access_state({"scheduled_start": start, "scheduled_end": end}, now=start)
    assert at_start["status"] == "open"
    assert at_start["canStart"] is True

    # Middle of window -> open
    mid = ii.invite_access_state({"scheduled_start": start, "scheduled_end": end}, now=start + timedelta(minutes=5))
    assert mid["status"] == "open"
    assert mid["canStart"] is True

    # Exact end boundary -> expired
    at_end = ii.invite_access_state({"scheduled_start": start, "scheduled_end": end}, now=end)
    assert at_end["status"] == "expired"
    assert at_end["canStart"] is False

    # Past window -> expired
    past = ii.invite_access_state({"scheduled_start": start, "scheduled_end": end}, now=end + timedelta(hours=1))
    assert past["status"] == "expired"
    assert past["canStart"] is False


def test_invite_access_state_inverted_or_zero_length_window_is_invalid() -> None:
    now = datetime(2026, 12, 16, 10, 0, tzinfo=timezone.utc)
    equal = ii.invite_access_state({"scheduled_start": now, "scheduled_end": now}, now=now)
    assert equal == {"status": "invalid", "canStart": False, "scheduledStart": None, "scheduledEnd": None}

    inverted = ii.invite_access_state(
        {"scheduled_start": now + timedelta(minutes=10), "scheduled_end": now},
        now=now,
    )
    assert inverted == {"status": "invalid", "canStart": False, "scheduledStart": None, "scheduledEnd": None}


def test_invite_access_state_parses_iso_z_and_offset_strings() -> None:
    now = datetime(2026, 12, 16, 10, 0, tzinfo=timezone.utc)
    res = ii.invite_access_state(
        {
            "scheduled_start": "2026-12-16T09:50:00Z",
            "scheduled_end": "2026-12-16T15:45:00+05:30",  # 10:15 UTC
        },
        now=now,
    )
    assert res["status"] == "open"
    assert res["canStart"] is True


@pytest.mark.parametrize(
    "start, end",
    [
        (None, "2026-12-16T10:15:00Z"),
        ("2026-12-16T10:00:00Z", None),
        (None, None),
        ("", "2026-12-16T10:15:00Z"),
        ("not-a-timestamp", "2026-12-16T10:15:00Z"),
        ("2026-12-16T10:00:00Z", "bad-end"),
    ],
)
def test_invite_access_state_raises_value_error_on_none_or_malformed_timestamps(start, end) -> None:
    now = datetime(2026, 12, 16, 10, 0, tzinfo=timezone.utc)
    with pytest.raises(ValueError):
        ii.invite_access_state({"scheduled_start": start, "scheduled_end": end}, now=now)


def test_validate_invite_start_edge_cases() -> None:
    now = datetime(2026, 12, 16, 10, 0, tzinfo=timezone.utc)
    assert ii.validate_invite_start(None, "a@example.com", now=now)["status"] == 404

    inv = {
        "candidate_email": "A@example.com",
        "scheduled_start": now - timedelta(minutes=5),
        "scheduled_end": now + timedelta(minutes=10),
    }
    assert ii.validate_invite_start(inv, "other@example.com", now=now)["status"] == 403
    assert ii.validate_invite_start(inv, "  a@example.com ", now=now) == {"ok": True}

    early_inv = {**inv, "scheduled_start": now + timedelta(minutes=5)}
    assert ii.validate_invite_start(early_inv, "a@example.com", now=now)["status"] == 409

    expired_inv = {**inv, "scheduled_end": now - timedelta(minutes=1)}
    assert ii.validate_invite_start(expired_inv, "a@example.com", now=now)["status"] == 410
