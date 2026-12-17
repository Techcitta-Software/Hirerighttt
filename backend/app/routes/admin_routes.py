"""Public contact/org-request routes and platform Admin management routes."""

from __future__ import annotations

import asyncio
import logging
import os
import secrets
from datetime import UTC, datetime
from html import escape
from typing import Any

from fastapi import APIRouter, Body, Request
from fastapi.responses import Response

from app.admin_account import configured_admin_email, is_admin_email
from app.auth_passwords import hash_password
from app.auth_phone import is_valid_phone_input, normalize_phone
from app.db.finders import find_user, find_user_by_phone
from app.db.saas_helpers import provision_employer_tenant
from app.routes._common import ApiJsonRoute, AuthEmail, api_json
from app.routes.schemas import (
    AdminNotificationsReadBody,
    ContactDeleteBody,
    ContactRequestBody,
    ContactStatusBody,
    OrganizationRequestBody,
    OrgIdBody,
    OrgPermissionsBody,
    OrgProvisionBody,
    RequestIdBody,
)
from app.server import background, runtime
from app.services.interview_invites import trusted_request_origin
from app.services.mail_service import send_mail, smtp_configured

logger = logging.getLogger("hireright.admin")
router = APIRouter(route_class=ApiJsonRoute)

_DEFAULT_PERMS = {
    "canCreateJobs": True,
    "canInviteCandidates": True,
    "canRunAiInterviews": True,
    "canViewReports": True,
    "canManageTeam": True,
}


def _org_payload(org: dict[str, Any], members: list[dict[str, Any]]) -> dict[str, Any]:
    raw_perms = org.get("permissions")
    if not isinstance(raw_perms, dict):
        raw_perms = (org.get("settings") or {}).get("permissions") if isinstance(org.get("settings"), dict) else {}
    if not isinstance(raw_perms, dict):
        raw_perms = {}
    perms = {k: bool(raw_perms.get(k, v)) for k, v in _DEFAULT_PERMS.items()}
    oid = str(org.get("id") or "")
    member_count = sum(1 for m in members if isinstance(m, dict) and str(m.get("organizationId") or "") == oid)
    return {
        "id": oid,
        "name": org.get("name") or "",
        "slug": org.get("slug") or "",
        "billingEmail": org.get("billingEmail") or "",
        "status": org.get("status") or "active",
        "memberCount": member_count,
        "permissions": perms,
        "createdAt": org.get("createdAt") or "",
        "updatedAt": org.get("updatedAt") or "",
    }


@router.post("/contact")
async def submit_contact(
    request: Request,
    payload: ContactRequestBody = Body(default_factory=ContactRequestBody),
) -> Response:
    if not runtime.rate_limit(f"contact:{runtime.client_ip(request)}", 10, 3_600_000):
        return api_json(429, {"error": "Too many requests. Please try again later."})
    body = payload.model_dump()
    name = str(body.get("name") or "").strip()[:120]
    from_email = str(body.get("email") or "").strip().lower()[:200]
    message = str(body.get("message") or "").strip()[:4000]
    raw_type = str(body.get("type") or "").strip().lower()
    kind = raw_type if raw_type in ("demo", "support", "complaint") else "support"
    if not name or "@" not in from_email or "." not in from_email.split("@")[-1] or len(message) < 5:
        return api_json(400, {"error": "Name, a valid email and a message are required."})
    db = runtime.load_db()
    entry = {
        "id": secrets.token_hex(8),
        "type": kind,
        "status": "new",
        "name": name,
        "email": from_email,
        "message": message,
        "createdAt": datetime.now(UTC).isoformat().replace("+00:00", "Z"),
    }
    await asyncio.to_thread(lambda: db.setdefault("contactRequests", []).insert(0, entry))
    await runtime.save_db(db)

    inbox = (os.environ.get("CONTACT_INBOX_EMAIL") or os.environ.get("SMTP_EMAIL") or configured_admin_email()).strip()
    if inbox and smtp_configured():
        async def _notify() -> None:
            try:
                await send_mail(
                    to=inbox,
                    subject=f"[HireRighttt] {kind.title()} from {name}",
                    html=f"<p><b>{escape(name)}</b> &lt;{escape(from_email)}&gt; ({escape(kind)})</p><p>{escape(message)}</p>",
                    text=f"{name} <{from_email}> ({kind})\n\n{message}",
                )
            except Exception:
                logger.warning("Contact notification email failed", exc_info=True)

        background.spawn(_notify(), "contact-email")
    return api_json(200, {"ok": True, "id": entry["id"]})


