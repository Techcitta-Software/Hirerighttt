"""Jobs board, public job links, job applications, and candidate job alerts."""

from __future__ import annotations

import asyncio
from typing import Any

from fastapi import APIRouter, Body, Request
from fastapi.responses import Response

from app.db import store as db_store
from app.db.finders import find_employer_app_for, find_user
from app.db.persistence import persistence_ready
from app.db.talent_index import grant_organization_talent_access
from app.db.uow import UnitOfWork
from app.node_config import config
from app.routes._common import (
    ApiJsonRoute,
    AuthEmail,
    api_json,
    api_json_etag,
    ats_from_application,
    int_param,
)
from app.routes.schemas import PublicJobApplyBody
from app.server import background, runtime
from app.services.candidate_name import candidate_display_name
from app.services.vendor import ai_evaluation as ai_eval
from app.services.vendor.alerts import list_candidate_job_alerts, queue_employer_application_alert
from app.services.vendor.candidate_applications import record_candidate_job_application
from app.services.vendor.job_role_match import apply_candidate_job_scope
from app.services.vendor.jobs import (
    attach_candidate_report_to_application,
    closed_job_response_body,
    create_job_application,
    find_job_by_code_any_status,
    list_open_jobs,
    public_job_list_payload,
    public_job_payload,
    resolve_public_job,
)

router = APIRouter(route_class=ApiJsonRoute)


@router.get("/candidate/job-alerts")
async def get_candidate_job_alerts(email: str = AuthEmail) -> Response:
    db = runtime.load_db()
    user = await asyncio.to_thread(find_user, db, email=email)
    if user and user.get("role") == "employer":
        return api_json(403, {"error": "Candidates only."})
    alerts = await asyncio.to_thread(list_candidate_job_alerts, db, email)
    return api_json(200, {"alerts": alerts})


@router.get("/jobs")
async def list_jobs(request: Request, email: str = AuthEmail) -> Response:
    db = runtime.load_db()
    params = request.query_params
    summary = params.get("summary") == "1"
    scope = "all" if params.get("scope") == "all" else "matched"
    mapper = public_job_list_payload if summary else public_job_payload
    use_slim = summary and isinstance(db, UnitOfWork) and persistence_ready(config.database_url)

    def _scoped_jobs() -> dict[str, Any]:
        if use_slim:
            open_jobs = [
                j for j in db_store.open_job_summaries(config.database_url) if str(j.get("title") or "").strip()
            ]
        else:
            if persistence_ready(config.database_url):
                db_store.sync_open_jobs_from_database(config.database_url, db)
            open_jobs = list_open_jobs(db)
        return apply_candidate_job_scope(db, email, open_jobs, scope)

    scoped = await asyncio.to_thread(_scoped_jobs)
    open_jobs = scoped["jobs"]
    meta = scoped["meta"]
    limit_raw = params.get("limit")
    if limit_raw:
        safe_limit = int_param(limit_raw, 4, lo=1, hi=50)
        safe_offset = int_param(params.get("offset"), 0, lo=0, hi=1_000_000)
        page = open_jobs[safe_offset : safe_offset + safe_limit]
        return api_json_etag(
            request,
            {
                "jobs": [mapper(j) for j in page],
                "total": len(open_jobs),
                "limit": safe_limit,
                "offset": safe_offset,
                **meta,
            },
        )
    jobs = [mapper(j) for j in open_jobs]
    return api_json_etag(request, {"jobs": jobs, "total": len(jobs), **meta})


async def _public_job_detail(code: str, company_slug: str | None = None) -> Response:
    if not code:
        return api_json(404, {"error": "Job link not found or expired."})
    db = runtime.load_db()
    job = await resolve_public_job(db, config.database_url, code, company_slug)
    if not job:
        stale = await asyncio.to_thread(find_job_by_code_any_status, db, code, config.database_url)
        if stale:
            return api_json(410, closed_job_response_body(stale))
        return api_json(404, {"error": "Job link not found or expired."})
    return api_json(200, {"job": public_job_payload(job)})


