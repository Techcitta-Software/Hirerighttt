"""Employer / vendor jobs, applicants, candidates, documents, invites, and review routes."""

from __future__ import annotations

import asyncio
import logging
import math
import os
import re
import secrets
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import quote

from fastapi import APIRouter, Body, Request
from fastapi.responses import Response

from app.db import store as db_store
from app.db.atomic import mutate_employer_application, mutate_job
from app.db.finders import (
    employer_app_counts_for_org,
    employer_apps_for_candidate,
    find_user,
    interviews_for_emails,
    latest_session_status_for_emails,
    profiles_for_emails,
    remove_job,
)
from app.db.persistence import persistence_ready
from app.db.row_utils import row_value
from app.node_config import config
from app.routes._common import (
    ApiJsonRoute,
    api_json,
    require_org_permission,
    resume_key_prefix,
    safe_error_message,
    vendor_recruiter_scope,
)
from app.routes.schemas import (
    ApplicantInviteBody,
    ApplicantPatchBody,
    ApplicationAlertsReadBody,
    OpenInviteSendBody,
    VendorJobBody,
)
from app.server import background, runtime
from app.services import audit
from app.services import interview_api as ia
from app.services.candidate_name import candidate_display_name
from app.services.interview_invites import (
    DEFAULT_OPEN_INVITE_DAYS,
    INVITE_JOIN_WINDOW_MINUTES,
    insert_interview_invite,
    insert_interview_invite_once,
    invite_join_window_end,
    invite_public_url,
    new_invite_token,
    send_interview_invite_email,
    trusted_request_origin,
)
from app.services.interview_jd_plan import JD_INTERVIEW_TURN_COUNT, is_jd_first_interview
from app.services.interview_question_model import classify_question_model
from app.services.interview_review import vendor_may_view_interview_session
from app.services.mail_service import smtp_configured
from app.services.proctoring.review_events import combine_review_logs, timeline_events
from app.services.storage import interview_artifact_storage as art_store
from app.services.storage import interview_recording_storage as rec_store
from app.services.storage.resume_storage import (
    infer_resume_content_type,
    resolve_resume_download_from_profile,
)
from app.services.storage.s3_storage import head_object, s3_env, s3_storage_configured
from app.services.vendor import ai_evaluation as ai_eval
from app.services.vendor import interview_plan_cache as plan_cache
from app.services.vendor.alerts import (
    list_employer_application_alerts,
    mark_employer_application_alerts_read,
    queue_candidate_job_alerts,
)
from app.services.vendor.applicant_ranking import rank_job_applicants
from app.services.vendor.candidate_applications import (
    JOB_DELETED_MESSAGE,
    mark_candidate_job_applications_deleted,
    record_candidate_job_application,
)
from app.services.vendor.candidate_documents import (
    assert_vendor_may_open_stored_resume,
    assert_vendor_may_view_candidate_documents,
    candidate_profile_for_documents,
)
from app.services.vendor.invite_status import list_active_interviews, list_org_invites, serialize_invite
from app.services.vendor.jobs import (
    attach_candidate_report_to_application,
    create_vendor_job,
    delete_vendor_job,
    get_org_application_for_recruiter,
    get_org_job,
    get_org_job_for_recruiter,
    list_job_applications,
    list_org_jobs,
    public_job_payload,
    update_vendor_job,
)
from app.services.vendor.org_candidates import list_job_candidates, list_organization_candidates
from app.services.vendor.platform_candidates import list_platform_candidates

logger = logging.getLogger("hireright.vendor")
router = APIRouter(route_class=ApiJsonRoute)

MAIL_SEND_FAILED = "The email could not be sent. Share the link manually."
_APPLICANT_STATUSES = ("applied", "interviewed", "shortlisted", "rejected")


def _spawn_job_match_alerts(job: dict[str, Any]) -> None:
    snapshot = dict(job)

    def run() -> int:
        if not persistence_ready(config.database_url):
            return 0
        from app.db.uow import UnitOfWork

        uow = UnitOfWork(config.database_url)
        alerted = queue_candidate_job_alerts(uow, snapshot)
        uow.flush()
        return len(alerted)

    async def job_alerts() -> None:
        try:
            await asyncio.to_thread(run)
        except Exception:
            logger.warning("Job match alerts failed for job %s", snapshot.get("id"), exc_info=True)

    background.spawn(job_alerts(), name=f"job-alerts-{snapshot.get('id')}")


def _attach_interview_session_status(db: dict, organization_id: str, payload: dict) -> dict:
    emails = [
        str(row.get("candidateEmail") or "").strip().lower()
        for row in payload.get("candidates") or []
        if isinstance(row, dict) and row.get("candidateEmail")
    ]
    status_by_email = latest_session_status_for_emails(db, organization_id, emails)
    candidates = []
    for row in payload.get("candidates") or []:
        if not isinstance(row, dict):
            candidates.append(row)
            continue
        found = status_by_email.get(str(row.get("candidateEmail") or "").strip().lower())
        candidates.append({**row, "interviewSessionStatus": found} if found else row)
    return {**payload, "candidates": candidates}


def _candidate_linked_to_org(db: Any, email: str, org_id: Any) -> bool:
    return any(str(a.get("organizationId") or "") == str(org_id or "") for a in employer_apps_for_candidate(db, email))


def _invite_daily_recipient_limit() -> int:
    try:
        return max(1, int(os.environ.get("INVITE_DAILY_RECIPIENT_LIMIT") or 50))
    except ValueError:
        return 50


def _mark_invite_email_sent(pool: Any, token: str) -> None:
    with pool.connection() as conn:
        conn.execute("UPDATE interview_invites SET email_sent_at = NOW() WHERE token = %s", (token,))
        conn.commit()


def _session_duration_sec(session: dict) -> float | None:
    try:
        started = datetime.fromisoformat(str(session.get("startedAt") or "").replace("Z", "+00:00"))
        ended = datetime.fromisoformat(str(session.get("completedAt") or "").replace("Z", "+00:00"))
        sec = (ended - started).total_seconds()
        if math.isfinite(sec) and sec > 0:
            return round(sec, 1)
    except (ValueError, TypeError):
        pass
    raw = (session.get("result") or {}).get("durationSeconds") if isinstance(session.get("result"), dict) else None
    if isinstance(raw, (int, float)) and not isinstance(raw, bool) and math.isfinite(raw) and raw > 0:
        return float(raw)
    return None


def _load_session_row(pool: Any, session_id: str) -> Any:
    with pool.connection() as conn:
        return conn.execute("SELECT email, data FROM interview_sessions WHERE session_id = %s", (session_id,)).fetchone()


