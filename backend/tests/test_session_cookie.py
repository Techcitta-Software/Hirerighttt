"""Session cookie, security headers, and candidate application fields the browser must not set."""

from __future__ import annotations

import pytest
from fastapi import HTTPException

from app.auth_passwords import hash_password
from app.server.session_cookie import COOKIE_NAME, assert_cookie_origin
from app.services.vendor.candidate_applications import candidate_submitted_application


class _Headers:
    def __init__(self, origin: str) -> None:
        self._origin = origin

    def get(self, key: str, default: str = "") -> str:
        if key.lower() == "origin":
            return self._origin
        return default


class _Request:
    def __init__(self, origin: str, method: str = "POST") -> None:
        self.headers = _Headers(origin)
        self.method = method


def test_cookie_auth_rejects_a_foreign_origin() -> None:
    with pytest.raises(HTTPException) as caught:
        assert_cookie_origin(_Request("https://evil.example"))
    assert caught.value.status_code == 403


def test_cookie_auth_allows_the_local_app_origin() -> None:
    assert_cookie_origin(_Request("http://localhost:5173"))


def test_candidate_cannot_set_employer_status() -> None:
    record = candidate_submitted_application(
        {"id": "app-1", "title": "Engineer", "status": "Selected", "employerStatus": "shortlisted", "company": "Acme"},
        None,
        new_id="app-1",
        applied_at="2026-01-01T00:00:00Z",
    )
    assert record["status"] == "Applied"
    assert "employerStatus" not in record
    assert record["title"] == "Engineer"
    updated = candidate_submitted_application(
        {"status": "Selected", "employerStatus": "shortlisted", "title": "Staff Engineer"},
        {"id": "app-1", "status": "In Review", "employerStatus": "interviewed", "title": "Engineer"},
        new_id="app-1",
        applied_at="2026-01-01T00:00:00Z",
    )
    assert updated["status"] == "In Review"
    assert updated["employerStatus"] == "interviewed"
    assert updated["title"] == "Staff Engineer"


def test_api_responses_send_security_headers(client) -> None:
    res = client.get("/api/health/live")
    assert res.status_code == 200
    assert res.headers["x-content-type-options"] == "nosniff"
    assert res.headers["x-frame-options"] == "DENY"
    assert res.headers["referrer-policy"] == "strict-origin-when-cross-origin"
    assert "frame-ancestors 'none'" in res.headers["content-security-policy"]


def test_browser_login_sets_an_httponly_cookie_and_hides_the_token(client, monkeypatch) -> None:
    from app.routes import auth_node
    from app.server import runtime
    from app.services import login_guard

    user = {
        "id": "u-cookie",
        "name": "Cookie User",
        "email": "cookie.user@example.com",
        "passwordHash": hash_password("correct-horse"),
        "role": "jobseeker",
        "status": "active",
    }

    async def _register(_token: str, _email: str) -> None:
        return None

    monkeypatch.setattr(runtime, "load_db", lambda: {"users": [user]})
    monkeypatch.setattr(runtime, "rate_limit", lambda *a, **k: True)
    monkeypatch.setattr(runtime, "register_session", _register)
    monkeypatch.setattr(login_guard, "is_locked", lambda *_a, **_k: False)
    monkeypatch.setattr(login_guard, "clear", lambda *_a, **_k: None)
    monkeypatch.setattr(auth_node, "find_user", lambda _db, email=None, **_k: user if email == user["email"] else None)

    res = client.post(
        "/api/login",
        json={"email": user["email"], "password": "correct-horse"},
        headers={"Origin": "http://localhost:5173"},
    )
    assert res.status_code == 200, res.text
    assert "token" not in res.json()
    assert res.json()["user"]["email"] == user["email"]
    cookie = res.headers.get("set-cookie") or ""
    assert f"{COOKIE_NAME}=" in cookie
    assert "httponly" in cookie.lower()


def test_non_browser_login_still_returns_a_token(client, monkeypatch) -> None:
    from app.routes import auth_node
    from app.server import runtime
    from app.services import login_guard

    user = {
        "id": "u-token",
        "name": "Token User",
        "email": "token.user@example.com",
        "passwordHash": hash_password("correct-horse"),
        "role": "jobseeker",
        "status": "active",
    }

    async def _register(_token: str, _email: str) -> None:
        return None

    monkeypatch.setattr(runtime, "load_db", lambda: {"users": [user]})
    monkeypatch.setattr(runtime, "rate_limit", lambda *a, **k: True)
    monkeypatch.setattr(runtime, "register_session", _register)
    monkeypatch.setattr(login_guard, "is_locked", lambda *_a, **_k: False)
    monkeypatch.setattr(login_guard, "clear", lambda *_a, **_k: None)
    monkeypatch.setattr(auth_node, "find_user", lambda _db, email=None, **_k: user if email == user["email"] else None)

    res = client.post("/api/login", json={"email": user["email"], "password": "correct-horse"})
    assert res.status_code == 200, res.text
    assert len(res.json()["token"]) == 32
    assert COOKIE_NAME not in (res.headers.get("set-cookie") or "")