@router.post("/organizations/request")
async def request_organization_access(
    request: Request,
    payload: OrganizationRequestBody = Body(default_factory=OrganizationRequestBody),
) -> Response:
    if not runtime.rate_limit(f"orgreq:{runtime.client_ip(request)}", 10, 3_600_000):
        return api_json(429, {"error": "Too many requests. Please try again later."})
    body = payload.model_dump()
    name = str(body.get("name") or "").strip()[:120]
    company_name = str(body.get("companyName") or "").strip()[:160]
    work_email = str(body.get("email") or "").strip().lower()[:200]
    phone = str(body.get("phone") or "").strip()[:40]
    team_size = str(body.get("teamSize") or "").strip()[:60]
    notes = str(body.get("notes") or "").strip()[:2000]
    if not name or not company_name or "@" not in work_email or "." not in work_email.split("@")[-1]:
        return api_json(400, {"error": "Contact name, organization name, and a valid work email are required."})
    db = runtime.load_db()
    req_entry = {
        "id": secrets.token_hex(8),
        "name": name,
        "companyName": company_name,
        "email": work_email,
        "phone": phone,
        "teamSize": team_size,
        "notes": notes,
        "status": "pending",
        "createdAt": datetime.now(UTC).isoformat().replace("+00:00", "Z"),
    }
    await asyncio.to_thread(lambda: db.setdefault("organizationRequests", []).insert(0, req_entry))
    await runtime.save_db(db)

    inbox = (os.environ.get("CONTACT_INBOX_EMAIL") or os.environ.get("SMTP_EMAIL") or configured_admin_email()).strip()
    if inbox and smtp_configured():
        async def _notify_org_req() -> None:
            try:
                await send_mail(
                    to=inbox,
                    subject=f"[HireRighttt] New Organization Request: {company_name}",
                    html=(
                        f"<p><b>Organization:</b> {escape(company_name)}</p>"
                        f"<p><b>Contact:</b> {escape(name)} &lt;{escape(work_email)}&gt; ({escape(phone)})</p>"
                        f"<p><b>Team size:</b> {escape(team_size or 'N/A')}</p>"
                        f"<p>{escape(notes)}</p>"
                    ),
                    text=f"Organization: {company_name}\nContact: {name} <{work_email}> ({phone})\nTeam: {team_size}\n\n{notes}",
                )
            except Exception:
                logger.warning("Organization request admin notification failed", exc_info=True)

        background.spawn(_notify_org_req(), "org-request-email")
    return api_json(200, {"ok": True, "request": req_entry})


@router.get("/admin/overview")
async def admin_overview(actor_email: str = AuthEmail) -> Response:
    if not is_admin_email(actor_email):
        return api_json(403, {"error": "Admin access required."})
    db = runtime.load_db()

    def _build_overview() -> dict[str, Any]:
        org_requests = list(db.get("organizationRequests") or [])
        contact_requests = list(db.get("contactRequests") or [])
        orgs = list(db.get("organizations") or [])
        members = list(db.get("organizationMembers") or [])
        return {
            "organizationRequests": org_requests,
            "contactRequests": contact_requests,
            "organizations": [_org_payload(o, members) for o in orgs if isinstance(o, dict)],
            "organizationsCount": len(orgs),
            "pendingRequestsCount": sum(1 for r in org_requests if (r or {}).get("status") == "pending"),
            "openContactsCount": sum(1 for c in contact_requests if (c or {}).get("status", "new") != "resolved"),
        }

    return api_json(200, await asyncio.to_thread(_build_overview))


