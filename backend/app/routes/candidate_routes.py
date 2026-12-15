"""Candidate applications, resume parsing/upload/replace/download, and talent search routes."""

from __future__ import annotations

import asyncio
import functools
import importlib.util
import json
import logging
import os
import secrets
import subprocess
import sys
import tempfile
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Body, Request
from fastapi.responses import JSONResponse, RedirectResponse, Response

from app.db import store as db_store
from app.db.atomic import mutate_profile
from app.db.finders import find_user
from app.db.persistence import persistence_ready
from app.db.talent_index import get_candidate_talent_by_id, search_candidate_talent
from app.node_config import config, is_prod_like
from app.routes._common import (
    ApiJsonRoute,
    AuthEmail,
    api_json,
    int_param,
    org_id,
    require_org_permission,
    safe_error_message,
)
from app.routes.schemas import ApplicationCreateBody, FlexibleBody, ResumeUploadBody
from app.server import runtime
from app.services import interview_api as ia
from app.services.resume_replace import public_replace_resume_error, replace_candidate_resume
from app.services.storage.resume_storage import (
    object_storage_configured,
    parse_resume_upload_body,
    public_object_storage_error,
    resolve_resume_download_for_user,
    upload_resume_to_object_storage,
)
from app.services.vendor.candidate_applications import (
    application_timeline,
    candidate_submitted_application,
    withdraw_linked_employer_application,
)
from app.services.vendor.candidate_documents import redact_talent_hits

logger = logging.getLogger("hireright.candidate")
router = APIRouter(route_class=ApiJsonRoute)

PADDLE_SCRIPT = Path(__file__).resolve().parents[2] / "paddle_resume_parser.py"
MAX_PARSE_BASE64_CHARS = 2_800_000
PADDLE_TIMEOUT_S = 60


@functools.lru_cache(maxsize=1)
def paddle_ocr_available() -> bool:
    """Off unless PADDLE_OCR_ENABLED=1. Avoids spawning missing-module subprocesses."""
    enabled = os.environ.get("PADDLE_OCR_ENABLED", "").strip().lower()
    if enabled not in ("1", "true", "yes", "on"):
        return False
    if not PADDLE_SCRIPT.is_file():
        return False
    try:
        return importlib.util.find_spec("paddleocr") is not None
    except (ImportError, ValueError):
        return False


def _run_paddle_sync(buffer: bytes, filename: str) -> dict | None:
    suffix = Path(filename).suffix or ".pdf"
    with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
        tmp.write(buffer)
        path = tmp.name
    cmd = [sys.executable, str(PADDLE_SCRIPT), path]
    try:
        out = subprocess.run(cmd, capture_output=True, text=True, timeout=PADDLE_TIMEOUT_S)
        if out.returncode != 0:
            return None
        parsed = json.loads(out.stdout.strip())
        return parsed if parsed and not parsed.get("error") else None
    except Exception:
        logger.warning("PaddleOCR parse failed", exc_info=True)
        return None
    finally:
        Path(path).unlink(missing_ok=True)


async def _run_paddle(buffer: bytes, filename: str) -> dict | None:
    if not paddle_ocr_available():
        return None
    return await asyncio.to_thread(_run_paddle_sync, buffer, filename)


class _ResumeUploadError(Exception):
    def __init__(self, status: int, error: str) -> None:
        self.status = status
        self.error = error


def _decode_file_data(file_data: object) -> bytes:
    if not isinstance(file_data, str) or len(file_data) > MAX_PARSE_BASE64_CHARS:
        raise _ResumeUploadError(413, "Resume files must be 2 MB or smaller.")
    import base64

    raw = file_data.split(",", 1)[1] if "," in file_data else file_data
    try:
        return base64.b64decode(raw)
    except ValueError:
        raise _ResumeUploadError(400, "The resume file could not be read.") from None


def _is_pdf_payload(buf: bytes, file_name: str) -> bool:
    if buf[:5] == b"%PDF-":
        return True
    return file_name.lower().endswith(".pdf") and b"%PDF-" in buf[:1024]


async def _read_resume_parse_parts(request: Request) -> tuple[str, str, bytes | None]:
    content_type = (request.headers.get("content-type") or "").lower()
    if "multipart/form-data" in content_type:
        form = await request.form()
        text = str(form.get("text") or form.get("resumeText") or "").strip()[:100000]
        file_name = str(form.get("fileName") or form.get("filename") or "resume.pdf")[:200]
        upload = form.get("file") or form.get("resume")
        if upload is not None and hasattr(upload, "read"):
            data = await upload.read()
            if len(data) > 2_000_000:
                raise _ResumeUploadError(413, "Resume files must be 2 MB or smaller.")
            named = str(getattr(upload, "filename", "") or "")[:200]
            if named:
                file_name = named
            return text, file_name, data
        file_data = form.get("fileData") or form.get("fileBase64")
        if file_data:
            return text, file_name, _decode_file_data(file_data)
        return text, file_name, None

    body = await runtime.read_json_body(request)
    file_data = body.get("fileData") or body.get("fileBase64")
    file_name = str(body.get("fileName") or body.get("filename") or "resume.pdf")[:200]
    text = str(body.get("text") or body.get("resumeText") or "").strip()[:100000]
    if file_data:
        return text, file_name, _decode_file_data(file_data)
    return text, file_name, None


