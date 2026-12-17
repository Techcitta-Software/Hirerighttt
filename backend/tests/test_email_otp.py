"""Tests for email OTP auth flow and regression tests for hardening fixes."""

from __future__ import annotations

import asyncio
import importlib
import json
import time
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app.db import store as db_store
from app.main import app as main_app
from app.node_config import config
from app.routes import auth_node
from app.server import ratelimit, runtime
from app.services import email_otp, gemini_client, interview_invites, tts


class _KvCur:
    def __init__(self, row=None):
        self._row = row

    def fetchone(self):
        return self._row


class _KvConn:
    def __init__(self, kv: dict[tuple[str, str], dict], queries: list[str]):
        self.kv = kv
        self.queries = queries

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    @contextmanager
    def transaction(self):
        yield

    def execute(self, sql: str, params=()):
        q = " ".join(sql.split()).upper()
        self.queries.append(q)
        if q.startswith("INSERT INTO APP_KV"):
            ns, key, data_json = params[0], params[1], params[2]
            self.kv[(ns, key)] = json.loads(data_json) if isinstance(data_json, str) else dict(data_json)
            return _KvCur(None)
        if q.startswith("SELECT DATA FROM APP_KV") and "FOR UPDATE" in q:
            ns, key = params[0], params[1]
            val = self.kv.get((ns, key))
            return _KvCur({"data": dict(val)} if val is not None else None)
        if q.startswith("UPDATE APP_KV SET DATA"):
            data_json, ns, key = params[0], params[1], params[2]
            self.kv[(ns, key)] = json.loads(data_json) if isinstance(data_json, str) else dict(data_json)
            return _KvCur(None)
        if q.startswith("DELETE FROM APP_KV"):
            ns, key = params[0], params[1]
            self.kv.pop((ns, key), None)
            return _KvCur(None)
        return _KvCur(None)

    def commit(self):
        pass


class _KvPool:
    def __init__(self):
        self.kv: dict[tuple[str, str], dict] = {}
        self.queries: list[str] = []

    def connection(self):
        return _KvConn(self.kv, self.queries)


@pytest.fixture
def otp_env(monkeypatch):
    pool = _KvPool()
    original_url = config.database_url
    object.__setattr__(config, "database_url", "postgresql://fake/otp")
    monkeypatch.setattr(db_store, "db_pool", lambda _url: pool)
    monkeypatch.setattr(email_otp, "db_pool", lambda _url: pool)
    monkeypatch.setattr(runtime, "persist_db", lambda *_a, **_k: None)
    monkeypatch.setattr(auth_node.login_guard, "clear", lambda *_a, **_k: None)
    monkeypatch.setattr(auth_node, "smtp_configured", lambda: False)
    runtime._SESSION_CACHE.clear()
    ratelimit.reset_for_tests()

    db = {
        "users": [
            {
                "id": "u-cand",
                "name": "Candidate One",
                "email": "cand@example.com",
                "role": "jobseeker",
                "status": "active",
                "phone": "+919876543210",
            },
            {
                "id": "u-emp",
                "name": "Employer One",
                "email": "emp@acme.test",
                "role": "employer",
                "companyName": "Acme",
                "status": "active",
                "primaryOrganizationId": "org-1",
            },
            {
                "id": "u-inactive",
                "name": "Inactive User",
                "email": "inactive@example.com",
                "role": "jobseeker",
                "status": "disabled",
            },
        ],
        "profiles": {},
        "interviews": {},
        "applications": {},
    }
    monkeypatch.setattr(runtime, "load_db", lambda: db)
    monkeypatch.setattr(runtime, "load_db_sync", lambda: db)
    registered: dict[str, str] = {}

    async def fake_register_session(token: str, email: str) -> None:
        registered[token] = email

    monkeypatch.setattr(runtime, "register_session", fake_register_session)

    try:
        with TestClient(main_app) as client:
            yield client, pool, registered
    finally:
        object.__setattr__(config, "database_url", original_url)
        ratelimit.reset_for_tests()


