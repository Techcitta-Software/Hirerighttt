"""Browser session cookie.

The token stays in an HttpOnly cookie so page script cannot read it. Non-browser
clients (tests, scripts) still receive the token in the JSON body and send Authorization.
"""

from __future__ import annotations

import re
from urllib.parse import urlsplit

from fastapi import HTTPException, Request
from fastapi.responses import JSONResponse

from app.node_config import config, is_prod_like

COOKIE_NAME = "hireright_session"
MAX_AGE_SECONDS = 7 * 24 * 60 * 60


def _flags(request: Request) -> dict:
    # HTTPS (the live site) must use SameSite=None so the cookie is sent when the page and API
    # are on different hosts. Local http stays Lax, which the Vite proxy (same host) sends.
    if request.url.scheme == "https":
        return {"secure": True, "samesite": "none"}
    return {"secure": False, "samesite": "lax"}


def set_session_cookie(response: JSONResponse, request: Request, token: str) -> None:
    flags = _flags(request)
    response.set_cookie(
        COOKIE_NAME,
        token,
        max_age=MAX_AGE_SECONDS,
        httponly=True,
        path="/",
        secure=flags["secure"],
        samesite=flags["samesite"],
    )


def clear_session_cookie(response: JSONResponse, request: Request) -> None:
    flags = _flags(request)
    response.delete_cookie(
        COOKIE_NAME,
        path="/",
        secure=flags["secure"],
        samesite=flags["samesite"],
    )


def browser_sent_origin(request: Request) -> bool:
    return bool((request.headers.get("origin") or "").strip())


def read_session_token(request: Request) -> tuple[str, str]:
    """(token, source). source is 'header', 'cookie', or ''."""
    header = request.headers.get("authorization") or ""
    token = re.sub(r"^Bearer\s+", "", header, flags=re.I).strip()
    if token:
        return token, "header"
    cookie = (request.cookies.get(COOKIE_NAME) or "").strip()
    if cookie:
        return cookie, "cookie"
    return "", ""


def _allowed_origins() -> set[str]:
    allowed = {o.strip().rstrip("/").lower() for o in config.cors_origins if o and o != "*"}
    if not is_prod_like:
        allowed.update(
            {
                "http://localhost:5173",
                "http://127.0.0.1:5173",
                "http://localhost:4173",
                "http://127.0.0.1:4173",
            }
        )
    return allowed


def assert_cookie_origin(request: Request) -> None:
    """A cookie-authenticated change must come from our own site.

    Browsers send Origin (or Referer) on these requests. A missing Origin and Referer is a non-browser client.
    """
    if request.method in ("GET", "HEAD", "OPTIONS"):
        return
    origin = (request.headers.get("origin") or "").strip().rstrip("/").lower()
    if not origin:
        referer = (request.headers.get("referer") or "").strip()
        if not referer:
            if is_prod_like:
                raise HTTPException(status_code=403, detail="This action was blocked.")
            return
        parsed = urlsplit(referer)
        if not parsed.scheme or not parsed.netloc:
            raise HTTPException(status_code=403, detail="This action was blocked.")
        origin = f"{parsed.scheme.lower()}://{parsed.netloc.lower()}"
    if origin not in _allowed_origins():
        raise HTTPException(status_code=403, detail="This action was blocked.")


def session_json(request: Request, payload: dict, token: str, *, status_code: int = 200) -> JSONResponse:
    """Browser callers get the cookie only. Other callers get the token in JSON and no cookie."""
    body = dict(payload)
    response = JSONResponse(body, status_code=status_code)
    if browser_sent_origin(request):
        body.pop("token", None)
        response = JSONResponse(body, status_code=status_code)
        set_session_cookie(response, request, token)
    return response


def response_already_sets_cookie(response) -> bool:
    try:
        existing = response.headers.getlist("set-cookie")
    except Exception:
        existing = [response.headers.get("set-cookie") or ""]
    return any(COOKIE_NAME in (item or "") for item in existing)