async def _resume_bytes_text(buf: bytes, file_name: str) -> str:
    from app.services.resume_text import resume_file_text

    try:
        return await asyncio.to_thread(resume_file_text, buf, file_name)
    except Exception:
        logger.warning("Resume byte text extraction failed", exc_info=True)
        return ""


async def _resume_parse_response(client_text: str, file_name: str, file_bytes: bytes | None) -> JSONResponse:
    text = client_text
    warnings: list[str] = []
    if file_bytes and _is_pdf_payload(file_bytes, file_name):
        from app.services.resume_parse.extract_pdf import pdf_layout_text

        layout = await asyncio.to_thread(pdf_layout_text, file_bytes)
        layout_text = (layout.text or "").strip()
        if layout_text:
            text = layout_text
            if layout.scanned:
                warnings.append("scanned_pdf")
        elif layout.scanned:
            ocr = await _run_paddle(file_bytes, file_name)
            if ocr is not None:
                return api_json(200, {"ok": True, "source": "paddle-ocr", "extract": ocr})
            return api_json(422, {"ok": False, "error": "scanned_pdf_unreadable"})
    else:
        if file_bytes and len(text) < 40:
            ocr = await _run_paddle(file_bytes, file_name)
            if ocr is not None:
                return api_json(200, {"ok": True, "source": "paddle-ocr", "extract": ocr})
        if file_bytes and not text:
            text = await _resume_bytes_text(file_bytes, file_name)

    if text:
        parsed = await ia.parse_resume_with_ai(text)
        if parsed:
            source = str(parsed.pop("_responseSource", "") or "")
            if source not in ("llm", "rules", "cache"):
                source = "rules"
            if source == "rules":
                parsed.pop("source", None)
            body: dict[str, Any] = {"ok": True, "source": source, "extract": parsed}
            if warnings:
                body["warnings"] = warnings
            return api_json(200, body)
    return api_json(400, {"ok": False, "error": "Could not extract fields from resume."})


@router.get("/applications")
async def list_applications(email: str = AuthEmail) -> Response:
    db = runtime.load_db()
    if persistence_ready(config.database_url):
        applications = await asyncio.to_thread(db_store.load_job_applications_for_email, config.database_url, email)
        await asyncio.to_thread(lambda: db.setdefault("applications", {}).__setitem__(email, applications))
    else:
        applications = await asyncio.to_thread(lambda: list((db.get("applications") or {}).get(email) or []))
    applications = [{**row, "jobStatus": "deleted" if row.get("jobStatus") == "deleted" else "active"} for row in applications]
    return api_json(200, {"applications": applications})


@router.get("/applications/{app_id}")
async def get_application(app_id: str, email: str = AuthEmail) -> Response:
    clean_id = app_id.strip("/")
    db = runtime.load_db()
    if persistence_ready(config.database_url):
        applications = await asyncio.to_thread(db_store.load_job_applications_for_email, config.database_url, email)
        await asyncio.to_thread(lambda: db.setdefault("applications", {}).__setitem__(email, applications))
    else:
        applications = await asyncio.to_thread(lambda: list((db.get("applications") or {}).get(email) or []))
    found = next((row for row in applications if str(row.get("id")) == clean_id), None)
    if not found:
        return api_json(404, {"error": "Application not found."})
    application = {
        **found,
        "jobStatus": "deleted" if found.get("jobStatus") == "deleted" else "active",
    }
    employer_status = application.get("employerStatus") or "applied"
    application["timeline"] = application_timeline(employer_status, application.get("appliedAt"))
    return api_json(200, {"application": application})