@router.post("/vendor/jobs")
async def create_job(
    request: Request,
    payload: VendorJobBody = Body(default_factory=VendorJobBody),
) -> Response:
    db = runtime.load_db()
    access = await runtime.require_employer_tenant(request, db)
    require_org_permission(access["tenant"], "canCreateJobs")
    body = payload.model_dump()
    job: dict | None = None
    try:
        job = await asyncio.to_thread(
            create_vendor_job, db, access["tenant"]["organization"]["id"], access["user"]["id"], body
        )
        await runtime.save_db(db)
        if persistence_ready(config.database_url):
            await asyncio.to_thread(db_store.upsert_job_record, config.database_url, job)
            try:
                await asyncio.to_thread(db_store.sync_open_jobs_from_database, config.database_url, db)
            except Exception:
                logger.warning("Failed to refresh open jobs cache after job create", exc_info=True)
        _spawn_job_match_alerts(job)
        return api_json(201, {"job": public_job_payload(job), "matchAlertsQueued": True})
    except ValueError as err:
        if job and job.get("id"):
            await asyncio.to_thread(remove_job, db, job["id"])
        status = getattr(err, "status", 400)
        return api_json(status, {"error": safe_error_message(err, status)})
    except Exception:
        if job and job.get("id"):
            await asyncio.to_thread(remove_job, db, job["id"])
        raise


@router.get("/vendor/jobs")
async def list_vendor_jobs(request: Request) -> Response:
    db = runtime.load_db()
    access = await runtime.require_employer_tenant(request, db)
    org_id = access["tenant"]["organization"]["id"]
    if persistence_ready(config.database_url):
        await asyncio.to_thread(db_store.sync_org_jobs_from_database, config.database_url, db, org_id)
    scope = vendor_recruiter_scope(access)

    def _build() -> list[dict]:
        counts = employer_app_counts_for_org(db, org_id)
        return [
            {**public_job_payload(j), "applicantCount": counts.get(str(j.get("id")), 0)}
            for j in list_org_jobs(db, org_id, scope)
        ]

    jobs = await asyncio.to_thread(_build)
    return api_json(200, {"jobs": jobs, "total": len(jobs), "organizationId": org_id})


@router.post("/vendor/jobs/{job_id}/mark-deleted-for-candidates")
async def mark_job_deleted_for_candidates(request: Request, job_id: str) -> Response:
    db = runtime.load_db()
    access = await runtime.require_employer_tenant(request, db)
    require_org_permission(access["tenant"], "canCreateJobs")
    org_id = access["tenant"]["organization"]["id"]
    member_role = (access["tenant"].get("membership") or {}).get("role")
    scope = vendor_recruiter_scope(access)
    job = await asyncio.to_thread(
        lambda: get_org_job(db, org_id, job_id)
        if member_role in ("owner", "admin")
        else get_org_job_for_recruiter(db, org_id, job_id, scope)
    )
    if not job:
        return api_json(404, {"error": "Job not found."})
    marked = await asyncio.to_thread(
        mark_candidate_job_applications_deleted,
        db,
        job_id,
        {"title": job.get("title"), "company": job.get("company")},
    )
    if persistence_ready(config.database_url):
        await asyncio.to_thread(
            db_store.mark_job_applications_deleted_in_postgres,
            config.database_url,
            job_id,
            {"jobDeletedMessage": JOB_DELETED_MESSAGE},
        )
        for row in marked["records"]:
            await asyncio.to_thread(
                db_store.upsert_job_application_record, config.database_url, row["email"], row["record"]
            )
    await runtime.save_db(db)
    return api_json(200, {"ok": True, "jobId": job_id, "candidateApplicationsUpdated": marked["updated"]})


@router.patch("/vendor/jobs/{job_id}")
async def update_job(
    request: Request,
    job_id: str,
    payload: VendorJobBody = Body(default_factory=VendorJobBody),
) -> Response:
    db = runtime.load_db()
    access = await runtime.require_employer_tenant(request, db)
    require_org_permission(access["tenant"], "canCreateJobs")
    body = payload.model_dump(exclude_unset=True)
    org_id = access["tenant"]["organization"]["id"]
    member_role = (access["tenant"].get("membership") or {}).get("role")
    scope = vendor_recruiter_scope(access)
    if persistence_ready(config.database_url):
        await asyncio.to_thread(db_store.sync_org_jobs_from_database, config.database_url, db, org_id)

    def _mutate(latest: dict) -> tuple[bool, dict]:
        if str(latest.get("organizationId") or "") != str(org_id):
            return False, {"notFound": True}
        if member_role not in ("owner", "admin"):
            if (
                latest.get("createdByUserId") != scope.get("createdByUserId")
                and str(latest.get("createdByEmail") or "").lower() != str(scope.get("createdByEmail") or "").lower()
            ):
                return False, {"notFound": True}
        before = {k: latest.get(k) for k in ("title", "status")}
        try:
            outcome = update_vendor_job(latest, body)
        except ValueError as err:
            return False, {"error": err}
        return bool(outcome["changed"]), {"before": before, "outcome": outcome}

    res_mut = await mutate_job(db, job_id, _mutate)
    if not res_mut.found or not res_mut.record or (res_mut.value or {}).get("notFound"):
        return api_json(404, {"error": "Job not found."})
    val = res_mut.value or {}
    if val.get("error"):
        err = val["error"]
        status = getattr(err, "status", 400)
        return api_json(status, {"error": safe_error_message(err, status)})
    job = res_mut.record
    outcome = val["outcome"]
    before = val["before"]
    if outcome["changed"]:
        if not runtime._uses_unit_of_work():
            await runtime.save_db(db)
            if persistence_ready(config.database_url):
                await asyncio.to_thread(db_store.upsert_job_record, config.database_url, job)
        audit.fire(
            audit.JOB_UPDATED,
            user_id=access["user"].get("id"),
            organization_id=org_id,
            entity_type="job",
            entity_id=job_id,
            meta={
                "fields": outcome["changed"],
                "statusFrom": outcome["from"],
                "statusTo": outcome["to"],
                "titleBefore": before["title"] if "title" in outcome["changed"] else None,
            },
        )
    counts = await asyncio.to_thread(employer_app_counts_for_org, db, org_id)
    return api_json(
        200,
        {
            "job": {**public_job_payload(job), "applicantCount": counts.get(str(job_id), 0)},
            "changed": outcome["changed"],
        },
    )


@router.delete("/vendor/jobs/{job_id}")
async def remove_vendor_job(request: Request, job_id: str) -> Response:
    db = runtime.load_db()
    access = await runtime.require_employer_tenant(request, db)
    require_org_permission(access["tenant"], "canCreateJobs")
    org_id = access["tenant"]["organization"]["id"]
    member_role = (access["tenant"].get("membership") or {}).get("role")
    scope = vendor_recruiter_scope(access)
    try:
        job = await asyncio.to_thread(
            lambda: get_org_job(db, org_id, job_id)
            if member_role in ("owner", "admin")
            else get_org_job_for_recruiter(db, org_id, job_id, scope)
        )
        if not job:
            return api_json(404, {"error": "Job not found."})
        marked = await asyncio.to_thread(
            mark_candidate_job_applications_deleted,
            db,
            job_id,
            {"title": job.get("title"), "company": job.get("company")},
        )
        removed = await asyncio.to_thread(delete_vendor_job, db, org_id, job_id)
        if persistence_ready(config.database_url):
            if marked["updated"] > 0:
                await asyncio.to_thread(
                    db_store.mark_job_applications_deleted_in_postgres,
                    config.database_url,
                    job_id,
                    {"jobDeletedMessage": JOB_DELETED_MESSAGE},
                )
                for row in marked["records"]:
                    await asyncio.to_thread(
                        db_store.upsert_job_application_record, config.database_url, row["email"], row["record"]
                    )
            await asyncio.to_thread(db_store.delete_job_record, config.database_url, job_id, org_id)
        await runtime.save_db(db)
        return api_json(200, {"ok": True, **removed, "candidateApplicationsUpdated": marked["updated"]})
    except ValueError as err:
        status = getattr(err, "status", 500)
        return api_json(status, {"error": safe_error_message(err, status, "Could not delete job.")})