@router.post("/admin/organizations/provision")
async def admin_provision_organization(
    request: Request,
    payload: OrgProvisionBody = Body(default_factory=OrgProvisionBody),
    actor_email: str = AuthEmail,
) -> Response:
    if not is_admin_email(actor_email):
        return api_json(403, {"error": "Admin access required."})
    body = payload.model_dump()
    req_id = str(body.get("requestId") or "").strip()
    db = runtime.load_db()

    def _find_req() -> dict | None:
        org_requests = db.setdefault("organizationRequests", [])
        return next((r for r in org_requests if isinstance(r, dict) and r.get("id") == req_id), None) if req_id else None

    req_obj = await asyncio.to_thread(_find_req)
    target_email = str((req_obj or {}).get("email") or body.get("email") or "").strip().lower()
    target_name = str((req_obj or {}).get("name") or body.get("name") or "").strip()
    company_name = str((req_obj or {}).get("companyName") or body.get("companyName") or "").strip()
    phone = str((req_obj or {}).get("phone") or body.get("phone") or "").strip()
    if not target_email or not company_name or "@" not in target_email:
        return api_json(400, {"error": "Valid organization email and company name are required."})
    if is_admin_email(target_email):
        return api_json(409, {"error": "Cannot provision an organization under a platform admin email."})

    if phone:
        if is_valid_phone_input(phone):
            phone = normalize_phone(phone)
        existing_phone_user = await asyncio.to_thread(find_user_by_phone, db, phone)
        if existing_phone_user and str(existing_phone_user.get("email") or "").lower() != target_email:
            return api_json(409, {"error": "An account with this mobile number already exists."})

    existing_user = await asyncio.to_thread(find_user, db, email=target_email)
    if existing_user and existing_user.get("role") != "employer":
        return api_json(409, {"error": "An account with this email already exists as a candidate."})

    temp_password = str(body.get("tempPassword") or "").strip() or f"Hr@{secrets.token_urlsafe(8)}9"
    now_iso = datetime.now(UTC).isoformat().replace("+00:00", "Z")
    pw_hash = await asyncio.to_thread(hash_password, temp_password)

    def _provision() -> dict | None:
        user = find_user(db, email=target_email)
        if not user:
            user = {
                "id": f"org-user-{secrets.token_hex(6)}",
                "name": target_name or company_name,
                "email": target_email,
                "phone": phone or None,
                "passwordHash": pw_hash,
                "role": "employer",
                "companyName": company_name,
                "status": "active",
                "mustChangePassword": True,
                "createdAt": now_iso,
            }
            db.setdefault("users", []).append(user)
        else:
            user["role"] = "employer"
            user["status"] = "active"
            user["companyName"] = company_name
            if target_name:
                user["name"] = target_name
            if phone:
                user["phone"] = phone
            user["passwordHash"] = pw_hash
            user["mustChangePassword"] = True
        org_obj = provision_employer_tenant(db, user)
        if isinstance(org_obj, dict):
            req_perms = body.get("permissions") if isinstance(body.get("permissions"), dict) else {}
            existing_perms = org_obj.get("permissions") if isinstance(org_obj.get("permissions"), dict) else {}
            merged_perms = {
                k: bool(req_perms.get(k, existing_perms.get(k, v)))
                for k, v in _DEFAULT_PERMS.items()
            }
            org_obj["permissions"] = merged_perms
            settings = org_obj.get("settings") if isinstance(org_obj.get("settings"), dict) else {}
            settings["permissions"] = merged_perms
            org_obj["settings"] = settings
            org_obj["status"] = "active"
            org_obj["updatedAt"] = now_iso
        if req_obj is not None:
            req_obj["status"] = "provisioned"
            req_obj["provisionedAt"] = now_iso
            req_obj["provisionedBy"] = actor_email
        return req_obj

    await asyncio.to_thread(_provision)
    await runtime.save_db(db)
    if existing_user:
        runtime.forget_sessions(email=target_email)

    origin = (os.environ.get("PUBLIC_APP_URL") or "").strip().rstrip("/") or trusted_request_origin(request) or "http://localhost:5173"
    login_url = f"{origin}/login?role=employer"
    email_sent = False
    email_error: str | None = None
    if not smtp_configured():
        email_error = "SMTP/mail provider is not configured (set SMTP_EMAIL & SMTP_APP_PASSWORD or RESEND_API_KEY)."
    else:
        try:
            await send_mail(
                to=target_email,
                subject=f"Your HireRighttt Organization Credentials — {company_name}",
                html=(
                    f"<p>Hello {escape(target_name or company_name)},</p>"
                    f"<p>Your organization workspace for <strong>{escape(company_name)}</strong> has been approved.</p>"
                    f"<p><strong>Login URL:</strong> <a href=\"{escape(login_url)}\">{escape(login_url)}</a><br>"
                    f"<strong>Email:</strong> {escape(target_email)}<br>"
                    f"<strong>Temporary Password:</strong> <code>{escape(temp_password)}</code></p>"
                    f"<p>For security, you will be prompted to set a new password on your first sign-in.</p>"
                ),
                text=(
                    f"Hello {target_name or company_name},\n\n"
                    f"Your organization workspace for {company_name} has been approved.\n"
                    f"Login URL: {login_url}\n"
                    f"Email: {target_email}\n"
                    f"Temporary Password: {temp_password}\n\n"
                    "You will be prompted to change this temporary password when you first sign in.\n"
                ),
            )
            email_sent = True
        except Exception as exc:
            email_error = str(exc) or exc.__class__.__name__
            logger.warning("Failed to email credentials to %s", target_email, exc_info=True)
    return api_json(
        200,
        {
            "ok": True,
            "email": target_email,
            "companyName": company_name,
            "tempPassword": temp_password,
            "emailSent": email_sent,
            "emailError": email_error,
            "request": req_obj,
        },
    )