def test_otp_login_send_and_verify_single_use(otp_env, monkeypatch):
    client, pool, registered = otp_env
    monkeypatch.setattr(email_otp, "generate_otp_code", lambda: "123456")

    # Unknown / inactive user returns generic 200 without storing an OTP
    res_unknown = client.post("/api/auth/otp/send", json={"email": "nobody@example.com", "purpose": "login"})
    assert res_unknown.status_code == 200
    assert res_unknown.json()["ok"] is True
    assert ("email_otp", "nobody@example.com:login") not in pool.kv

    res_inactive = client.post("/api/auth/otp/send", json={"email": "inactive@example.com", "purpose": "login"})
    assert res_inactive.status_code == 200
    assert ("email_otp", "inactive@example.com:login") not in pool.kv

    # Active user gets OTP stored
    res_send = client.post("/api/auth/otp/send", json={"email": "cand@example.com", "purpose": "login"})
    assert res_send.status_code == 200
    assert res_send.json()["cooldownSeconds"] == email_otp.OTP_COOLDOWN_SECONDS
    assert ("email_otp", "cand@example.com:login") in pool.kv

    # Verify with valid code logs user in and consumes OTP
    res_verify = client.post(
        "/api/auth/otp/verify",
        json={"email": "cand@example.com", "code": "123456", "purpose": "login", "expectedRole": "jobseeker"},
    )
    assert res_verify.status_code == 200, res_verify.text
    body = res_verify.json()
    assert body["ok"] is True
    assert body["user"]["email"] == "cand@example.com"
    assert body["token"] in registered
    assert ("email_otp", "cand@example.com:login") not in pool.kv
    assert any("SELECT DATA FROM APP_KV" in q and "FOR UPDATE" in q for q in pool.queries)

    # Replay of same code fails
    res_replay = client.post(
        "/api/auth/otp/verify",
        json={"email": "cand@example.com", "code": "123456", "purpose": "login"},
    )
    assert res_replay.status_code == 400


def test_otp_signup_send_and_verify(otp_env, monkeypatch):
    client, pool, _registered = otp_env
    monkeypatch.setattr(email_otp, "generate_otp_code", lambda: "654321")

    # Existing email rejected on signup OTP
    res_exists = client.post("/api/auth/otp/send", json={"email": "cand@example.com", "purpose": "signup"})
    assert res_exists.status_code == 409

    # New email succeeds
    res_send = client.post("/api/auth/otp/send", json={"email": "newuser@example.com", "purpose": "signup"})
    assert res_send.status_code == 200
    assert ("email_otp", "newuser@example.com:signup") in pool.kv

    res_verify = client.post(
        "/api/auth/otp/verify",
        json={"email": "newuser@example.com", "code": "654321", "purpose": "signup"},
    )
    assert res_verify.status_code == 200
    assert res_verify.json() == {"ok": True, "verified": True}
    assert ("email_otp", "newuser@example.com:signup") not in pool.kv


def test_otp_lockout_and_expiry_and_role_mismatch(otp_env, monkeypatch):
    client, pool, _registered = otp_env
    monkeypatch.setattr(email_otp, "generate_otp_code", lambda: "111222")

    assert client.post("/api/auth/otp/send", json={"email": "emp@acme.test", "purpose": "login"}).status_code == 200

    # 5 wrong attempts lock out and delete the OTP
    for _ in range(email_otp.OTP_MAX_ATTEMPTS):
        res = client.post(
            "/api/auth/otp/verify",
            json={"email": "emp@acme.test", "code": "999999", "purpose": "login"},
        )
        assert res.status_code == 400
    assert ("email_otp", "emp@acme.test:login") not in pool.kv

    # Even the right code fails now
    res_after = client.post(
        "/api/auth/otp/verify",
        json={"email": "emp@acme.test", "code": "111222", "purpose": "login"},
    )
    assert res_after.status_code == 400

    # Role mismatch check
    ratelimit.reset_for_tests()
    assert client.post("/api/auth/otp/send", json={"email": "emp@acme.test", "purpose": "login"}).status_code == 200
    res_role = client.post(
        "/api/auth/otp/verify",
        json={"email": "emp@acme.test", "code": "111222", "purpose": "login", "expectedRole": "jobseeker"},
    )
    assert res_role.status_code == 403

    # Expired OTP
    pool.kv[("email_otp", "cand@example.com:login")] = {
        "codeHash": email_otp.hash_otp("cand@example.com", "login", "333444"),
        "expiresAt": (datetime.now(timezone.utc) - timedelta(seconds=5)).isoformat(),
        "attempts": 0,
    }
    res_exp = client.post(
        "/api/auth/otp/verify",
        json={"email": "cand@example.com", "code": "333444", "purpose": "login"},
    )
    assert res_exp.status_code == 400
    assert ("email_otp", "cand@example.com:login") not in pool.kv


def test_otp_rate_limits(otp_env):
    client, _pool, _registered = otp_env

    # Per-email cooldown on send
    assert client.post("/api/auth/otp/send", json={"email": "a@example.com", "purpose": "signup"}).status_code == 200
    assert client.post("/api/auth/otp/send", json={"email": "a@example.com", "purpose": "signup"}).status_code == 429

    # Per-IP limit on send (10 total)
    for i in range(8):
        assert (
            client.post("/api/auth/otp/send", json={"email": f"u{i}@example.com", "purpose": "signup"}).status_code
            == 200
        )
    assert client.post("/api/auth/otp/send", json={"email": "u99@example.com", "purpose": "signup"}).status_code == 429

    # Per-email limit on verify (10 total)
    for _ in range(10):
        assert (
            client.post("/api/auth/otp/verify", json={"email": "v@example.com", "code": "000000", "purpose": "login"}).status_code
            == 400
        )
    assert (
        client.post("/api/auth/otp/verify", json={"email": "v@example.com", "code": "000000", "purpose": "login"}).status_code
        == 429
    )