@router.get("/vendor/application-alerts")
async def get_application_alerts(request: Request) -> Response:
    db = runtime.load_db()
    access = await runtime.require_employer_tenant(request, db)
    org_id = access["tenant"]["organization"]["id"]
    scope = vendor_recruiter_scope(access)
    alerts = await asyncio.to_thread(
        list_employer_application_alerts, db, org_id, {"unreadOnly": True, **scope}
    )
    return api_json(200, {"alerts": alerts, "total": len(alerts)})


@router.post("/vendor/application-alerts/read")
async def mark_application_alerts_read(
    request: Request,
    payload: ApplicationAlertsReadBody = Body(default_factory=ApplicationAlertsReadBody),
) -> Response:
    db = runtime.load_db()
    access = await runtime.require_employer_tenant(request, db)
    org_id = access["tenant"]["organization"]["id"]
    ids = [str(x) for x in payload.ids or []] if isinstance(payload.ids, list) else None
    await asyncio.to_thread(mark_employer_application_alerts_read, db, org_id, ids)
    await runtime.save_db(db)
    return api_json(200, {"ok": True})


@router.get("/vendor/jobs/{job_id}/applicants")
async def get_job_applicants(request: Request, job_id: str) -> Response:
    db = runtime.load_db()
    access = await runtime.require_employer_tenant(request, db)
    require_org_permission(access["tenant"], "canViewReports")
    if persistence_ready(config.database_url):
        await asyncio.to_thread(db_store.sync_employer_applications_from_database, config.database_url, db)
    scope = vendor_recruiter_scope(access)
    org_id = access["tenant"]["organization"]["id"]
    job = await asyncio.to_thread(get_org_job_for_recruiter, db, org_id, job_id, scope)
    if not job:
        return api_json(404, {"error": "Job not found."})

    def _ranked() -> list[dict]:
        apps = list_job_applications(db, org_id, job_id)
        emails = [str(a.get("candidateEmail") or "").strip().lower() for a in apps]
        profiles_for_emails(db, emails)
        interviews_for_emails(db, emails)
        return rank_job_applicants(
            [
                attach_candidate_report_to_application(db, app, app.get("candidateEmail"), {"attachInterviewReport": True})
                for app in apps
            ]
        )

    applicants = await asyncio.to_thread(_ranked)
    return api_json(200, {"job": job, "applicants": applicants, "total": len(applicants)})


@router.get("/vendor/candidates")
async def get_vendor_candidates(request: Request) -> Response:
    db = runtime.load_db()
    access = await runtime.require_employer_tenant(request, db)
    require_org_permission(access["tenant"], "canViewReports")
    if persistence_ready(config.database_url):
        await asyncio.to_thread(db_store.sync_employer_applications_from_database, config.database_url, db)
    org_id = access["tenant"]["organization"]["id"]
    params = request.query_params
    if str(params.get("scope") or "").strip().lower() == "platform":
        if not runtime.rate_limit(f"platform-candidates:{org_id}", 600, 3_600_000):
            return api_json(429, {"error": "Too many searches. Please wait a few minutes and try again."})
        page = await list_platform_candidates(
            db, org_id, config.database_url, dict(params), vendor_recruiter_scope(access)
        )
        page = await asyncio.to_thread(_attach_interview_session_status, db, org_id, page)
        return api_json(200, {"organizationId": org_id, **page})
    filters = {
        "name": params.get("name") or "",
        "job": params.get("job") or "",
        "experienceYears": params.get("experienceYears") or params.get("experience") or "",
        "keywords": params.get("keywords") or params.get("q") or "",
        "jobId": params.get("jobId") or "",
        "scope": "org" if str(params.get("scope") or "").strip().lower() == "org" else "all",
        "summary": str(params.get("summary") or "").strip().lower() in ("1", "true", "yes"),
    }
    roster = await list_organization_candidates(
        db, org_id, config.database_url, filters, vendor_recruiter_scope(access)
    )
    roster = await asyncio.to_thread(_attach_interview_session_status, db, org_id, roster)
    return api_json(200, {"organizationId": org_id, **roster})