@router.post("/applications")
async def create_or_update_application(
    payload: ApplicationCreateBody = Body(default_factory=ApplicationCreateBody),
    email: str = AuthEmail,
) -> Response:
    if not runtime.rate_limit(f"applications-post:{email}", 30, 60_000):
        return api_json(429, {"error": "Too many updates. Try again in a minute."})
    body = payload.model_dump()
    given_id = body.get("id")
    if given_id is not None and not isinstance(given_id, (str, int)) or isinstance(given_id, bool):
        return api_json(400, {"error": "Application id must be a string."})
    if given_id is not None and len(str(given_id)) > 100:
        return api_json(400, {"error": "Application id is too long."})
    new_id = str(given_id) if given_id not in (None, "") else secrets.token_hex(6)
    applied_at = body.get("appliedAt") or datetime.now(UTC).isoformat().replace("+00:00", "Z")
    db = runtime.load_db()

    def _upsert_local() -> tuple[dict, list]:
        apps = db.setdefault("applications", {}).setdefault(email, [])
        idx = next((i for i, a in enumerate(apps) if str(a.get("id")) == new_id), -1)
        previous = apps[idx] if idx >= 0 else None
        record = candidate_submitted_application(body, previous, new_id=new_id, applied_at=applied_at)
        if idx >= 0:
            apps[idx] = record
        else:
            apps.insert(0, record)
        return record, list(apps)

    record, all_apps = await asyncio.to_thread(_upsert_local)
    if persistence_ready(config.database_url):
        await asyncio.to_thread(db_store.upsert_job_application_record, config.database_url, email, record)
    await runtime.save_db(db)
    return api_json(201, {"applications": all_apps, "application": record})


@router.delete("/applications/{app_id}")
async def delete_application(app_id: str, email: str = AuthEmail) -> Response:
    clean_id = app_id.strip("/")
    if not clean_id:
        return api_json(400, {"error": "Application id required."})
    db = runtime.load_db()
    rows = await asyncio.to_thread(lambda: list((db.get("applications") or {}).get(email) or []))
    if persistence_ready(config.database_url) and not any(str(a.get("id")) == clean_id for a in rows):
        stored = await asyncio.to_thread(db_store.load_job_applications_for_email, config.database_url, email)
        rows = stored or rows
    target = next((a for a in rows if str(a.get("id")) == clean_id), None)

    def _withdraw_and_remove() -> tuple[Any, list]:
        withdrawn_row = withdraw_linked_employer_application(db, email, clean_id, target)
        lst = [a for a in rows if str(a.get("id")) != clean_id]
        db.setdefault("applications", {})[email] = lst
        return withdrawn_row, lst

    withdrawn, lst = await asyncio.to_thread(_withdraw_and_remove)
    if persistence_ready(config.database_url):
        job_id = str((target or withdrawn or {}).get("jobId") or "")
        await asyncio.to_thread(db_store.mark_employer_application_withdrawn, config.database_url, email, clean_id, job_id)
        await asyncio.to_thread(db_store.delete_job_application_record, config.database_url, email, clean_id)
    await runtime.save_db(db)
    return api_json(200, {"applications": lst})


@router.post("/resume/parse")
async def parse_resume(request: Request) -> Response:
    if is_prod_like:
        email = await runtime.require_auth_email(request)
        if not runtime.rate_limit(f"resume:{email}", 25, 60_000):
            return api_json(429, {"error": "Too many resume parse requests. Try again shortly."})
    elif not runtime.rate_limit(f"resume:{runtime.client_ip(request)}", 30, 60_000):
        return api_json(429, {"error": "Too many resume parse requests. Try again shortly."})
    try:
        client_text, file_name, file_bytes = await _read_resume_parse_parts(request)
    except _ResumeUploadError as err:
        return api_json(err.status, {"ok": False, "error": err.error})
    return await _resume_parse_response(client_text, file_name, file_bytes)


@router.post("/resume/replace")
async def replace_resume(
    payload: FlexibleBody = Body(default_factory=FlexibleBody),
    email: str = AuthEmail,
) -> Response:
    if not runtime.rate_limit(f"resume-replace:{email}", 8, 60_000):
        return api_json(429, {"error": "Too many resume updates. Try again shortly."})
    body = payload.model_dump()
    try:
        db = runtime.load_db()
        result = await replace_candidate_resume(config=config, email=email, body=body, db=db, save_db=runtime.save_db)
        timing = str(result.pop("_serverTiming", "") or "")
        headers = {"Server-Timing": timing} if timing else None
        return api_json(200, {"ok": True, **result}, headers=headers)
    except Exception as err:
        mapped = public_replace_resume_error(err)
        return api_json(mapped["status"], mapped["body"])


