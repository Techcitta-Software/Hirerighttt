"""Shared FastAPI routing helpers, response wrappers, and tenant guards."""

from __future__ import annotations

import asyncio
import hashlib
import json as _jsonlib
from collections.abc import Callable
from typing import Any

from fastapi import Depends, HTTPException, Request
from fastapi.responses import JSONResponse, Response
from fastapi.routing import APIRoute

from app.assessment.contracts import AssessmentError
from app.db.finders import find_user
from app.server import runtime
from app.server.json_safe import json_safe


def api_json(status: int, body: dict[str, Any], *, headers: dict[str, str] | None = None) -> JSONResponse:
    h = (
        {"Cache-Control": "no-store"}
        if headers is None
        else {**headers, "Cache-Control": headers.get("Cache-Control", "no-store")}
    )
    return JSONResponse(status_code=status, content=json_safe(body), headers=h)


def api_json_etag(
    request: Request,
    body: dict[str, Any],
    *,
    cache_control: str = "private, no-cache",
) -> Response:
    """200 with an ETag, or 304 when the browser already has this exact body."""
    payload = _jsonlib.dumps(
        json_safe(body),
        separators=(",", ":"),
        ensure_ascii=False,
        default=str,
    ).encode("utf-8")
    etag = 'W/"' + hashlib.sha1(payload).hexdigest()[:32] + '"'
    headers = {"Cache-Control": cache_control, "ETag": etag, "Vary": "Authorization"}
    inm = request.headers.get("if-none-match") or ""
    if etag in [t.strip() for t in inm.split(",")]:
        return Response(status_code=304, headers=headers)
    return Response(content=payload, media_type="application/json", headers=headers)


def safe_error_message(err: Exception, status: int, fallback: str = "Request failed.") -> str:
    """Only expose explicit 4xx domain messages to clients; mask unexpected 5xx error text."""
    if status < 500:
        msg = str(err).strip()
        if msg:
            return msg
    return fallback


class ApiJsonRoute(APIRoute):
    """Route class that preserves the API's `{"error": ...}` contract and `no-store` header."""

    def get_route_handler(self) -> Callable:
        original_route_handler = super().get_route_handler()

        async def custom_route_handler(request: Request) -> Response:
            try:
                return await original_route_handler(request)
            except HTTPException as exc:
                detail = exc.detail if isinstance(exc.detail, str) else "Request failed."
                return api_json(exc.status_code, {"error": detail})
            except AssessmentError as exc:
                return api_json(exc.status, {"error": safe_error_message(exc, exc.status)})
            except NotImplementedError:
                return api_json(501, {"error": "Not implemented."})

        return custom_route_handler


def int_param(raw: Any, default: int, *, lo: int, hi: int) -> int:
    """Query/body integer parsing: invalid input falls back to `default`, never a 500."""
    try:
        return max(lo, min(hi, int(str(raw).strip()))) if raw not in (None, "") else default
    except (TypeError, ValueError):
        return default


def org_id(tenant: dict[str, Any] | None) -> str | None:
    org = (tenant or {}).get("organization") or {}
    return str(org.get("id")) if org.get("id") else None


def resume_key_prefix(key: Any) -> str:
    """The first two segments of a storage key (e.g. 'users/<id>/'), safe to log without filename."""
    parts = [p for p in str(key or "").split("/") if p]
    return "/".join(parts[:2]) + "/" if parts else ""


def require_org_permission(tenant: dict[str, Any], permission: str) -> None:
    """Enforce an organization permission flag, defaulting to True when absent."""
    fn = getattr(runtime, "require_org_permission", None)
    if callable(fn):
        fn(tenant, permission)
        return
    org = (tenant or {}).get("organization") or {}
    perms = org.get("permissions")
    if isinstance(perms, dict) and perms.get(permission) is False:
        raise HTTPException(status_code=403, detail=f"Organization permission '{permission}' is disabled.")


def vendor_recruiter_scope(access: dict[str, Any]) -> dict[str, Any]:
    user = access["user"]
    return {"createdByUserId": user.get("id"), "createdByEmail": user.get("email")}


def is_open_vendor_job(job: dict[str, Any] | None) -> bool:
    status = str((job or {}).get("status") or "published").lower()
    return status in ("active", "published")


def ats_from_application(existing: dict[str, Any] | None) -> dict[str, Any]:
    """Build a consistent ATS summary payload from an existing employer application record."""
    if not isinstance(existing, dict):
        return {"atsScore": None, "jdMatchScore": None, "matchedSkills": [], "missingSkills": []}
    if isinstance(existing.get("ats"), dict):
        return existing["ats"]
    data = existing.get("data") if isinstance(existing.get("data"), dict) else {}
    ats_score = existing.get("atsScore")
    jd_score = existing.get("jdMatchScore")
    return {
        "atsScore": ats_score if ats_score is not None else data.get("atsScore"),
        "jdMatchScore": jd_score if jd_score is not None else data.get("jdMatchScore"),
        "matchedSkills": existing.get("matchedSkills") or data.get("matchedSkills") or [],
        "missingSkills": existing.get("missingSkills") or data.get("missingSkills") or [],
    }


async def require_auth(request: Request) -> str:
    return await runtime.require_auth_email(request)


async def require_vault_tenant(request: Request) -> str:
    email = await runtime.require_auth_email(request)
    db = runtime.load_db()
    user = await asyncio.to_thread(find_user, db, email=email)
    if not user or user.get("status") == "disabled":
        raise HTTPException(status_code=403, detail="Recruiter organization access required")
    tenant = await asyncio.to_thread(runtime.tenant_context_for_user, db, user)
    if (
        user.get("role") != "employer"
        or (tenant.get("organization") or {}).get("status") != "active"
        or (tenant.get("membership") or {}).get("role") not in ("owner", "admin", "recruiter")
    ):
        raise HTTPException(status_code=403, detail="Recruiter organization access required")
    return str(tenant["organization"]["id"])


AuthEmail = Depends(require_auth)
VaultTenantId = Depends(require_vault_tenant)