@router.get("/vendor/candidate-documents/resume")
async def get_vendor_candidate_resume(request: Request) -> Response:
    db = runtime.load_db()
    access = await runtime.require_employer_tenant(request, db)
    require_org_permission(access["tenant"], "canViewReports")
    candidate_email = str(request.query_params.get("email") or "").strip()
    candidate_user_id = str(request.query_params.get("userId") or "").strip()
    try:
        org_id = access["tenant"]["organization"]["id"]
        scope = vendor_recruiter_scope(access)
        if candidate_user_id:
            owner = await asyncio.to_thread(assert_vendor_may_open_stored_resume, db, org_id, candidate_user_id, scope)
            candidate_email = str(owner.get("email") or "").strip().lower()
            owner_user_id = owner.get("id")
        else:
            await asyncio.to_thread(
                assert_vendor_may_view_candidate_documents, db, org_id, candidate_email, scope, contact=True
            )
            owner_user_id = None
        profile = await asyncio.to_thread(candidate_profile_for_documents, db, candidate_email)
        candidate_account = await asyncio.to_thread(find_user, db, email=candidate_email)
        if owner_user_id is None:
            owner_user_id = (candidate_account or {}).get("id")
        pool = db_store.db_pool(config.database_url) if (config.database_url or "").strip() else None
        signed = await resolve_resume_download_from_profile(
            profile,
            pool,
            inline=True,
            owner_user_id=owner_user_id,
            owner_email=candidate_email.lower(),
        )
        filename = str(signed.get("filename") or "resume")
        content_type = infer_resume_content_type(filename, str(signed.get("contentType") or "") or None)
        lower_name = filename.lower()
        if content_type == "application/pdf" and not lower_name.endswith(".pdf"):
            stem = re.sub(r"\.(docx?|txt)$", "", filename, flags=re.I).strip() or "resume"
            filename = stem + ".pdf"
        elif (
            content_type == "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            and not lower_name.endswith(".docx")
        ):
            stem = re.sub(r"\.(pdf|doc|txt)$", "", filename, flags=re.I).strip() or "resume"
            filename = stem + ".docx"
        elif content_type == "application/msword" and not lower_name.endswith(".doc"):
            stem = re.sub(r"\.(pdf|docx|txt)$", "", filename, flags=re.I).strip() or "resume"
            filename = stem + ".doc"
        if request.query_params.get("raw") == "1":
            import httpx

            key_prefix = resume_key_prefix(profile.get("resumeStoragePath"))
            try:
                async with httpx.AsyncClient(timeout=httpx.Timeout(20.0, connect=5.0), follow_redirects=False) as http:
                    stored = await http.get(signed["url"])
            except httpx.HTTPError as err:
                logger.warning("Resume fetch from storage failed (%s) key_prefix=%s", type(err).__name__, key_prefix)
                return api_json(502, {"error": "Resume file could not be loaded. Please try again."})
            if stored.status_code != 200:
                logger.warning("Resume fetch from storage failed status=%s key_prefix=%s", stored.status_code, key_prefix)
                return api_json(502, {"error": "Resume file could not be loaded. Please try again."})
            if len(stored.content) > 10 * 1024 * 1024:
                return api_json(413, {"error": "This resume is too large to preview. Download it instead."})
            ascii_name = filename.encode("ascii", "ignore").decode().strip() or "resume"
            if content_type == "application/pdf" and not ascii_name.lower().endswith(".pdf"):
                ascii_name = f"{ascii_name}.pdf"
            elif content_type.endswith("wordprocessingml.document") and not ascii_name.lower().endswith(".docx"):
                ascii_name = f"{ascii_name}.docx"
            elif content_type == "application/msword" and not ascii_name.lower().endswith(".doc"):
                ascii_name = f"{ascii_name}.doc"
            return Response(
                content=stored.content,
                media_type=content_type,
                headers={
                    "Cache-Control": "private, no-store",
                    "X-Content-Type-Options": "nosniff",
                    "Content-Disposition": f'attachment; filename="{ascii_name}"; filename*=UTF-8\'\'{quote(filename)}',
                },
            )
        if request.query_params.get("raw") != "1":
            storage_key = str(profile.get("resumeStoragePath") or "").strip()
            bucket = s3_env()["bucket"]
            if storage_key and s3_storage_configured() and bucket and bucket in str(signed.get("url") or ""):
                from botocore.exceptions import ClientError

                key_prefix = resume_key_prefix(storage_key)
                try:
                    meta = await asyncio.to_thread(head_object, storage_key)
                except ClientError as err:
                    code = str(err.response.get("Error", {}).get("Code", ""))
                    logger.warning("Resume storage check failed code=%s key_prefix=%s", code, key_prefix)
                    return api_json(502, {"error": "Resume file could not be loaded. Please try again."})
                except Exception as err:
                    logger.warning("Resume storage check failed (%s) key_prefix=%s", type(err).__name__, key_prefix)
                    return api_json(502, {"error": "Resume file could not be loaded. Please try again."})
                if meta is None:
                    return api_json(404, {"error": "No stored resume file for this account."})
        return api_json(
            200,
            {
                "viewUrl": signed["url"],
                "downloadUrl": signed["url"],
                "expiresInSeconds": signed.get("expiresInSeconds"),
                "contentType": content_type,
                "filename": filename,
            },
        )
    except ValueError as err:
        status = getattr(err, "status", 500)
        return api_json(status, {"error": safe_error_message(err, status, "Resume file could not be loaded. Please try again.")})
    except Exception as err:
        if type(err).__name__ == "HTTPException":
            raise
        logger.warning("Resume presign failed (%s) for an employer request", type(err).__name__)
        return api_json(502, {"error": "Resume file could not be loaded. Please try again."})


@router.get("/vendor/jobs/{job_id}/candidates")
async def get_vendor_job_candidates(request: Request, job_id: str) -> Response:
    db = runtime.load_db()
    access = await runtime.require_employer_tenant(request, db)
    require_org_permission(access["tenant"], "canViewReports")
    if persistence_ready(config.database_url):
        await asyncio.to_thread(db_store.sync_employer_applications_from_database, config.database_url, db)
    scope = vendor_recruiter_scope(access)
    org_id = access["tenant"]["organization"]["id"]
    job = await asyncio.to_thread(get_org_job_for_recruiter, db, org_id, job_id, scope)
    if not job:
        return api_json(404, {"error": "Job not found."})
    params = request.query_params
    filters = {
        "name": params.get("name") or "",
        "job": params.get("job") or "",
        "experienceYears": params.get("experienceYears") or params.get("experience") or "",
        "keywords": params.get("keywords") or params.get("q") or "",
    }
    roster = await asyncio.to_thread(list_job_candidates, db, org_id, job_id, filters)
    return api_json(200, {"job": job, "organizationId": org_id, **roster})


@router.get("/vendor/applicants/{app_id}/report")
async def get_vendor_applicant_report(request: Request, app_id: str) -> Response:
    db = runtime.load_db()
    access = await runtime.require_employer_tenant(request, db)
    require_org_permission(access["tenant"], "canViewReports")
    scope = vendor_recruiter_scope(access)
    org_id = access["tenant"]["organization"]["id"]
    app = await asyncio.to_thread(get_org_application_for_recruiter, db, org_id, app_id, scope)
    if not app:
        return api_json(404, {"error": "Applicant not found."})
    job = await asyncio.to_thread(get_org_job_for_recruiter, db, org_id, app["jobId"], scope)
    force = request.query_params.get("refresh") == "1"
    if force and not runtime.rate_limit(f"vreport-refresh:{org_id}:{app_id}", 1, 5 * 60_000):
        force = False
    if not ai_eval.vendor_report_needs_refresh(app.get("data"), force) and app.get("data", {}).get("vendorReport"):
        return api_json(200, {"report": app["data"]["vendorReport"], "application": app})
    cand_name = await asyncio.to_thread(
        candidate_display_name,
        db,
        app.get("candidateEmail"),
        resume_text=app["data"].get("resumeText"),
        given=app["data"].get("candidateName"),
    )
    report = await ai_eval.generate_vendor_assessment_sheet(
        candidateName=cand_name,
        jobTitle=(job or {}).get("title") or app["data"].get("jobTitle"),
        company=(job or {}).get("company") or app["data"].get("company"),
        jobDescription=(job or {}).get("jobDescription") or "",
        resumeText=app["data"].get("resumeText") or "",
        atsEvaluation={
            "atsScore": app["data"].get("atsScore"),
            "jdMatchScore": app["data"].get("jdMatchScore"),
            "primarySkills": app["data"].get("primarySkills"),
            "matchedSkills": app["data"].get("matchedSkills"),
            "missingSkills": app["data"].get("missingSkills"),
            "strengths": app["data"].get("atsStrengths"),
            "gaps": app["data"].get("atsGaps"),
            "summary": app["data"].get("atsSummary"),
        },
        interviewResult=app["data"].get("interviewResult"),
    )

    def _save_report(latest: dict) -> tuple[bool, None]:
        latest.setdefault("data", {})["vendorReport"] = report
        return True, None

    res_mut = await mutate_employer_application(db, app_id, _save_report)
    if res_mut.found and res_mut.record:
        app = res_mut.record
    else:
        app["data"]["vendorReport"] = report
    if not runtime._uses_unit_of_work():
        await runtime.save_db(db)
    return api_json(200, {"report": report, "application": app})