@router.post("/admin/organizations/permissions")
async def admin_update_org_permissions(
    payload: OrgPermissionsBody = Body(default_factory=OrgPermissionsBody),
    actor_email: str = AuthEmail,
) -> Response:
    if not is_admin_email(actor_email):
        return api_json(403, {"error": "Admin access required."})
    body = payload.model_dump()
    oid = str(body.get("organizationId") or "").strip()
    if not oid:
        return api_json(400, {"error": "organizationId is required."})
    db = runtime.load_db()
    now_iso = datetime.now(UTC).isoformat().replace("+00:00", "Z")

    def _update() -> dict | None:
        org_obj = next(
            (o for o in (db.get("organizations") or []) if isinstance(o, dict) and str(o.get("id") or "") == oid),
            None,
        )
        if not org_obj:
            return None
        next_status = str(body.get("status") or "").strip().lower()
        if next_status in {"active", "suspended"}:
            org_obj["status"] = next_status
        existing_perms = org_obj.get("permissions") if isinstance(org_obj.get("permissions"), dict) else {}
        if not existing_perms and isinstance(org_obj.get("settings"), dict):
            existing_perms = org_obj["settings"].get("permissions") or {}
        if not isinstance(existing_perms, dict):
            existing_perms = {}
        incoming_perms = body.get("permissions") if isinstance(body.get("permissions"), dict) else {}
        updated_perms = {
            k: bool(incoming_perms.get(k, existing_perms.get(k, v)))
            for k, v in _DEFAULT_PERMS.items()
        }
        org_obj["permissions"] = updated_perms
        settings = org_obj.get("settings") if isinstance(org_obj.get("settings"), dict) else {}
        settings["permissions"] = updated_perms
        org_obj["settings"] = settings
        org_obj["updatedAt"] = now_iso
        members = list(db.get("organizationMembers") or [])
        return _org_payload(org_obj, members)

    org_payload = await asyncio.to_thread(_update)
    if not org_payload:
        return api_json(404, {"error": "Organization not found."})
    await runtime.save_db(db)
    return api_json(200, {"ok": True, "organization": org_payload})