async def _apply_to_public_job(
    request: Request,
    code: str,
    company_slug: str | None,
    payload: PublicJobApplyBody,
) -> Response:
    body = payload.model_dump()
    db = runtime.load_db()
    if persistence_ready(config.database_url):
        await asyncio.to_thread(db_store.sync_open_jobs_from_database, config.database_url, db)
    job = await resolve_public_job(db, config.database_url, code, company_slug)
    if not job:
        stale = await asyncio.to_thread(find_job_by_code_any_status, db, code, config.database_url)
        if stale:
            return api_json(410, closed_job_response_body(stale))
        return api_json(404, {"error": "Job link not found or expired."})
    session_email = await runtime.require_auth_email(request)
    body_email = str(body.get("candidateEmail") or "").strip().lower()
    if body_email and body_email != session_email:
        return api_json(403, {"error": "Application email must match your signed-in candidate account."})
    u = await asyncio.to_thread(find_user, db, email=session_email)
    if u and u.get("role") == "employer":
        return api_json(
            403,
            {
                "error": "Employer (vendor) accounts cannot apply to jobs as candidates. Sign out and use a candidate account with its own email and phone.",
            },
        )
    already = await asyncio.to_thread(find_employer_app_for, db, job.get("id"), session_email)
    if already:
        return api_json(
            200,
            {
                "applicationId": already.get("id"),
                "alreadyApplied": True,
                "job": public_job_payload(job),
                "ats": ats_from_application(already),
                "organizationId": job.get("organizationId"),
            },
        )
    if not runtime.rate_limit(f"job-apply:{session_email}", 10, 3_600_000):
        return api_json(429, {"error": "You have applied to many jobs in the last hour. Please try again later."})
    resume_text = str(body.get("resumeText") or "")
    if len(resume_text.strip()) < 30 or len(resume_text) > 100000:
        return api_json(400, {"error": "Upload a readable resume before applying (30–100,000 characters)."})
    ats_evaluation = await ai_eval.evaluate_resume_against_jd(
        resume_text=resume_text,
        job_description=job.get("jobDescription") or "",
        required_skills=job.get("requiredSkills") or [],
        role_title=job.get("roleTrack"),
    )

    def _create_application_records() -> tuple[dict, dict, bool, dict]:
        profile = (db.get("profiles") or {}).get(session_email) or {}
        created_pack = create_job_application(
            db,
            job,
            {
                "candidateName": candidate_display_name(
                    db,
                    session_email,
                    resume_text=resume_text,
                    given=profile.get("fullName") or body.get("candidateName") or profile.get("name"),
                    account_name=(u or {}).get("name"),
                ),
                "candidatePhone": body.get("candidatePhone") or profile.get("contactPhone") or (u or {}).get("phone"),
                "candidateRole": body.get("candidateRole") or profile.get("currentRole") or "",
                "experienceYears": body.get("experienceYears") or profile.get("totalExperience") or "",
                "resumeName": body.get("resumeName") or profile.get("resumeName") or "HireRighttt profile",
                "resumeText": resume_text,
                "candidateEmail": session_email,
                "candidateUserId": (u or {}).get("id"),
                "atsEvaluation": ats_evaluation,
                "source": body.get("source"),
            },
        )
        application = created_pack["application"]
        created = created_pack["created"]
        attach_candidate_report_to_application(
            db,
            application,
            session_email,
            {
                "candidateRole": body.get("candidateRole") or profile.get("currentRole") or "",
                "attachInterviewReport": body.get("attachInterviewReport") is not False,
                "interview": (db.get("interviews") or {}).get(session_email),
            },
        )
        if created:
            queue_employer_application_alert(db, job, application, True)
        candidate_application = record_candidate_job_application(
            db,
            session_email,
            job,
            application,
            {"match": body.get("match")},
        )
        return created_pack, application, created, candidate_application

    created_pack, application, created, candidate_application = await asyncio.to_thread(_create_application_records)
    if persistence_ready(config.database_url):
        import psycopg

        try:
            await asyncio.to_thread(db_store.upsert_employer_application_record, config.database_url, application)
        except psycopg.errors.UniqueViolation:
            def _existing_row() -> tuple[str | None, dict | None]:
                with db_store.db_pool(config.database_url).connection() as conn:
                    row = conn.execute(
                        "SELECT id, data FROM employer_applications WHERE job_id = %s AND lower(candidate_email) = %s",
                        (job["id"], session_email),
                    ).fetchone()
                if isinstance(row, dict):
                    return row.get("id"), row.get("data") if isinstance(row.get("data"), dict) else None
                if row:
                    return row[0], row[1] if len(row) > 1 and isinstance(row[1], dict) else None
                return None, None

            existing_id, existing_data = await asyncio.to_thread(_existing_row)
            return api_json(
                200,
                {
                    "applicationId": existing_id,
                    "alreadyApplied": True,
                    "job": public_job_payload(job),
                    "ats": ats_from_application({"data": existing_data} if existing_data else None),
                    "organizationId": job["organizationId"],
                },
            )
        await asyncio.to_thread(
            db_store.upsert_job_application_record, config.database_url, session_email, candidate_application
        )
    await runtime.save_db(db)
    if (u or {}).get("id") and persistence_ready(config.database_url):
        background.spawn(
            grant_organization_talent_access(config.database_url, job["organizationId"], u["id"], "application"),
            "grant-talent-access",
        )
    ats = created_pack.get("ats") or {
        "atsScore": application["data"].get("atsScore"),
        "jdMatchScore": application["data"].get("jdMatchScore"),
        "primarySkills": application["data"].get("primarySkills"),
        "matchedSkills": application["data"].get("matchedSkills"),
        "missingSkills": application["data"].get("missingSkills"),
        "strengths": application["data"].get("atsStrengths"),
        "gaps": application["data"].get("atsGaps"),
        "summary": application["data"].get("atsSummary"),
        "aiEnhanced": application["data"].get("aiEnhancedAts"),
    }
    return api_json(
        201 if created else 200,
        {
            "applicationId": application["id"],
            "candidateApplication": candidate_application,
            "job": public_job_payload(job),
            "ats": ats,
            "organizationId": job["organizationId"],
        },
    )


@router.post("/jobs/public/{company_slug}/{code}/apply")
async def apply_public_job_with_company(
    request: Request,
    company_slug: str,
    code: str,
    payload: PublicJobApplyBody = Body(default_factory=PublicJobApplyBody),
) -> Response:
    return await _apply_to_public_job(request, code, company_slug, payload)


@router.post("/jobs/public/{code}/apply")
async def apply_public_job(
    request: Request,
    code: str,
    payload: PublicJobApplyBody = Body(default_factory=PublicJobApplyBody),
) -> Response:
    return await _apply_to_public_job(request, code, None, payload)


@router.get("/jobs/public/{company_slug}/{code}")
async def get_public_job_with_company(company_slug: str, code: str) -> Response:
    return await _public_job_detail(code, company_slug)


@router.get("/jobs/public/{code}")
async def get_public_job(code: str) -> Response:
    return await _public_job_detail(code, None)