@router.post("/resume/upload")
async def upload_resume(
    payload: ResumeUploadBody = Body(default_factory=ResumeUploadBody),
    email: str = AuthEmail,
) -> Response:
    if not runtime.rate_limit(f"resume-upload:{email}", 15, 3_600_000):
        return api_json(429, {"error": "Too many resume uploads. Try again later."})
    if not object_storage_configured():
        return api_json(503, {"error": "Resume object storage is not configured (S3 or Supabase).", "skipped": True})
    body = payload.model_dump()
    try:
        parsed = parse_resume_upload_body(body)
    except ValueError as err:
        status = getattr(err, "status", 400)
        return api_json(status, {"error": safe_error_message(err, status)})
    try:
        db = runtime.load_db()
        account = await asyncio.to_thread(find_user, db, email=email)
        pool = db_store.db_pool(config.database_url)
        uploaded = await upload_resume_to_object_storage(
            pool=pool,
            candidateEmail=email,
            ownerUserId=account.get("id") if account else None,
            primaryOrganizationId=account.get("primaryOrganizationId") if account else None,
            filename=parsed["filename"],
            buffer=parsed["buffer"],
            contentType=parsed.get("contentType"),
        )
        profile_patch = {
            "resumeStoragePath": uploaded["storagePath"],
            "resumeUrl": uploaded["resumeUrl"],
            "resumeFileId": uploaded.get("fileId"),
            "storageProvider": uploaded["storageProvider"],
        }

        def _patch_profile(current: dict, _account: dict | None) -> tuple[bool, dict, None]:
            updated = {
                **current,
                **profile_patch,
                "updatedAt": datetime.now(UTC).isoformat().replace("+00:00", "Z"),
            }
            return True, updated, None

        await mutate_profile(db, email, _patch_profile)
        if not runtime._uses_unit_of_work():
            await runtime.save_db(db)
        return api_json(200, {"ok": True, **uploaded})
    except Exception as err:
        status = getattr(err, "status", 502)
        if getattr(err, "skipped", False):
            return api_json(status, {"error": public_object_storage_error(err, "Storage is not configured."), "skipped": True})
        return api_json(status, {"error": public_object_storage_error(err, "Resume upload failed. Please try again.")})


@router.get("/resume/download")
async def download_resume(request: Request, email: str = AuthEmail) -> Response:
    try:
        db = runtime.load_db()
        profile = await asyncio.to_thread(lambda: (db.get("profiles") or {}).get(email) or {})
        account = await asyncio.to_thread(find_user, db, email=email)
        pool = db_store.db_pool(config.database_url)
        signed = await resolve_resume_download_for_user(
            requesterEmail=email, profile=profile, pool=pool, ownerUserId=(account or {}).get("id")
        )
        accept = request.headers.get("accept") or ""
        if "application/json" in accept or request.query_params.get("format") == "json":
            return api_json(
                200,
                {
                    "downloadUrl": signed["url"],
                    "expiresInSeconds": signed.get("expiresInSeconds"),
                    "legacyPublic": bool(signed.get("legacyPublic")),
                },
            )
        return RedirectResponse(signed["url"], status_code=302)
    except ValueError as err:
        status = getattr(err, "status", 500)
        return api_json(status, {"error": safe_error_message(err, status, "Could not load resume.")})


@router.get("/talent/search")
async def talent_search(request: Request) -> Response:
    db = runtime.load_db()
    access = await runtime.require_employer_tenant(request, db)
    tenant = access["tenant"]
    oid = org_id(tenant)
    if not runtime.rate_limit(f"talent-search:{oid}", 120, 3_600_000):
        return api_json(429, {"error": "Too many searches this hour. Try again later."})
    params = request.query_params
    skills = [s.strip()[:80] for s in str(params.get("skills") or "").split(",") if s.strip()][:20]
    min_score: float | None
    try:
        min_score = float(params.get("minScore")) if params.get("minScore") else None
    except ValueError:
        min_score = None
    try:
        result = await search_candidate_talent(
            config.database_url,
            oid,
            {
                "q": str(params.get("q") or "")[:200],
                "location": str(params.get("location") or "")[:120],
                "experienceYears": str(params.get("experienceYears") or params.get("experience") or "")[:40],
                "skills": skills,
                "minScore": min_score,
                "limit": int_param(params.get("limit"), 25, lo=1, hi=100),
                "offset": int_param(params.get("offset"), 0, lo=0, hi=10_000),
            },
        )
        result["candidates"] = await asyncio.to_thread(redact_talent_hits, db, oid, result.get("candidates") or [])
        return api_json(200, result)
    except Exception:
        logger.exception("Talent search failed")
        return api_json(500, {"error": "Search failed. Please try again."})


@router.get("/talent/candidates/{candidate_id}")
async def get_talent_candidate(request: Request, candidate_id: str) -> Response:
    db = runtime.load_db()
    access = await runtime.require_employer_tenant(request, db)
    tenant = access["tenant"]
    require_org_permission(tenant, "canViewReports")
    oid = org_id(tenant)
    user_id = candidate_id[:64]
    candidate = await get_candidate_talent_by_id(config.database_url, oid, user_id)
    if not candidate:
        return api_json(404, {"error": "Candidate not found or not visible."})
    interview = await asyncio.to_thread(lambda: (db.get("interviews") or {}).get(candidate["email"]))
    redacted = await asyncio.to_thread(redact_talent_hits, db, oid, [candidate])
    return api_json(200, {"candidate": redacted[0], "interview": interview})