@router.post("/admin/organizations/delete")
async def admin_delete_organization(
    payload: OrgIdBody = Body(default_factory=OrgIdBody),
    actor_email: str = AuthEmail,
) -> Response:
    if not is_admin_email(actor_email):
        return api_json(403, {"error": "Admin access required."})
    oid = str(payload.organizationId or "").strip()
    if not oid:
        return api_json(400, {"error": "organizationId is required."})
    db = runtime.load_db()

    def _delete() -> bool:
        orgs = db.get("organizations") or []
        org_obj = next(
            (o for o in orgs if isinstance(o, dict) and str(o.get("id") or "") == oid),
            None,
        )
        if not org_obj:
            return False

        def _remove_matching(coll, pred) -> int:
            if not isinstance(coll, list) and not hasattr(coll, "remove_obj"):
                return 0
            targets = [item for item in list(coll) if isinstance(item, dict) and pred(item)]
            for target in targets:
                if hasattr(coll, "remove_obj"):
                    coll.remove_obj(target)
                else:
                    coll.remove(target)
            return len(targets)

        members = db.get("organizationMembers")
        affected_user_ids = {
            str(m.get("userId") or "")
            for m in (members or [])
            if isinstance(m, dict) and str(m.get("organizationId") or "") == oid and m.get("userId")
        }
        _remove_matching(members, lambda m: str(m.get("organizationId") or "") == oid)
        _remove_matching(db.get("organizationSubscriptions"), lambda s: str(s.get("organizationId") or "") == oid)
        remaining_org_users = {
            str(m.get("userId") or "")
            for m in (db.get("organizationMembers") or [])
            if isinstance(m, dict) and m.get("userId")
        }
        for u in db.get("users") or []:
            if not isinstance(u, dict):
                continue
            uid = str(u.get("id") or "")
            if str(u.get("primaryOrganizationId") or "") == oid:
                u["primaryOrganizationId"] = None
            if uid in affected_user_ids and uid not in remaining_org_users and not is_admin_email(u.get("email")):
                u["status"] = "suspended"
        _remove_matching(orgs, lambda o: str(o.get("id") or "") == oid)
        return True

    if not await asyncio.to_thread(_delete):
        return api_json(404, {"error": "Organization not found."})
    await runtime.save_db(db)
    return api_json(200, {"ok": True, "deletedId": oid})


@router.post("/admin/organizations/request/delete")
async def admin_delete_org_request(
    payload: RequestIdBody = Body(default_factory=RequestIdBody),
    actor_email: str = AuthEmail,
) -> Response:
    if not is_admin_email(actor_email):
        return api_json(403, {"error": "Admin access required."})
    req_id = str(payload.requestId or "").strip()
    if not req_id:
        return api_json(400, {"error": "requestId is required."})
    db = runtime.load_db()

    def _delete() -> bool:
        reqs = db.get("organizationRequests")
        target = next((r for r in (reqs or []) if isinstance(r, dict) and str(r.get("id") or "") == req_id), None)
        if not target:
            return False
        if hasattr(reqs, "remove_obj"):
            reqs.remove_obj(target)
        elif isinstance(reqs, list):
            reqs.remove(target)
        return True

    if not await asyncio.to_thread(_delete):
        return api_json(404, {"error": "Organization request not found."})
    await runtime.save_db(db)
    return api_json(200, {"ok": True, "deletedId": req_id})


@router.post("/admin/organizations/reject")
async def admin_reject_org_request(
    payload: RequestIdBody = Body(default_factory=RequestIdBody),
    actor_email: str = AuthEmail,
) -> Response:
    if not is_admin_email(actor_email):
        return api_json(403, {"error": "Admin access required."})
    req_id = str(payload.requestId or "").strip()
    db = runtime.load_db()

    def _reject() -> dict | None:
        req_obj = next(
            (r for r in (db.get("organizationRequests") or []) if isinstance(r, dict) and r.get("id") == req_id),
            None,
        )
        if not req_obj:
            return None
        req_obj["status"] = "rejected"
        req_obj["updatedAt"] = datetime.now(UTC).isoformat().replace("+00:00", "Z")
        return req_obj

    req_obj = await asyncio.to_thread(_reject)
    if not req_obj:
        return api_json(404, {"error": "Organization request not found."})
    await runtime.save_db(db)
    return api_json(200, {"ok": True, "request": req_obj})