@router.get("/vendor/applicants/{app_id}/interview-plan")
async def get_vendor_applicant_interview_plan(request: Request, app_id: str) -> Response:
    db = runtime.load_db()
    access = await runtime.require_employer_tenant(request, db)
    require_org_permission(access["tenant"], "canRunAiInterviews")
    plan_org = access["tenant"]["organization"]["id"]
    want_refresh = request.query_params.get("refresh") == "1"
    if want_refresh and not runtime.rate_limit(f"ivplan-refresh:{plan_org}:{app_id}", 1, 5 * 60_000):
        want_refresh = False
    if not runtime.rate_limit(f"ivplan:{plan_org}", 40, 3_600_000):
        return api_json(429, {"error": "Too many interview previews this hour. Try again later."})
    scope = vendor_recruiter_scope(access)
    app = await asyncio.to_thread(get_org_application_for_recruiter, db, plan_org, app_id, scope)
    if not app:
        return api_json(404, {"error": "Applicant not found."})
    job = await asyncio.to_thread(get_org_job_for_recruiter, db, plan_org, app["jobId"], scope)
    jd = str((job or {}).get("jobDescription") or "")
    required = (job or {}).get("requiredSkills") or app.get("data", {}).get("primarySkills") or []
    applicant = app.get("data") or {}
    profile = {
        "resumeText": applicant.get("resumeText") or "",
        "workExperiences": applicant.get("workExperiences") or [],
        "skills": applicant.get("skills") or [],
        "experienceYears": applicant.get("experienceYears") or "",
        "currentRole": applicant.get("currentRole") or "",
        "achievements": applicant.get("achievements") or [],
        "metrics": applicant.get("metrics") or [],
        "education": applicant.get("education") or [],
    }
    digest = ia.summarize_profile(profile, app.get("data", {}).get("candidateName") or app.get("candidateEmail"))
    skill_analysis = ia.analyze_interview_skill_match(
        job_description=jd, required_skills=required, profile=profile, ctx=digest
    )
    role = (job or {}).get("roleTrack") or (job or {}).get("title") or app.get("data", {}).get("jobTitle") or "Engineer"
    level = app.get("data", {}).get("experienceYears") or (job or {}).get("experienceLevel") or "1–3 years"
    if not ia.llm_configured():
        return api_json(
            503,
            {"error": "Interview preview requires GEMINI_API_KEY on the server.", "code": "LLM_QUESTION_REQUIRED"},
        )
    try:
        skill_focus = ia.vendor_skill_focus(skill_analysis, required) if skill_analysis else []
        total_turns = ia.resolve_interview_total_turns(profile, level, digest)
        fresher = ia._is_fresher(profile, level, digest)
        preview_jd_first = is_jd_first_interview(question_mode="vendor_jd", job_description=jd)
        if preview_jd_first:
            total_turns = JD_INTERVIEW_TURN_COUNT
    except Exception as err:
        logger.warning("Interview plan preview failed for application %s: %s", app_id, err)
        return api_json(503, {"error": "Could not prepare the interview preview right now. Please try again.", "code": "LLM_QUESTION_FAILED"})

    plan_key = plan_cache.plan_cache_key(
        organizationId=plan_org,
        applicationId=app_id,
        jobId=(job or {}).get("id"),
        jobUpdatedAt=(job or {}).get("updatedAt"),
        jobDescription=jd,
        requiredSkills=required,
        role=role,
        level=level,
        profile=profile,
        candidateName=app.get("data", {}).get("candidateName") or app.get("candidateEmail"),
        skillFocus=skill_focus,
        totalTurns=total_turns,
        fresher=fresher,
    )
    preview_model = classify_question_model(profile)

    async def _build_plan() -> dict:
        batch = await ia.generate_adaptive_question_batch(
            {
                "ctx": digest,
                "profile": profile,
                "role": role,
                "level": level,
                "jobDescription": jd,
                "varietySeed": secrets.token_hex(8),
                "totalTurns": total_turns,
                "fresher": fresher,
                "skillFocus": skill_focus,
                "jdFirst": preview_jd_first,
                "jdSkills": (skill_analysis or {}).get("jdSkills") or required,
                "questionModel": preview_model["questionModel"],
            }
        )
        questions = []
        for q in batch.get("questions") or []:
            if q.get("focus") == "pending-fallback" or not str(q.get("text") or "").strip():
                q = {
                    **q,
                    "text": "Live follow-up on the candidate's previous answer (written during the interview).",
                    "category": q.get("category") or "Experience",
                    "topic": q.get("topic") or "Follow-up",
                }
            questions.append(q)
        return {
            "questionMode": "adaptive",
            "role": role,
            "level": level,
            "skillAnalysis": skill_analysis,
            "questions": [
                {"text": q["text"], "category": q.get("category"), "topic": q.get("topic"), "planSlot": q.get("planSlot")}
                for q in questions
            ],
            "jdFirst": bool(batch.get("jdFirst")),
            "durationMinutes": batch.get("durationMinutes"),
        }

    try:
        cached_payload, _cached = await plan_cache.get_or_build(plan_key, _build_plan, refresh=want_refresh)
    except Exception as err:
        logger.warning("Interview plan preview failed for application %s: %s", app_id, err)
        return api_json(503, {"error": "Could not prepare the interview preview right now. Please try again.", "code": "LLM_QUESTION_FAILED"})
    return api_json(200, cached_payload)


@router.patch("/vendor/applicants/{app_id}")
async def patch_vendor_applicant(
    request: Request,
    app_id: str,
    payload: ApplicantPatchBody = Body(default_factory=ApplicantPatchBody),
) -> Response:
    db = runtime.load_db()
    access = await runtime.require_employer_tenant(request, db)
    org_id = access["tenant"]["organization"]["id"]
    scope = vendor_recruiter_scope(access)
    authorized = await asyncio.to_thread(get_org_application_for_recruiter, db, org_id, app_id, scope)
    if not authorized:
        return api_json(404, {"error": "Applicant not found."})

    new_status_raw = payload.status

    def _mutate_app(latest: dict) -> tuple[bool, dict]:
        if str(latest.get("organizationId") or "") != str(org_id):
            return False, {"notFound": True}
        if str(latest.get("status") or "").lower() == "withdrawn":
            return False, {"withdrawn": True}
        if new_status_raw:
            new_status = str(new_status_raw).strip().lower()
            if new_status not in _APPLICANT_STATUSES:
                return False, {"invalidStatus": True}
            latest["status"] = new_status
            return True, {"statusUpdated": True}
        return False, {"statusUpdated": False}

    res_mut = await mutate_employer_application(db, app_id, _mutate_app)
    if not res_mut.found or not res_mut.record or (res_mut.value or {}).get("notFound"):
        return api_json(404, {"error": "Applicant not found."})
    val = res_mut.value or {}
    if val.get("withdrawn"):
        return api_json(409, {"error": "This candidate withdrew their application."})
    if val.get("invalidStatus"):
        return api_json(400, {"error": "Status must be one of: " + ", ".join(_APPLICANT_STATUSES) + "."})
    app = res_mut.record
    if val.get("statusUpdated"):
        if not runtime._uses_unit_of_work():
            await runtime.save_db(db)
        email = str(app.get("candidateEmail") or "").strip().lower()
        if email:
            job = await asyncio.to_thread(get_org_job, db, org_id, str(app.get("jobId") or ""))
            if job:
                candidate_application = await asyncio.to_thread(record_candidate_job_application, db, email, job, app)
                if persistence_ready(config.database_url):
                    await asyncio.to_thread(
                        db_store.upsert_job_application_record, config.database_url, email, candidate_application
                    )
                if not runtime._uses_unit_of_work():
                    await runtime.save_db(db)
    return api_json(200, {"application": app})


