"""Confidential candidate vault routes (recruiter organization scoped)."""

from __future__ import annotations

import asyncio
import secrets
from datetime import UTC, datetime

from fastapi import APIRouter, Body, Request
from fastapi.responses import Response

from app.db.finders import remove_vault_item, vault_for_org
from app.routes._common import ApiJsonRoute, VaultTenantId, api_json
from app.routes.schemas import ConfidentialCandidateBody, ConfidentialStatusBody
from app.server import runtime

router = APIRouter(route_class=ApiJsonRoute)


@router.get("/confidential/candidates")
async def list_confidential_candidates(request: Request, tenant_id: str = VaultTenantId) -> Response:
    db = runtime.load_db()
    q = str(request.query_params.get("q") or "").lower().strip()
    status = str(request.query_params.get("status") or "All")
    lst = await asyncio.to_thread(vault_for_org, db, tenant_id)
    if q:
        lst = [
            c
            for c in lst
            if q in str(c.get("name") or "").lower()
            or q in str(c.get("email") or "").lower()
            or q in str(c.get("resumeText") or "").lower()
        ]
    if status and status != "All":
        lst = [c for c in lst if c.get("status") == status]
    return api_json(200, {"total": len(lst), "candidates": lst})


@router.post("/confidential/candidates")
async def add_confidential_candidate(
    payload: ConfidentialCandidateBody = Body(default_factory=ConfidentialCandidateBody),
    tenant_id: str = VaultTenantId,
) -> Response:
    body = payload.model_dump()
    if not body.get("name") and not body.get("email"):
        return api_json(400, {"error": "Candidate name or email is required."})
    db = runtime.load_db()
    candidate = {
        "id": f"conf-{secrets.token_hex(6)}",
        "organizationId": tenant_id,
        "name": str(body.get("name") or "Anonymous Candidate"),
        "email": str(body.get("email") or f"candidate_{int(datetime.now().timestamp() * 1000)}@confidential.io"),
        "phone": str(body.get("phone") or ""),
        "currentRole": str(body.get("currentRole") or ""),
        "experienceYears": str(body.get("experienceYears") or ""),
        "location": str(body.get("location") or ""),
        "skills": body.get("skills") if isinstance(body.get("skills"), list) else [],
        "resumeName": str(body.get("resumeName") or "candidate_resume.pdf"),
        "resumeText": str(body.get("resumeText") or ""),
        "summary": str(body.get("summary") or str(body.get("resumeText") or "")[:160]),
        "interviewScore": body.get("interviewScore") if isinstance(body.get("interviewScore"), (int, float)) else None,
        "interviewResult": body.get("interviewResult"),
        "status": body.get("status") or "New",
        "source": str(body.get("source") or "Confidential Ingestion API"),
        "createdAt": datetime.now(UTC).isoformat().replace("+00:00", "Z"),
    }

    def _insert() -> None:
        db.setdefault("confidentialVault", [])
        db["confidentialVault"].insert(0, candidate)

    await asyncio.to_thread(_insert)
    await runtime.save_db(db)
    return api_json(201, {"success": True, "candidate": candidate})


@router.get("/confidential/candidates/{candidate_id}")
async def get_confidential_candidate(candidate_id: str, tenant_id: str = VaultTenantId) -> Response:
    db = runtime.load_db()
    cid = candidate_id.strip("/")
    lst = await asyncio.to_thread(vault_for_org, db, tenant_id)
    item = next((c for c in lst if c.get("id") == cid), None)
    if not item:
        return api_json(404, {"error": "Confidential candidate not found."})
    return api_json(200, {"candidate": item})


@router.put("/confidential/candidates/{candidate_id}/status")
async def update_confidential_candidate_status(
    candidate_id: str,
    payload: ConfidentialStatusBody = Body(default_factory=ConfidentialStatusBody),
    tenant_id: str = VaultTenantId,
) -> Response:
    db = runtime.load_db()
    body = payload.model_dump()

    def _update() -> dict | None:
        vault = vault_for_org(db, tenant_id)
        idx = next((i for i, c in enumerate(vault) if c.get("id") == candidate_id and c.get("organizationId") == tenant_id), -1)
        if idx < 0:
            return None
        if body.get("status"):
            vault[idx]["status"] = str(body["status"])
        return vault[idx]

    updated = await asyncio.to_thread(_update)
    if not updated:
        return api_json(404, {"error": "Confidential candidate not found."})
    await runtime.save_db(db)
    return api_json(200, {"success": True, "candidate": updated})


@router.delete("/confidential/candidates/{candidate_id}")
async def delete_confidential_candidate(candidate_id: str, tenant_id: str = VaultTenantId) -> Response:
    db = runtime.load_db()
    cid = candidate_id.strip("/")

    def _delete() -> None:
        for c in [c for c in vault_for_org(db, tenant_id) if c.get("id") == cid]:
            remove_vault_item(db, c)

    await asyncio.to_thread(_delete)
    await runtime.save_db(db)
    return api_json(200, {"success": True, "deletedId": cid})


@router.get("/confidential/export")
async def export_confidential_candidates(tenant_id: str = VaultTenantId) -> Response:
    db = runtime.load_db()
    lst = await asyncio.to_thread(vault_for_org, db, tenant_id)
    return api_json(
        200,
        {"exportedAt": datetime.now(UTC).isoformat().replace("+00:00", "Z"), "total": len(lst), "candidates": lst},
    )


@router.get("/confidential/stats")
async def confidential_stats(tenant_id: str = VaultTenantId) -> Response:
    db = runtime.load_db()
    lst = await asyncio.to_thread(vault_for_org, db, tenant_id)
    scored = [c for c in lst if isinstance(c.get("interviewScore"), (int, float))]
    avg = round(sum(c["interviewScore"] for c in scored) / len(scored)) if scored else 0
    return api_json(
        200,
        {
            "totalCandidates": len(lst),
            "resumesParsed": sum(1 for c in lst if c.get("resumeText")),
            "interviewsCompleted": len(scored),
            "averageTalentScore": avg,
        },
    )