def test_413_response_includes_cors_headers():
    with TestClient(main_app) as client:
        res = client.post(
            "/api/login",
            headers={
                "Origin": "http://localhost:5173",
                "Content-Length": str(config.max_body_bytes + 1024),
                "Content-Type": "application/json",
            },
            content=b"{}",
        )
    assert res.status_code == 413
    assert res.headers.get("access-control-allow-origin") == "http://localhost:5173"


def test_tts_uses_independent_semaphore():
    assert not hasattr(tts, "_llm_gate")

    async def _check():
        tts_gate = tts._tts_gate()
        llm_gate = gemini_client._llm_gate()
        assert isinstance(tts_gate, asyncio.Semaphore)
        assert tts_gate is not llm_gate

    asyncio.run(_check())


def test_gemini_hedge_timer_not_reset_on_failover_and_skips_dead_extras(monkeypatch):
    gemini_client.reset_health()
    monkeypatch.setenv("GEMINI_API_KEY", "k1")
    monkeypatch.setenv("GEMINI_API_KEY_2", "k2")
    monkeypatch.setenv("GEMINI_API_KEY_3", "k3")
    monkeypatch.delenv("GEMINI_API_KEYS", raising=False)
    monkeypatch.setenv("PRIMARY_MODEL", "m1")
    monkeypatch.delenv("FAST_MODEL", raising=False)
    monkeypatch.setenv("GEMINI_FALLBACK_MODELS", "m2")
    monkeypatch.delenv("GEMINI_FALLBACK_MODEL", raising=False)

    calls: list[tuple[str, int, float]] = []
    started = time.monotonic()

    class _FakeResp:
        def __init__(self, status_code: int, text: str = ""):
            self.status_code = status_code
            self.is_success = 200 <= status_code < 300
            self._text = text
            self.headers = {}

        def json(self):
            if self.is_success:
                return {"candidates": [{"content": {"parts": [{"text": self._text}]}}]}
            return {"error": {"message": "fail"}}

    class _FakeClient:
        async def post(self, url: str, headers=None, **_kwargs):
            model = url.split("/")[-1].split(":")[0]
            key = headers["x-goog-api-key"]
            key_idx = ["k1", "k2", "k3"].index(key)
            calls.append((model, key_idx, time.monotonic() - started))
            if model == "m1" and key_idx == 0:
                # Simulate key 0 dead on first attempt, while key 1 is marked dead in health
                gemini_client._health.key_until[1] = time.time() + 600
                await asyncio.sleep(0.06)
                return _FakeResp(500)
            if model == "m1":
                await asyncio.sleep(0.5)
                return _FakeResp(200, "late m1")
            return _FakeResp(200, "winner m2")

    res = asyncio.run(
        gemini_client.generate_content_hedged(
            system="s",
            user="u",
            temperature=0.0,
            max_tokens=16,
            primary_model="m1",
            hedge_after=0.12,
            cap=1.0,
            client=_FakeClient(),
        )
    )
    assert res is not None
    assert res.model == "m2"
    # Key 1 was marked dead before failover, so m1 should skip key 1 and jump to key 2
    m1_keys = [k for m, k, _t in calls if m == "m1"]
    assert 1 not in m1_keys
    # m2 should launch around hedge_after (~0.12s), NOT 0.06s + 0.12s
    m2_times = [t for m, _k, t in calls if m == "m2"]
    assert m2_times and m2_times[0] < 0.17


def test_interview_invites_join_window_and_is_prod_like(monkeypatch):
    monkeypatch.setenv("INVITE_JOIN_WINDOW_MINUTES", "not-a-number")
    reloaded = importlib.reload(interview_invites)
    assert reloaded.INVITE_JOIN_WINDOW_MINUTES == 15
    monkeypatch.delenv("INVITE_JOIN_WINDOW_MINUTES", raising=False)
    importlib.reload(interview_invites)

    for k in interview_invites.PUBLIC_URL_ENV_KEYS:
        monkeypatch.delenv(k, raising=False)

    monkeypatch.setattr("app.node_config.is_prod_like", True)
    with pytest.raises(RuntimeError):
        interview_invites.public_app_origin(None)

    monkeypatch.setattr("app.node_config.is_prod_like", False)
    assert interview_invites.public_app_origin(None).startswith("http")