@router.post("/vendor/applicants/{app_id}/interview-invite")
async def create_applicant_interview_invite(
    request: Request,
    app_id: str,
    payload: ApplicantInviteBody = Body(default_factory=ApplicantInviteBody),
) -> Response:
    db = runtime.load_db()
    access = await runtime.require_employer_tenant(request, db)
    require_org_permission(access["tenant"], "canInviteCandidates")
    if not persistence_ready(config.database_url):
        return api_json(503, {"error": "Database required for interview invites."})
    body = payload.model_dump()
    org_id = access["tenant"]["organization"]["id"]
    if not runtime.rate_limit(f"invite-app:{org_id}", 100, 86_400_000):
        return api_json(429, {"error": "Daily interview-invite limit reached for your organization. Try again tomorrow."})
    app = await asyncio.to_thread(get_org_application_for_recruiter, db, org_id, app_id, vendor_recruiter_scope(access))
    if not app:
        return api_json(404, {"error": "Applicant not found."})
    job = await asyncio.to_thread(get_org_job_for_recruiter, db, org_id, app.get("jobId"), vendor_recruiter_scope(access))
    start_raw = body.get("scheduledStart") or body.get("scheduledAt")
    try:
        start = datetime.fromisoformat(str(start_raw).replace("Z", "+00:00"))
    except Exception:
        return api_json(400, {"error": "scheduledStart (ISO datetime) is required."})
    if start.tzinfo is None:
        start = start.replace(tzinfo=UTC)
    try:
        duration = float(body.get("durationMinutes") or 60)
    except (TypeError, ValueError):
        duration = -1.0
    if not math.isfinite(duration) or duration < 15 or duration > 180:
        return api_json(400, {"error": "Duration must be between 15 and 180 minutes."})
    if start.timestamp() <= datetime.now(UTC).timestamp():
        return api_json(400, {"error": "Choose a future interview time."})
    end = invite_join_window_end(start)
    token = new_invite_token()
    invite_url = invite_public_url(token, trusted_request_origin(request))
    context_json = {
        **(await asyncio.to_thread(runtime.build_employer_invite_context, db, app, job)),
        "interviewDurationMinutes": int(duration),
        "joinWindowMinutes": INVITE_JOIN_WINDOW_MINUTES,
    }
    pool = db_store.db_pool(config.database_url)
    invite_name = await asyncio.to_thread(
        candidate_display_name,
        db,
        app.get("candidateEmail"),
        resume_text=(app.get("data") or {}).get("resumeText"),
        given=(app.get("data") or {}).get("candidateName"),
    )
    token, created = await insert_interview_invite_once(
        pool,
        {
            "token": token,
            "organizationId": org_id,
            "applicationId": app.get("id"),
            "jobId": app.get("jobId"),
            "candidateEmail": app.get("candidateEmail"),
            "candidateName": invite_name,
            "jobTitle": (job or {}).get("title") or (app.get("data") or {}).get("jobTitle") or "",
            "scheduledStart": start.isoformat().replace("+00:00", "Z"),
            "scheduledEnd": end.isoformat().replace("+00:00", "Z"),
            "createdByUserId": access["user"].get("id"),
            "contextJson": context_json,
        },
    )
    if not created:
        invite_url = invite_public_url(token, trusted_request_origin(request))
        last = (app.get("data") or {}).get("lastInterviewInvite") or {}
        return api_json(
            200,
            {
                "invite": {
                    "token": token,
                    "inviteUrl": invite_url,
                    "scheduledStart": start.isoformat().replace("+00:00", "Z"),
                    "scheduledEnd": end.isoformat().replace("+00:00", "Z"),
                    "emailSent": bool(last.get("emailSent")) if last.get("token") == token else False,
                    "emailError": None,
                    "smtpConfigured": smtp_configured(),
                    "duplicate": True,
                }
            },
        )
    email_sent = False
    email_error = None
    if smtp_configured():
        try:
            await send_interview_invite_email(
                to=app["candidateEmail"],
                candidateName=invite_name,
                jobTitle=(job or {}).get("title"),
                scheduledStart=start.isoformat().replace("+00:00", "Z"),
                scheduledEnd=end.isoformat().replace("+00:00", "Z"),
                durationMinutes=int(duration),
                inviteUrl=invite_url,
            )
            await asyncio.to_thread(_mark_invite_email_sent, pool, token)
            email_sent = True
        except Exception:
            logger.warning("Interview invite email failed", exc_info=True)
            email_error = MAIL_SEND_FAILED

    invite_meta = {
        "token": token,
        "inviteUrl": invite_url,
        "scheduledStart": start.isoformat().replace("+00:00", "Z"),
        "scheduledEnd": end.isoformat().replace("+00:00", "Z"),
        "emailSent": email_sent,
    }
    await mutate_employer_application(
        db,
        app_id,
        lambda latest: (True, latest.setdefault("data", {}).__setitem__("lastInterviewInvite", invite_meta)),
    )
    if not runtime._uses_unit_of_work():
        app.setdefault("data", {})["lastInterviewInvite"] = invite_meta
        await runtime.save_db(db)
    return api_json(
        201,
        {
            "invite": {
                **invite_meta,
                "emailError": email_error,
                "smtpConfigured": smtp_configured(),
            }
        },
    )