@router.post("/admin/contacts/status")
async def admin_update_contact_status(
    payload: ContactStatusBody = Body(default_factory=ContactStatusBody),
    actor_email: str = AuthEmail,
) -> Response:
    if not is_admin_email(actor_email):
        return api_json(403, {"error": "Admin access required."})
    body = payload.model_dump()
    contact_id = str(body.get("id") or "").strip()
    status_val = str(body.get("status") or "").strip().lower()
    if status_val not in ("new", "in_review", "resolved"):
        return api_json(400, {"error": "Invalid status."})
    db = runtime.load_db()

    def _update() -> dict | None:
        item = next((c for c in (db.get("contactRequests") or []) if isinstance(c, dict) and c.get("id") == contact_id), None)
        if not item:
            return None
        item["status"] = status_val
        if "adminRead" in body and body.get("adminRead") is not None:
            item["adminRead"] = bool(body.get("adminRead"))
        elif status_val in ("in_review", "resolved"):
            item["adminRead"] = True
        item["updatedAt"] = datetime.now(UTC).isoformat().replace("+00:00", "Z")
        return item

    item = await asyncio.to_thread(_update)
    if not item:
        return api_json(404, {"error": "Contact entry not found."})
    await runtime.save_db(db)
    return api_json(200, {"ok": True, "contact": item})


@router.post("/admin/contacts/delete")
async def admin_delete_contact(
    payload: ContactDeleteBody = Body(default_factory=ContactDeleteBody),
    actor_email: str = AuthEmail,
) -> Response:
    if not is_admin_email(actor_email):
        return api_json(403, {"error": "Admin access required."})
    contact_id = str(payload.id or "").strip()
    if not contact_id:
        return api_json(400, {"error": "id is required."})
    db = runtime.load_db()

    def _delete() -> bool:
        contacts = db.get("contactRequests")
        item = next((c for c in (contacts or []) if isinstance(c, dict) and str(c.get("id") or "") == contact_id), None)
        if not item:
            return False
        if hasattr(contacts, "remove_obj"):
            contacts.remove_obj(item)
        elif isinstance(contacts, list):
            contacts.remove(item)
        return True

    if not await asyncio.to_thread(_delete):
        return api_json(404, {"error": "Contact entry not found."})
    await runtime.save_db(db)
    return api_json(200, {"ok": True, "deletedId": contact_id})


@router.post("/admin/notifications/read")
async def admin_mark_notifications_read(
    payload: AdminNotificationsReadBody = Body(default_factory=AdminNotificationsReadBody),
    actor_email: str = AuthEmail,
) -> Response:
    if not is_admin_email(actor_email):
        return api_json(403, {"error": "Admin access required."})
    mark_all = bool(payload.all)
    raw_ids = payload.ids if isinstance(payload.ids, list) else []
    id_set = {str(x) for x in raw_ids if x}
    now_iso = datetime.now(UTC).isoformat().replace("+00:00", "Z")
    db = runtime.load_db()

    def _mark() -> int:
        updated = 0
        for r in db.get("organizationRequests") or []:
            if not isinstance(r, dict):
                continue
            rid = str(r.get("id") or "")
            if mark_all or f"org:{rid}" in id_set or rid in id_set:
                if not r.get("adminRead"):
                    r["adminRead"] = True
                    r["updatedAt"] = now_iso
                    updated += 1
        for c in db.get("contactRequests") or []:
            if not isinstance(c, dict):
                continue
            cid = str(c.get("id") or "")
            if mark_all or f"contact:{cid}" in id_set or cid in id_set:
                if not c.get("adminRead"):
                    c["adminRead"] = True
                    c["updatedAt"] = now_iso
                    updated += 1
        return updated

    updated = await asyncio.to_thread(_mark)
    if updated:
        await runtime.save_db(db)
    return api_json(200, {"ok": True, "updated": updated})