@router.get("/vendor/interview-invites")
async def list_vendor_interview_invites(request: Request) -> Response:
    db = runtime.load_db()
    access = await runtime.require_employer_tenant(request, db)
    if not persistence_ready(config.database_url):
        return api_json(200, {"invites": [], "activeInterviews": [], "smtpConfigured": smtp_configured()})

    org_id = access["tenant"]["organization"]["id"]
    q = request.query_params
    job_id = str(q.get("jobId") or "").strip()[:64] or None
    application_id = str(q.get("applicationId") or "").strip()[:64] or None
    email_q = str(q.get("email") or "").strip().lower()[:254] or None
    scope = vendor_recruiter_scope(access)
    if job_id and not await asyncio.to_thread(get_org_job_for_recruiter, db, org_id, job_id, scope):
        return api_json(404, {"error": "Job not found."})
    pool = db_store.db_pool(config.database_url)
    rows, statuses = await asyncio.to_thread(
        list_org_invites, pool, org_id, job_id=job_id, application_id=application_id, candidate_email=email_q
    )
    now = datetime.now(UTC)
    origin = trusted_request_origin(request)
    active_rows = await asyncio.to_thread(list_active_interviews, pool, org_id, now=now)

    def _filter_visible() -> tuple[list[dict], list[dict]]:
        visible_jobs: dict[str, bool] = {}

        def _job_visible(jid: str | None) -> bool:
            if not jid:
                return True
            if jid not in visible_jobs:
                visible_jobs[jid] = bool(get_org_job_for_recruiter(db, org_id, jid, scope))
            return visible_jobs[jid]

        inv = [
            serialize_invite(r, statuses.get(str(r["token"]), []), now=now, request_origin=origin)
            for r in rows
            if _job_visible(r.get("job_id"))
        ]
        act = [
            a
            for a in active_rows
            if _job_visible(a.get("jobId")) and (not job_id or a.get("jobId") == job_id)
        ]
        return inv, act

    invites, active = await asyncio.to_thread(_filter_visible)
    return api_json(200, {"invites": invites, "activeInterviews": active, "smtpConfigured": smtp_configured()})


@router.post("/vendor/interview-invites/send")
async def send_vendor_interview_invites(
    request: Request,
    payload: OpenInviteSendBody = Body(default_factory=OpenInviteSendBody),
) -> Response:
    db = runtime.load_db()
    access = await runtime.require_employer_tenant(request, db)
    require_org_permission(access["tenant"], "canInviteCandidates")
    if not persistence_ready(config.database_url):
        return api_json(503, {"error": "Database required for interview invites."})
    if not runtime.rate_limit(f"invite-send:{access['user'].get('email')}", 20, 3_600_000):
        return api_json(429, {"error": "Invite limit reached for this hour. Try again later."})
    invite_org_id = access["tenant"]["organization"]["id"]
    body = payload.model_dump()
    raw_people = body.get("candidates")
    if not isinstance(raw_people, list):
        raw_people = [{"email": body.get("email"), "name": body.get("name")}]

    def _resolve_people() -> list[tuple[str, str]]:
        resolved: list[tuple[str, str]] = []
        seen: set[str] = set()
        for item in raw_people[:50]:
            if not isinstance(item, dict):
                continue
            em = str(item.get("email") or "").strip().lower()
            if not re.match(r"^[^\s@]+@[^\s@]+\.[^\s@]+$", em) or em in seen:
                continue
            seen.add(em)
            given_name = str(item.get("name") or "").strip()[:120]
            if _candidate_linked_to_org(db, em, invite_org_id):
                resolved_name = candidate_display_name(db, em, given=given_name)
            else:
                resolved_name = given_name
            resolved.append((em, "" if resolved_name == em else resolved_name))
        return resolved

    people = await asyncio.to_thread(_resolve_people)
    if not people:
        return api_json(400, {"error": "Provide at least one valid candidate email."})
    allowed_people = []
    for person in people:
        if not runtime.rate_limit(f"invite-recipients:{invite_org_id}", _invite_daily_recipient_limit(), 86_400_000):
            break
        allowed_people.append(person)
    if not allowed_people:
        return api_json(429, {"error": "Daily invite limit reached for your organization. Try again tomorrow."})
    skipped_over_limit = [em for em, _ in people[len(allowed_people) :]]
    people = allowed_people
    audit.fire(
        audit.INVITE_CREATED,
        user_id=(access.get("user") or {}).get("id"),
        organization_id=invite_org_id,
        entity_type="interview_invite",
        entity_id="",
        meta={"recipients": [audit.email_fingerprint(em) for em, _ in people], "skipped": len(skipped_over_limit)},
    )
    try:
        days = int(body.get("expiresInDays") or DEFAULT_OPEN_INVITE_DAYS)
    except (TypeError, ValueError):
        days = DEFAULT_OPEN_INVITE_DAYS
    days = max(1, min(30, days))
    org = access["tenant"]["organization"]
    org_id = org["id"]
    job = None
    if body.get("jobId"):
        job = await asyncio.to_thread(get_org_job_for_recruiter, db, org_id, str(body["jobId"]), vendor_recruiter_scope(access))
        if not job:
            return api_json(404, {"error": "Job not found."})
    job_title = re.sub(r"[\r\n<>]+", " ", str(body.get("jobTitle") or (job or {}).get("title") or "AI Interview"))[:160]
    now = datetime.now(UTC)
    start = now - timedelta(minutes=1)
    end = now + timedelta(days=days)
    pool = db_store.db_pool(config.database_url)
    results = []
    for em, nm in people:
        token = new_invite_token()
        invite_url = invite_public_url(token, trusted_request_origin(request))
        seeker_ctx = await asyncio.to_thread(runtime.build_job_seeker_invite_context, db, em, body)
        context_json = {
            **seeker_ctx,
            "source": "employer",
            "jobDescription": str((job or {}).get("jobDescription") or body.get("jobDescription") or "")[:80000],
            "roleTrack": (job or {}).get("roleTrack") or body.get("roleTrack") or "",
            "experienceLevel": (job or {}).get("experienceLevel") or body.get("experienceLevel") or "",
            "primarySkills": (job or {}).get("requiredSkills") or body.get("primarySkills") or [],
            "jobTitle": job_title,
            "interviewDurationMinutes": 20,
            "openInvite": True,
        }
        await insert_interview_invite(
            pool,
            {
                "token": token,
                "organizationId": org_id,
                "jobId": (job or {}).get("id"),
                "candidateEmail": em,
                "candidateName": nm,
                "jobTitle": job_title,
                "scheduledStart": start.isoformat().replace("+00:00", "Z"),
                "scheduledEnd": end.isoformat().replace("+00:00", "Z"),
                "createdByUserId": access["user"].get("id"),
                "contextJson": context_json,
            },
        )
        sent = False
        err_text = None
        if smtp_configured():
            try:
                await send_interview_invite_email(
                    to=em,
                    candidateName=nm,
                    jobTitle=job_title,
                    company=org.get("name") or org.get("companyName") or "",
                    scheduledStart=start.isoformat().replace("+00:00", "Z"),
                    scheduledEnd=end.isoformat().replace("+00:00", "Z"),
                    durationMinutes=20,
                    inviteUrl=invite_url,
                    openInvite=True,
                )
                await asyncio.to_thread(_mark_invite_email_sent, pool, token)
                sent = True
            except Exception:
                logger.warning("Open invite email failed", exc_info=True)
                err_text = MAIL_SEND_FAILED
        else:
            err_text = "Email is not configured on the server. Share the link manually."
        results.append({"email": em, "name": nm, "inviteUrl": invite_url, "emailSent": sent, "emailError": err_text})
    return api_json(
        201,
        {
            "ok": True,
            "expiresAt": end.isoformat().replace("+00:00", "Z"),
            "smtpConfigured": smtp_configured(),
            "invites": results,
            "skippedOverDailyLimit": skipped_over_limit,
        },
    )


@router.get("/vendor/candidate-documents/recording")
async def get_vendor_candidate_recording(request: Request) -> Response:
    db = runtime.load_db()
    access = await runtime.require_employer_tenant(request, db)
    require_org_permission(access["tenant"], "canViewReports")
    candidate_email = str(request.query_params.get("email") or "").strip()
    session_id = str(request.query_params.get("sessionId") or request.query_params.get("interviewId") or "").strip()
    org_id = access["tenant"]["organization"]["id"]
    scope = vendor_recruiter_scope(access)
    try:
        await asyncio.to_thread(assert_vendor_may_view_candidate_documents, db, org_id, candidate_email, scope)
        pool = db_store.db_pool(config.database_url)
        signed = await rec_store.resolve_employer_candidate_recording_playback(
            pool=pool,
            db=db,
            organizationId=org_id,
            candidateEmail=candidate_email,
            interviewId=session_id or None,
            recruiterScope=scope,
        )
        audit.fire(
            audit.RECORDING_VIEWED,
            user_id=(access.get("user") or {}).get("id"),
            organization_id=org_id,
            entity_type="interview",
            entity_id=str(signed.get("interviewId") or session_id or ""),
            meta={"candidate_fp": audit.email_fingerprint(candidate_email)},
        )
        return api_json(
            200,
            {
                "playbackUrl": signed["url"],
                "viewUrl": signed["url"],
                "downloadUrl": signed["url"],
                "expiresInSeconds": signed["expiresInSeconds"],
                "contentType": signed["contentType"],
                "filename": signed.get("filename"),
                "sessionId": signed.get("interviewId"),
                "candidateEmail": candidate_email.lower(),
                "durationSeconds": signed.get("durationSeconds"),
                "fileSizeBytes": signed.get("fileSizeBytes"),
            },
        )
    except rec_store.StorageError as err:
        return api_json(err.status, {"error": safe_error_message(err, err.status, "Recording unavailable.")})
    except ValueError as err:
        status = getattr(err, "status", 404)
        return api_json(status, {"error": safe_error_message(err, status, "Recording not found.")})


@router.get("/vendor/candidate-documents/report")
async def get_vendor_candidate_report(request: Request) -> Response:
    db = runtime.load_db()
    access = await runtime.require_employer_tenant(request, db)
    require_org_permission(access["tenant"], "canViewReports")
    candidate_email = str(request.query_params.get("email") or "").strip()
    org_id = access["tenant"]["organization"]["id"]
    scope = vendor_recruiter_scope(access)
    try:
        await asyncio.to_thread(assert_vendor_may_view_candidate_documents, db, org_id, candidate_email, scope)
        pool = db_store.db_pool(config.database_url)
        signed = await art_store.resolve_candidate_interview_report_download(pool=pool, candidateEmail=candidate_email, inline=True)
        return api_json(
            200,
            {
                "viewUrl": signed["url"],
                "downloadUrl": signed["url"],
                "expiresInSeconds": signed["expiresInSeconds"],
                "contentType": signed["contentType"],
                "filename": signed.get("filename"),
                "sessionId": signed.get("sessionId"),
            },
        )
    except art_store.ArtifactStorageError as err:
        return api_json(err.status, {"error": safe_error_message(err, err.status, "Report unavailable.")})
    except ValueError as err:
        status = getattr(err, "status", 404)
        return api_json(status, {"error": safe_error_message(err, status, "Report not found.")})


@router.get("/vendor/interview-review")
async def get_vendor_interview_review(request: Request) -> Response:
    db = runtime.load_db()
    access = await runtime.require_employer_tenant(request, db)
    require_org_permission(access["tenant"], "canViewReports")
    user = access["user"]
    tenant = access["tenant"]
    if user.get("status") == "disabled" or tenant["organization"].get("status") != "active":
        return api_json(403, {"error": "Reviewer access required."})
    if (tenant.get("membership") or {}).get("role") not in ("owner", "admin", "recruiter"):
        return api_json(403, {"error": "Reviewer access required."})
    session_id = str(request.query_params.get("sessionId") or "").strip()
    candidate_email = str(request.query_params.get("email") or "").strip().lower()
    if not session_id or not candidate_email:
        return api_json(400, {"error": "sessionId and email are required."})
    org_id = tenant["organization"]["id"]
    scope = vendor_recruiter_scope(access)
    try:
        await asyncio.to_thread(assert_vendor_may_view_candidate_documents, db, org_id, candidate_email, scope)
    except ValueError as err:
        status = getattr(err, "status", 404)
        return api_json(status, {"error": safe_error_message(err, status, "Candidate not found.")})
    session = await asyncio.to_thread(lambda: (db.get("interviewSessions") or {}).get(session_id))
    if not session and persistence_ready(config.database_url):
        pool = db_store.db_pool(config.database_url)
        row = await asyncio.to_thread(_load_session_row, pool, session_id)
        if row:
            session = row_value(row, "data", 1) or {}
            session.setdefault("email", row_value(row, "email", 0))
            await asyncio.to_thread(lambda: db.setdefault("interviewSessions", {}).__setitem__(session_id, session))
    if not session or not vendor_may_view_interview_session(session, org_id, candidate_email):
        return api_json(404, {"error": "Interview not found for this candidate."})
    video_url = None
    recording_status = "No recording available"
    recording_duration_sec = None
    if persistence_ready(config.database_url) and s3_storage_configured():
        try:
            pool = db_store.db_pool(config.database_url)
            signed = await rec_store.resolve_employer_candidate_recording_playback(
                pool=pool,
                db=db,
                organizationId=org_id,
                candidateEmail=candidate_email,
                interviewId=session_id,
                recruiterScope=scope,
            )
            video_url = signed["url"]
            recording_duration_sec = signed.get("durationSeconds")
            recording_status = "Recording available"
            audit.fire(
                audit.RECORDING_VIEWED,
                user_id=(access.get("user") or {}).get("id"),
                organization_id=org_id,
                entity_type="interview",
                entity_id=str(session_id or ""),
                meta={"candidate_fp": audit.email_fingerprint(candidate_email)},
            )
        except Exception:
            logger.warning("Failed to resolve interview review recording for session %s", session_id, exc_info=True)
    stored = await asyncio.to_thread(lambda: (db.get("interviews") or {}).get(candidate_email))
    result_integrity = (session.get("result") or {}).get("integrity") or {}
    proctoring = result_integrity.get("proctoring") or (stored or {}).get("integrity", {}).get("proctoring")
    result_logs = result_integrity.get("logs") if isinstance(result_integrity.get("logs"), list) else []
    return api_json(
        200,
        {
            "events": timeline_events(combine_review_logs(session.get("reviewEvents"), result_logs)),
            "recordingDurationSec": recording_duration_sec,
            "interviewDurationSec": _session_duration_sec(session),
            "proctoring": proctoring,
            "videoUrl": video_url,
            "recordingStatus": recording_status,
            "sessionId": session_id,
            "candidateEmail": candidate_email,
        },
    )
