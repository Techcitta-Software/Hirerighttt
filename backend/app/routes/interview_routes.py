"""Interview lifecycle, scoring, integrity, recordings, artifacts, and invite lookup routes."""

from __future__ import annotations

import asyncio
import logging
import math
import secrets
from datetime import UTC, datetime, timedelta
from typing import Any

from fastapi import APIRouter, Body, Request
from fastapi.responses import RedirectResponse, Response

from app.assessment.personalized import handle_personalized, wants_personalized
from app.db import store as db_store
from app.db.finders import (
    find_employer_app,
    find_employer_app_for,
    find_job,
    find_user,
    memberships_for_user,
    session_items_for_email,
)
from app.db.persistence import persistence_ready
from app.db.talent_index import grant_organization_talent_access, upsert_candidate_talent
from app.db.uow import UnitOfWork
from app.node_config import config
from app.proctoring.strip_proctoring import strip_interview_result_for_candidate
from app.routes._common import (
    ApiJsonRoute,
    AuthEmail,
    api_json,
    api_json_etag,
    int_param,
    is_open_vendor_job,
    require_org_permission,
    safe_error_message,
)
from app.routes.schedule_routes import reschedule_refusal
from app.routes.schemas import (
    ArtifactReportBody,
    FlexibleBody,
    InterviewAnswerBody,
    InterviewConfirmationBody,
    InterviewIntegrityBody,
    InterviewNextBody,
    InterviewReviewEventPatchBody,
    InterviewScoreBody,
    InterviewSessionIdBody,
    InterviewStartBody,
    RecordingCompleteBody,
    RecordingUploadUrlBody,
)
from app.server import background, runtime
from app.services import interview_api as ia
from app.services import interview_session_lifecycle as ivlife
from app.services import interviewer_persona as persona_mod
from app.services import retake_payments
from app.services.answer_quality import normalize_answer_text
from app.services.candidate_name import candidate_display_name
from app.services.interview_consent import parse_interview_consent
from app.services.interview_integrity import (
    authoritative_answers,
    invite_attempt_used,
    merge_server_integrity,
    session_is_stale,
)
from app.services.interview_invites import (
    INVITE_JOIN_WINDOW_MINUTES,
    build_interview_invite_email,
    get_interview_invite_by_token,
    insert_interview_invite,
    invite_access_state,
    invite_join_window_end,
    invite_public_url,
    new_invite_token,
    parse_invite_context,
    trusted_request_origin,
    validate_invite_start,
)
from app.services.interview_jd_plan import JD_INTERVIEW_DURATION_MINUTES, is_jd_first_interview
from app.services.interview_llm_questions import InterviewLlmQuestionError
from app.services.interview_question_model import career_role_label, classify_question_model
from app.services.interview_session_atomic import mutate_interview_session, read_fresh_interview_session
from app.services.mail_service import send_mail, smtp_configured
from app.services.proctoring.persist_flags import persist_proctoring_flags
from app.services.proctoring.review_events import merge_review_events
from app.services.proctoring.score_penalty import (
    apply_face_deviation_penalty_to_result,
    count_face_proctor_deviations,
)
from app.services.storage import interview_artifact_storage as art_store
from app.services.storage import interview_recording_storage as rec_store
from app.services.storage.s3_storage import s3_storage_configured
from app.services.vendor.alerts import queue_employer_application_alert
from app.services.vendor.ats_score import extract_primary_skills_from_jd
from app.services.vendor.candidate_applications import record_candidate_job_application
from app.services.vendor.jobs import (
    attach_candidate_report_to_application,
    create_job_application,
    get_org_application,
    get_org_job,
    update_application_interview,
)

logger = logging.getLogger("hireright.interview")
router = APIRouter(route_class=ApiJsonRoute)

_ENDED_STATUSES = (ivlife.STATUS_EXPIRED, ivlife.STATUS_ABANDONED)
MAIL_SEND_FAILED = "The email could not be sent. Share the link manually."


def _retake_required_response() -> Response:
    return api_json(
        402,
        {
            "error": f"You have used your free interview. A retake costs ₹{retake_payments.retake_price_inr()}.",
            "code": "RETAKE_PAYMENT_REQUIRED",
            "priceInr": retake_payments.retake_price_inr(),
            "paymentsConfigured": retake_payments.payments_configured(),
        },
    )


def _session_ended_response(session: dict) -> Response:
    if session.get("status") == ivlife.STATUS_ABANDONED:
        return api_json(
            410,
            {
                "error": "This interview was left unfinished for too long and has ended. Please start a new interview.",
                "code": "SESSION_ABANDONED",
            },
        )
    return api_json(
        410,
        {"error": "This interview session has expired. Please start a new interview.", "code": "SESSION_EXPIRED"},
    )


def _is_fallback_question(question: object) -> bool:
    return isinstance(question, dict) and bool(question.get("fallback"))


def _session_start_payload(
    session_id: str, session: dict, *, resumed: bool = False, previous: dict | None = None
) -> dict:
    questions = session.get("questions") or []
    state = ivlife.resume_state(session) if resumed else None
    index = state["questionIndex"] if state else 0
    sa = session.get("skillAnalysis")
    llm_questions = any(not _is_fallback_question(q) for q in questions)
    payload: dict[str, Any] = {
        "sessionId": session_id,
        "agent": session.get("agent"),
        "persona": persona_mod.public_persona(persona_mod.session_persona(session)),
        "adaptive": True,
        "llm": llm_questions,
        "fallbackCount": sum(1 for q in questions if _is_fallback_question(q)),
        "total": session.get("totalTurns"),
        "questionIndex": index,
        "question": questions[index] if 0 <= index < len(questions) else (questions[-1] if questions else None),
        "questions": questions,
        "varietySeed": session.get("varietySeed"),
        "jdFirst": bool(session.get("jdFirst")),
        "durationMinutes": session.get("durationMinutes"),
        "profileDigest": session.get("context"),
        "questionMode": session.get("questionMode"),
        "skillAnalysis": (
            {k: sa.get(k) for k in ("jdSkills", "matchedSkills", "missingSkills", "atsScore", "jdMatchScore")}
            if isinstance(sa, dict)
            else None
        ),
        "job": session.get("jobSummary"),
        "applicationId": session.get("applicationId"),
        "status": session.get("status"),
        "resumed": bool(resumed),
    }
    if state:
        payload.update(state)
    if previous:
        payload["previousAttempt"] = previous
    return payload


async def _resolve_vendor_job_for_interview(db: dict, body: dict, email: str) -> dict:
    if body.get("applicationId"):
        app = await asyncio.to_thread(find_employer_app, db, str(body["applicationId"]))
        if not app:
            return {"error": {"status": 404, "message": "Application not found."}}
        if str(app.get("candidateEmail") or "").lower() != str(email or "").lower():
            return {"error": {"status": 403, "message": "This application does not belong to your account."}}
        job = await asyncio.to_thread(get_org_job, db, app["organizationId"], app["jobId"])
        if not job and persistence_ready(config.database_url):
            await asyncio.to_thread(db_store.sync_open_jobs_from_database, config.database_url, db)
            job = await asyncio.to_thread(get_org_job, db, app["organizationId"], app["jobId"])
        if not job:
            return {"error": {"status": 404, "message": "Job not found for this application."}}
        return {"job": job, "application": app}
    if body.get("jobId"):
        job = await asyncio.to_thread(find_job, db, str(body["jobId"]))
        if not job and persistence_ready(config.database_url):
            await asyncio.to_thread(db_store.sync_open_jobs_from_database, config.database_url, db)
            job = await asyncio.to_thread(find_job, db, str(body["jobId"]))
        if not job or not is_open_vendor_job(job):
            return {"error": {"status": 404, "message": "Job not found or not open."}}
        return {"job": job, "application": None}
    return {"job": None, "application": None}


async def _link_invite_application(db: dict, invite: dict, email: str) -> dict | None:
    job_id = str(invite.get("job_id") or "")
    org_id = str(invite.get("organization_id") or "")
    if not job_id or not org_id:
        return None
    job = await asyncio.to_thread(get_org_job, db, org_id, job_id)
    if not job and persistence_ready(config.database_url):
        await asyncio.to_thread(db_store.sync_open_jobs_from_database, config.database_url, db)
        job = await asyncio.to_thread(get_org_job, db, org_id, job_id)
    if not job:
        return None
    existing = await asyncio.to_thread(find_employer_app_for, db, job_id, email)
    if existing:
        return existing if str(existing.get("organizationId") or "") == org_id else None

    def _build() -> tuple[dict, dict, dict | None] | None:
        account = find_user(db, email=email)
        profile = (db.get("profiles") or {}).get(email) or {}
        try:
            pack = create_job_application(
                db,
                job,
                {
                    "candidateName": candidate_display_name(
                        db,
                        email,
                        resume_text=profile.get("resumeText"),
                        given=profile.get("fullName") or invite.get("candidate_name"),
                        account_name=(account or {}).get("name"),
                    ),
                    "candidatePhone": profile.get("contactPhone") or (account or {}).get("phone"),
                    "candidateRole": profile.get("currentRole") or "",
                    "experienceYears": profile.get("totalExperience") or "",
                    "resumeName": profile.get("resumeName") or "HireRighttt profile",
                    "resumeText": str(profile.get("resumeText") or ""),
                    "candidateEmail": email,
                    "candidateUserId": (account or {}).get("id"),
                    "source": "invite",
                },
            )
        except ValueError:
            return None
        application = pack["application"]
        attach_candidate_report_to_application(db, application, email, {"attachInterviewReport": False})
        if pack.get("created"):
            queue_employer_application_alert(db, job, application, True)
        candidate_application = record_candidate_job_application(db, email, job, application, {})
        return application, candidate_application, account

    built = await asyncio.to_thread(_build)
    if built is None:
        return None
    application, candidate_application, account = built
    if persistence_ready(config.database_url):
        import psycopg

        try:
            await asyncio.to_thread(db_store.upsert_employer_application_record, config.database_url, application)
            await asyncio.to_thread(
                db_store.upsert_job_application_record, config.database_url, email, candidate_application
            )
        except psycopg.errors.UniqueViolation:
            if isinstance(db, UnitOfWork):
                await asyncio.to_thread(db.list("employerApplications").remove_obj, application)
            else:
                db["employerApplications"] = [a for a in db.get("employerApplications") or [] if a is not application]
            return await asyncio.to_thread(find_employer_app_for, db, job_id, email)
        if (account or {}).get("id"):
            background.spawn(
                grant_organization_talent_access(config.database_url, org_id, account["id"], "invite"),
                "grant-talent-access",
            )
    return application


async def _activate_interview_session(session: dict, session_id: str, email: str) -> Response | None:
    status = session.get("status")
    if status in (ivlife.STATUS_ACTIVE, "completed"):
        return None
    if status in _ENDED_STATUSES:
        return _session_ended_response(session)
    if status != ivlife.STATUS_PENDING:
        return None
    if ivlife.pending_expired(session):
        session["status"] = ivlife.STATUS_EXPIRED
        return _session_ended_response(session)
    if session.get("careerInterview") and persistence_ready(config.database_url):
        from psycopg.rows import dict_row

        def _take_slot() -> str | None:
            with db_store.db_pool(config.database_url).connection() as conn:
                conn.row_factory = dict_row
                retake_payments.lock_session_billing(conn, session_id)
                already = retake_payments.session_billing(conn, session_id)
                if already:
                    conn.commit()
                    return already
                state = retake_payments.retake_status(conn, email)
                if state.get("freeInterviewAvailable") and retake_payments.claim_free_interview(conn, email, session_id):
                    conn.commit()
                    return "free"
                if retake_payments.consume_credit_for_start(conn, email, session_id):
                    conn.commit()
                    return "credit"
                conn.commit()
                return None

        taken = await asyncio.to_thread(_take_slot)
        if not taken:
            return _retake_required_response()
        session["billing"] = taken
    ivlife.mark_entered(session)
    return None


async def _candidate_booking(db: dict, email: str, user: dict | None) -> dict | None:
    if not persistence_ready(config.database_url) or not (user or {}).get("id"):
        return None
    pool = db_store.db_pool(config.database_url)

    def _load() -> list[dict]:
        from psycopg.rows import dict_row

        with pool.connection() as conn:
            conn.row_factory = dict_row
            return conn.execute(
                """SELECT token, job_id, application_id, job_title, scheduled_start, scheduled_end
                     FROM interview_invites
                    WHERE lower(candidate_email) = lower(%s) AND created_by_user_id = %s AND scheduled_end > NOW()
                    ORDER BY scheduled_start ASC LIMIT 5""",
                (email, user["id"]),
            ).fetchall()

    try:
        rows = await asyncio.to_thread(_load)
    except Exception:
        logger.warning("Could not load interview bookings", exc_info=True)
        return None
    for row in rows:
        token = str(row.get("token") or "")
        if not token or await asyncio.to_thread(invite_attempt_used, db, token):
            continue
        state = invite_access_state(row)
        if state.get("status") not in ("too_early", "open"):
            continue
        return {
            "token": token,
            "jobId": row.get("job_id"),
            "applicationId": row.get("application_id"),
            "jobTitle": row.get("job_title") or "AI Interview",
            "scheduledStart": state["scheduledStart"].isoformat().replace("+00:00", "Z"),
            "scheduledEnd": state["scheduledEnd"].isoformat().replace("+00:00", "Z"),
            "status": state["status"],
            "inviteUrl": invite_public_url(token, None),
        }
    return None


def _invite_reminder_info(row: dict) -> dict | None:
    from app.services.vendor.invite_status import reminder_info

    try:
        return reminder_info(row)
    except Exception:
        logger.warning("Failed to format invite reminder info", exc_info=True)
        return None


def _mark_invite_email_sent(pool: Any, token: str) -> None:
    with pool.connection() as conn:
        conn.execute("UPDATE interview_invites SET email_sent_at = NOW() WHERE token = %s", (token,))
        conn.commit()


@router.get("/interview/session/{session_id}")
async def get_personalized_interview_session(request: Request, session_id: str, email: str = AuthEmail) -> Response:
    if not wants_personalized(request.url.path, "GET", {}):
        return api_json(404, {"error": "Not found"})
    payload = await handle_personalized(request.url.path, "GET", email, {})
    return api_json(200, payload)


@router.post("/interview/start")
async def start_interview(
    request: Request,
    payload: InterviewStartBody = Body(default_factory=InterviewStartBody),
    email: str = AuthEmail,
) -> Response:
    body = payload.model_dump()
    if wants_personalized(request.url.path, "POST", body):
        return api_json(200, await handle_personalized(request.url.path, "POST", email, body))
    if not runtime.rate_limit(f"ivstart:{email}", 12):
        return api_json(429, {"error": "Interview start rate limited. Wait a minute."})
    consent_record = parse_interview_consent(body.get("consent"), runtime.client_ip(request))
    if not consent_record:
        return api_json(
            400,
            {
                "error": "Please agree to the recording, face tracking and AI scoring notice before starting.",
                "code": "CONSENT_REQUIRED",
            },
        )
    invite_token = ""
    invite: dict | None = None
    db = runtime.load_db()
    if body.get("inviteToken") and persistence_ready(config.database_url):
        pool = db_store.db_pool(config.database_url)
        invite = await get_interview_invite_by_token(pool, str(body["inviteToken"]))
        access = validate_invite_start(invite, email)
        if not access.get("ok"):
            return api_json(access["status"], {"error": access["error"], "code": "INVITE_ACCESS_DENIED"})
        from app.services import email_verification as ev

        if ev.verification_enforced() and not await asyncio.to_thread(
            ev.is_email_verified, config.database_url, email
        ):
            return api_json(
                403,
                {
                    "error": "Confirm your email address to use this invitation. We can send you a link.",
                    "code": "EMAIL_NOT_VERIFIED",
                },
            )
        invite_token = str(body["inviteToken"])
        if await asyncio.to_thread(invite_attempt_used, db, invite_token):
            return api_json(
                409,
                {"error": "You have already completed the interview for this invitation.", "code": "INVITE_ALREADY_USED"},
            )
    if invite_token:
        linked_app_id = invite.get("application_id") if invite else None
        if not linked_app_id and invite and invite.get("job_id"):
            linked = await _link_invite_application(db, invite, email)
            linked_app_id = (linked or {}).get("id")
        if linked_app_id:
            body["applicationId"] = linked_app_id
            body.pop("jobId", None)
    profile = await asyncio.to_thread(runtime.merge_interview_profile, db, email, body.get("profile"))
    qmodel = classify_question_model(profile if isinstance(profile, dict) else {})
    account = await asyncio.to_thread(find_user, db, email=email)
    digest = ia.summarize_profile(profile, account.get("name") if account else None)
    vendor_resolved = await _resolve_vendor_job_for_interview(db, body, email)
    if vendor_resolved.get("error"):
        err = vendor_resolved["error"]
        return api_json(err["status"], {"error": err["message"]})
    if vendor_resolved.get("job") and not vendor_resolved.get("application") and not invite_token:
        own_app = await asyncio.to_thread(find_employer_app_for, db, vendor_resolved["job"].get("id"), email)
        if own_app:
            vendor_resolved["application"] = own_app
    is_job = retake_payments.verified_job_interview(
        application=vendor_resolved.get("application"), invite_token=invite_token or None
    )
    app_resume_text = ((vendor_resolved.get("application") or {}).get("data") or {}).get("resumeText") or ""
    invite_ctx_resume = ""
    if invite_token and invite:
        invite_ctx_resume = parse_invite_context(invite).get("resumeText") or ""
    effective_resume_text = str(
        (profile.get("resumeText") if isinstance(profile, dict) else "")
        or app_resume_text
        or invite_ctx_resume
        or ""
    ).strip()
    if len(effective_resume_text) < 30:
        return api_json(
            400,
            {
                "error": "Upload your resume before starting the interview — questions are tailored from your resume.",
                "code": "RESUME_REQUIRED",
            },
        )
    if isinstance(profile, dict) and len(str(profile.get("resumeText") or "").strip()) < 30:
        profile = {**profile, "resumeText": effective_resume_text}
        digest = ia.summarize_profile(profile, account.get("name") if account else None)
        qmodel = classify_question_model(profile)
    context_key = ivlife.interview_context_key(
        email=email,
        invite_token=invite_token or None,
        application_id=str(vendor_resolved["application"]["id"]) if vendor_resolved.get("application") else None,
        job_id=str(vendor_resolved["job"]["id"]) if vendor_resolved.get("job") else None,
        role=str(body.get("role") or ""),
        level=str(body.get("level") or ""),
        job_description=str(body.get("jobDescription") or ""),
    )
    own_sessions = await asyncio.to_thread(session_items_for_email, db, email)
    if (
        not vendor_resolved.get("application")
        and not invite_token
        and isinstance(profile, dict)
        and profile.get("completedSteps") is not None
        and int_param(profile.get("completedSteps"), 0, lo=0, hi=100) < 3
        and not str(profile.get("interviewNotes") or "").startswith("Scheduled:")
        and not any(s.get("status") in ("active", "completed") for s in own_sessions)
    ):
        return api_json(
            400,
            {
                "error": "Complete your onboarding tasks and upload your resume before starting the interview.",
                "code": "ONBOARDING_INCOMPLETE",
            },
        )
    if is_job and vendor_resolved.get("application") and not invite_token:
        app_id = str(vendor_resolved["application"].get("id") or "")
        if ivlife.completed_job_interview_exists(own_sessions, context_key=context_key, application_id=app_id):
            return api_json(
                409,
                {
                    "error": "You have already completed the interview for this job. "
                    "If the employer wants another interview, they will send you a new invite.",
                    "code": "JOB_INTERVIEW_ALREADY_COMPLETED",
                },
            )
    swept = ivlife.sweep_candidate_sessions(own_sessions)
    reusable = ivlife.find_reusable_session(own_sessions, context_key)
    if reusable and str(reusable[1].get("questionModel") or "") != qmodel["questionModel"]:
        reusable = None
    if reusable:
        reuse_id, reuse_session = reusable
        reuse_persona = persona_mod.ensure_session_persona(reuse_session)
        persona_mod.remember_session_persona(reuse_id, email, reuse_persona["id"])
        resumed = reuse_session.get("status") == ivlife.STATUS_ACTIVE
        if resumed:
            idx = ivlife.resume_state(reuse_session)["questionIndex"]
            if ivlife.question_needs_generation(reuse_session, idx):
                try:
                    nxt = await ia.generate_adaptive_question(
                        {
                            "ctx": reuse_session.get("context") or digest,
                            "profile": profile,
                            "role": reuse_session.get("role"),
                            "level": reuse_session.get("level"),
                            "jobDescription": reuse_session.get("jobDescription") or "",
                            "history": reuse_session.get("history") or [],
                            "lastAnswer": str(
                                (
                                    (reuse_session.get("history") or [{}])[-1]
                                    if isinstance((reuse_session.get("history") or [{}])[-1], dict)
                                    else {}
                                ).get("answer")
                                or ""
                            ),
                            "accountName": account.get("name") if account else None,
                            "varietySeed": str(reuse_session.get("varietySeed") or ""),
                            "totalTurns": reuse_session.get("totalTurns") or ia.INTERVIEW_TURN_COUNT,
                            "questionModel": reuse_session.get("questionModel"),
                            "interviewerName": reuse_persona["name"],
                        }
                    )
                except Exception as err:
                    if isinstance(err, InterviewLlmQuestionError):
                        return api_json(err.status, {"error": safe_error_message(err, err.status), "code": err.code})
                    raise
                updated = list(reuse_session.get("questions") or [])
                while len(updated) <= idx:
                    updated.append({"text": "", "focus": "pending"})
                updated[idx] = nxt
                reuse_session["questions"] = updated
            reuse_session["lastActivityAt"] = ivlife.now_iso()

        def _store_reused() -> None:
            db.setdefault("interviewSessions", {})[reuse_id] = reuse_session
            if resumed:
                runtime.mark_candidate_onboarding_complete(db, email, started_interview=True)

        await asyncio.to_thread(_store_reused)
        await runtime.save_db(db)
        return api_json(200, _session_start_payload(reuse_id, reuse_session, resumed=resumed))

    previous_attempt = ivlife.previous_attempt_notice(
        next((s for s in reversed(swept) if s.get("contextKey") == context_key), None)
        or ivlife.last_abandoned(own_sessions, context_key)
    )
    if swept:
        await runtime.save_db(db)
    if not invite_token and not vendor_resolved.get("application"):
        booking = await _candidate_booking(db, email, account)
        if booking and booking["status"] == "too_early" and (
            not booking.get("jobId") or str(booking["jobId"]) == str((vendor_resolved.get("job") or {}).get("id") or "")
        ):
            return api_json(
                409,
                {
                    "error": "Your interview is booked. It opens at your scheduled time.",
                    "code": "INTERVIEW_BOOKED",
                    "booking": booking,
                    "serverNow": ivlife.now_iso(),
                },
            )
    retake_charged = False
    free_claim = False
    payments_db = persistence_ready(config.database_url)
    if not is_job and payments_db:
        from psycopg.rows import dict_row

        def _retake_status() -> dict:
            with db_store.db_pool(config.database_url).connection() as conn:
                conn.row_factory = dict_row
                return retake_payments.retake_status(conn, email)

        status = await asyncio.to_thread(_retake_status)
        if not status["canStartCareerInterview"]:
            return api_json(
                402,
                {
                    "error": f"You have used your free interview. A retake costs ₹{status['priceInr']}.",
                    "code": "RETAKE_PAYMENT_REQUIRED",
                    "priceInr": status["priceInr"],
                    "paymentsConfigured": status["paymentsConfigured"],
                },
            )
        retake_charged = not status["freeInterviewAvailable"]
        free_claim = not retake_charged
    vendor_job = vendor_resolved.get("job")
    vendor_application = vendor_resolved.get("application")
    role = str(body.get("role") or "Full Stack Engineer")
    level = str(body.get("level") or "1–3 years")
    job_description = str(body.get("jobDescription") or "")
    explicit_role_track = body.get("explicitRoleTrack") is True
    question_mode_hint = str(body.get("questionMode") or "").strip()
    job_record = await asyncio.to_thread(find_job, db, str(body.get("jobId") or "")) if body.get("jobId") else None
    required_skills = (
        [str(s) for s in body.get("primarySkills") or []]
        if isinstance(body.get("primarySkills"), list) and body.get("primarySkills")
        else (job_record or {}).get("requiredSkills") or []
    )
    effective_jd = job_description or (job_record or {}).get("jobDescription") or ""
    jd_plan = None
    role_track = (job_record or {}).get("roleTrack") or role
    if vendor_job:
        role = str(vendor_job.get("title") or role)
        level = str(vendor_job.get("experienceLevel") or level)
        effective_jd = str(vendor_job.get("jobDescription") or "")
        role_track = str(vendor_job.get("roleTrack") or role)
        job_record = vendor_job
        required_skills = vendor_job.get("requiredSkills") or extract_primary_skills_from_jd(effective_jd, [])
        question_mode = "vendor_jd"
        jd_plan = ia.build_jd_coverage_plan(
            jobDescription=effective_jd, requiredSkills=required_skills, resumeText=digest.get("resumeSnippet") or ""
        )
    else:
        question_mode = ia.resolve_interview_question_mode(
            {
                "mode": question_mode_hint
                or ("individual_jd" if explicit_role_track and len(effective_jd.strip()) >= 40 else None),
                "applicationId": body.get("applicationId"),
                "jobId": body.get("jobId"),
                "jobDescription": effective_jd,
                "requiredSkills": required_skills,
            }
        )
    skill_analysis = None
    if question_mode in ("employer", "individual_jd", "vendor_jd"):
        skill_analysis = ia.analyze_interview_skill_match(
            job_description=effective_jd, required_skills=required_skills, profile=profile, ctx=digest
        )
    variety_seed = secrets.token_hex(8)
    interviewer = persona_mod.get_persona(
        persona_mod.choose_persona_id(avoid_name=str((account or {}).get("name") or ""))
    )
    fresher = ia._is_fresher(profile, level, digest)
    interview_total_turns = ia.resolve_interview_total_turns(profile, level, digest)
    preloaded_question_batch = False
    session_fallback_turn = None
    session_closing_turn = None
    skill_focus = (
        ia.vendor_skill_focus(skill_analysis, required_skills)
        if question_mode in ("vendor_jd", "employer") and skill_analysis
        else []
    )
    jd_first = is_jd_first_interview(
        question_mode=question_mode, job_description=effective_jd, invite_token=invite_token
    )
    job_interview = bool(vendor_job) or bool(is_job) or question_mode in ("employer", "vendor_jd")
    if qmodel["questionModel"] == "non_technical" and not job_interview:
        role = career_role_label(profile if isinstance(profile, dict) else {})
    try:
        batch = await ia.generate_adaptive_question_batch(
            {
                "ctx": digest,
                "profile": profile,
                "role": role,
                "level": level,
                "jobDescription": effective_jd,
                "accountName": account.get("name") if account else None,
                "varietySeed": variety_seed,
                "totalTurns": interview_total_turns,
                "fresher": fresher,
                "skillFocus": skill_focus,
                "jdFirst": jd_first,
                "jdSkills": (skill_analysis or {}).get("jdSkills") or required_skills,
                "questionModel": qmodel["questionModel"],
                "interviewerName": interviewer["name"],
                "previousQuestions": ivlife.previous_question_texts(own_sessions),
                "previousSubtopics": ivlife.previous_subtopics(own_sessions),
            }
        )
        questions = batch["questions"]
        if not questions:
            return api_json(503, {"error": "Could not prepare interview questions.", "code": "LLM_QUESTION_FAILED"})
        jd_first = bool(batch.get("jdFirst"))
        first = questions[0]
        session_fallback_turn = batch.get("fallbackTurn")
        session_closing_turn = batch.get("closingTurn")
        interview_total_turns = int(batch.get("totalTurns") or interview_total_turns)
        preloaded_question_batch = True
    except Exception as err:
        if isinstance(err, InterviewLlmQuestionError):
            return api_json(err.status, {"error": safe_error_message(err, err.status), "code": err.code})
        raise
    agent_label = first.get("focus") or "adaptive-llm"
    session_id = secrets.token_hex(12)
    created_at = ivlife.now_iso()
    session = {
        "id": session_id,
        "email": email,
        "role": role,
        "level": level,
        "mode": "adaptive",
        "questions": questions,
        "history": [],
        "answers": [],
        "agent": agent_label,
        "context": digest,
        "jobDescription": effective_jd,
        "explicitRoleTrack": explicit_role_track,
        "jobId": str(vendor_job["id"]) if vendor_job else (str(body["jobId"]) if body.get("jobId") else None),
        "applicationId": str(vendor_application["id"]) if vendor_application else (str(body["applicationId"]) if body.get("applicationId") else None),
        "organizationId": (
            str(vendor_application["organizationId"])
            if vendor_application
            else (str(vendor_job["organizationId"]) if vendor_job else None)
        ),
        "roleTrack": role_track,
        "jdPlan": jd_plan,
        "primarySkills": (skill_analysis or {}).get("jdSkills") or required_skills,
        "skillFocus": skill_focus,
        "inviteToken": invite_token or None,
        "questionMode": question_mode,
        "skillAnalysis": skill_analysis,
        "startedAt": created_at,
        "createdAt": created_at,
        "lastActivityAt": created_at,
        "status": ivlife.STATUS_PENDING,
        "contextKey": context_key,
        "billingPending": "free" if free_claim else ("credit" if retake_charged else None),
        "jobSummary": (
            {"id": vendor_job["id"], "title": vendor_job.get("title"), "roleTrack": vendor_job.get("roleTrack")}
            if vendor_job
            else None
        ),
        "totalTurns": interview_total_turns,
        "varietySeed": variety_seed,
        "preloadedQuestionBatch": preloaded_question_batch,
        "fallbackTurn": session_fallback_turn,
        "jdFirst": jd_first,
        "durationMinutes": JD_INTERVIEW_DURATION_MINUTES if jd_first else None,
        "closingTurn": session_closing_turn,
        "integrity": {"faceViolations": 0, "singlePersonOk": True, "maxFacesSeen": 1},
        "consent": consent_record,
        "careerInterview": not is_job,
        "questionModel": qmodel["questionModel"],
        "questionModelConfidence": qmodel["questionModelConfidence"],
        "questionModelReason": qmodel["questionModelReason"],
        "interviewerPersona": interviewer["id"],
    }
    await asyncio.to_thread(lambda: db.setdefault("interviewSessions", {}).__setitem__(session_id, session))
    persona_mod.remember_session_persona(session_id, email, interviewer["id"])
    await runtime.save_db(db)
    return api_json(200, _session_start_payload(session_id, session, previous=previous_attempt))


@router.post("/interview/enter")
async def enter_interview(
    payload: InterviewSessionIdBody = Body(default_factory=InterviewSessionIdBody),
    email: str = AuthEmail,
) -> Response:
    db = runtime.load_db()
    session_id = str(payload.sessionId or "")
    session = await read_fresh_interview_session(db, session_id, email)
    if not session:
        return api_json(404, {"error": "Interview session not found."})
    if session.get("status") == "completed":
        return api_json(409, {"error": "This interview is already finished.", "code": "SESSION_COMPLETED"})
    if session.get("inviteToken") and await asyncio.to_thread(
        invite_attempt_used, db, str(session["inviteToken"])
    ):
        return api_json(
            409, {"error": "You have already completed the interview for this invitation.", "code": "INVITE_ALREADY_USED"}
        )
    refused = await _activate_interview_session(session, session_id, email)
    claimed_billing = session.get("billing")
    expired_now = session.get("status") == ivlife.STATUS_EXPIRED

    def _apply_enter(latest: dict) -> tuple[bool, dict]:
        st = latest.get("status")
        if st == "completed":
            return False, {"completed": True}
        if st in _ENDED_STATUSES:
            return False, {"ended": _session_ended_response(latest)}
        if refused:
            if expired_now and latest.get("status") == ivlife.STATUS_PENDING:
                latest["status"] = ivlife.STATUS_EXPIRED
                return True, {"refused": refused}
            return False, {"refused": refused}
        if claimed_billing and not latest.get("billing"):
            latest["billing"] = claimed_billing
        ivlife.mark_entered(latest)
        return True, {"status": latest.get("status")}

    res_mut = await mutate_interview_session(db, session_id, email, _apply_enter)
    if not res_mut.found or not res_mut.session:
        return api_json(404, {"error": "Interview session not found."})
    val = res_mut.value or {}
    if val.get("completed"):
        return api_json(409, {"error": "This interview is already finished.", "code": "SESSION_COMPLETED"})
    if val.get("ended"):
        return val["ended"]
    if val.get("refused"):
        return val["refused"]
    if await asyncio.to_thread(runtime.mark_candidate_onboarding_complete, db, email, started_interview=True):
        await runtime.save_db(db)
    return api_json(
        200,
        {
            "ok": True,
            "sessionId": session_id,
            "status": res_mut.session.get("status"),
            "persona": persona_mod.public_persona(persona_mod.session_persona(res_mut.session)),
        },
    )


@router.get("/interview/booking")
async def get_interview_booking(email: str = AuthEmail) -> Response:
    db = runtime.load_db()
    account = await asyncio.to_thread(find_user, db, email=email)
    booking = await _candidate_booking(db, email, account)
    return api_json(200, {"booking": booking, "serverNow": ivlife.now_iso()})


@router.post("/interview/answer")
async def submit_interview_answer(
    payload: InterviewAnswerBody = Body(default_factory=InterviewAnswerBody),
    email: str = AuthEmail,
) -> Response:
    if not runtime.rate_limit(f"ivanswer:{email}", 60):
        return api_json(429, {"error": "Answer rate limited."})
    body = payload.model_dump()
    db = runtime.load_db()
    session_id = str(body.get("sessionId") or "")
    index = int_param(body.get("questionIndex"), -1, lo=-1, hi=100)
    if index < 0:
        return api_json(400, {"error": "questionIndex is required."})
    session = await read_fresh_interview_session(db, session_id, email)
    if not session:
        return api_json(404, {"error": "Interview session not found."})
    if session.get("status") == "completed":
        return api_json(409, {"error": "This interview is already finished.", "code": "SESSION_COMPLETED"})
    refused = await _activate_interview_session(session, session_id, email)
    claimed_billing = session.get("billing")
    expired_now = session.get("status") == ivlife.STATUS_EXPIRED
    question_arg = body.get("question")
    answer_arg = str(body.get("answer") or "")
    reason_arg = str(body.get("advanceReason") or "") or None

    def _apply_answer(latest: dict) -> tuple[bool, dict]:
        st = latest.get("status")
        if st == "completed":
            return False, {"completed": True}
        if st in _ENDED_STATUSES:
            return False, {"ended": _session_ended_response(latest)}
        if refused:
            if expired_now and latest.get("status") == ivlife.STATUS_PENDING:
                latest["status"] = ivlife.STATUS_EXPIRED
                return True, {"refused": refused}
            return False, {"refused": refused}
        if claimed_billing and not latest.get("billing"):
            latest["billing"] = claimed_billing
        if latest.get("status") == ivlife.STATUS_PENDING:
            ivlife.mark_entered(latest)
        history = ivlife.record_answer(
            latest, index, question_arg, answer_arg, advance_reason=reason_arg
        )
        return True, {"answered": len(history)}

    res_mut = await mutate_interview_session(db, session_id, email, _apply_answer)
    if not res_mut.found:
        return api_json(404, {"error": "Interview session not found."})
    val = res_mut.value or {}
    if val.get("completed"):
        return api_json(409, {"error": "This interview is already finished.", "code": "SESSION_COMPLETED"})
    if val.get("ended"):
        return val["ended"]
    if val.get("refused"):
        return val["refused"]
    return api_json(200, {"ok": True, "answered": int(val.get("answered") or 0)})


@router.post("/interview/score")
async def score_interview(
    request: Request,
    payload: InterviewScoreBody = Body(default_factory=InterviewScoreBody),
    email: str = AuthEmail,
) -> Response:
    body = payload.model_dump()
    if wants_personalized(request.url.path, "POST", body):
        return api_json(200, await handle_personalized(request.url.path, "POST", email, body))
    if not runtime.rate_limit(f"ivscore:{email}", 10):
        return api_json(429, {"error": "Score rate limited."})
    db = runtime.load_db()
    session_id = str(body.get("sessionId") or "")
    session = await read_fresh_interview_session(db, session_id, email)
    if not session:
        return api_json(404, {"error": "Interview session not found."})
    if session.get("status") == "completed" and session.get("result"):
        return api_json(
            200,
            {
                "interview": strip_interview_result_for_candidate(session["result"]),
                "sessionId": session_id,
                "alreadyScored": True,
            },
        )
    if session.get("status") in _ENDED_STATUSES:
        return _session_ended_response(session)
    if session_is_stale(session):
        return api_json(
            410,
            {"error": "This interview session has expired. Please start a new interview.", "code": "SESSION_EXPIRED"},
        )
    refused = await _activate_interview_session(session, session_id, email)
    if refused:
        return refused
    claimed_billing = session.get("billing")
    session = await read_fresh_interview_session(db, session_id, email) or session
    if claimed_billing and not session.get("billing"):
        session["billing"] = claimed_billing
    profile = await asyncio.to_thread(runtime.merge_interview_profile, db, email, None)
    raw_questions = session.get("questions") or (body.get("questions") if isinstance(body.get("questions"), list) else [])
    raw_answers = body.get("answers") if isinstance(body.get("answers"), list) else []
    answers = [str(a)[:20000] for a in raw_answers[:50]]
    role = str(session.get("role") or "Full Stack Engineer")
    level = str(session.get("level") or "1–3 years")
    questions = []
    for q in raw_questions or []:
        if isinstance(q, dict) and q.get("text"):
            questions.append(q)
        elif isinstance(q, str):
            questions.append({"text": q, "category": "Technical", "keywords": [], "hint": ""})
    if not questions:
        return api_json(400, {"error": "Questions required to score interview."})
    answers = [normalize_answer_text(a) for a in authoritative_answers(session, answers, questions)]
    pair_count = min(len(questions), len(answers))
    if not pair_count:
        return api_json(400, {"error": "At least one answer is required to score the interview."})
    scored_questions = questions[:pair_count]
    scored_answers = answers[:pair_count]
    user = await asyncio.to_thread(find_user, db, email=email)
    raw_client_integrity = body.get("integrity") if isinstance(body.get("integrity"), dict) else {}
    client_integrity = merge_server_integrity(session, raw_client_integrity)
    duration_seconds = None
    try:
        started = datetime.fromisoformat(str(session.get("startedAt") or "").replace("Z", "+00:00"))
        duration_seconds = max(0, int((datetime.now(UTC) - started).total_seconds()))
    except (ValueError, TypeError):
        duration_seconds = None
    result = await ia.score_interview_session(
        {
            "role": role,
            "level": level,
            "questions": scored_questions,
            "answers": scored_answers,
            "profile": profile,
            "integrity": client_integrity,
            "accountName": user.get("name") if user else None,
            "durationSeconds": duration_seconds,
            "requiredSkills": (session.get("primarySkills") or []) if session.get("applicationId") else [],
        }
    )
    result["sessionId"] = session_id
    proctoring = await persist_proctoring_flags(
        tenant_id=str(session.get("organizationId") or "platform"),
        session_id=session_id,
        flagged_sections=client_integrity.get("flaggedSections") or [],
    )
    result["integrity"] = {
        **result.get("integrity", {}),
        "logs": client_integrity.get("logs") or [],
        "proctoring": proctoring,
    }
    deviations = count_face_proctor_deviations(client_integrity, proctoring)
    apply_face_deviation_penalty_to_result(result, deviations)
    completed_at = datetime.now(UTC).isoformat().replace("+00:00", "Z")
    claimed_billing = session.get("billing")

    def _commit_score(latest: dict) -> tuple[bool, dict]:
        if latest.get("status") == "completed" and isinstance(latest.get("result"), dict):
            return False, {"alreadyScored": latest["result"]}
        if claimed_billing and not latest.get("billing"):
            latest["billing"] = claimed_billing
        latest["status"] = "completed"
        latest["answers"] = scored_answers
        latest["questions"] = scored_questions
        latest["result"] = result
        latest["completedAt"] = completed_at
        return True, {"session": latest}

    res_mut = await mutate_interview_session(db, session_id, email, _commit_score)
    if not res_mut.found or not res_mut.session:
        return api_json(404, {"error": "Interview session not found."})
    if (res_mut.value or {}).get("alreadyScored"):
        return api_json(
            200,
            {
                "interview": strip_interview_result_for_candidate(res_mut.value["alreadyScored"]),
                "sessionId": session_id,
                "alreadyScored": True,
            },
        )
    committed_session = res_mut.session

    def _persist_score_links() -> tuple[dict | None, dict]:
        db.setdefault("interviews", {})[email] = result
        scored_app = None
        if committed_session.get("applicationId") and committed_session.get("organizationId"):
            scored_app = update_application_interview(
                db,
                str(committed_session["applicationId"]),
                str(committed_session["organizationId"]),
                result,
                {"interviewSessionId": session_id, "interviewSource": "job"},
            )
        prof = (db.get("profiles") or {}).get(email) or {}
        return scored_app, dict(prof) if isinstance(prof, dict) else {}

    scored_application, stored_profile = await asyncio.to_thread(_persist_score_links)
    await runtime.save_db(db)
    if scored_application and persistence_ready(config.database_url):
        try:
            await asyncio.to_thread(db_store.upsert_employer_application_record, config.database_url, scored_application)
        except Exception:
            logger.exception("Could not save job interview result to application %s", session.get("applicationId"))
    if persistence_ready(config.database_url) and s3_storage_configured():
        session_copy = dict(committed_session)
        account_copy = dict(user) if user else None

        async def _persist_transcript() -> None:
            try:
                await art_store.persist_interview_transcript_to_s3(
                    pool=db_store.db_pool(config.database_url),
                    db={"interviewSessions": {session_id: session_copy}},
                    requesterEmail=email,
                    account=account_copy,
                    sessionId=session_id,
                    questions=scored_questions,
                    answers=scored_answers,
                    result=result,
                )
            except Exception:
                logger.warning("Could not store the interview transcript for session %s", session_id, exc_info=True)

        background.spawn(_persist_transcript(), "persist-transcript")
    if user and persistence_ready(config.database_url):
        background.spawn(
            upsert_candidate_talent(config.database_url or "", user, stored_profile, result),
            "upsert-candidate-talent",
        )
    return api_json(200, {"interview": strip_interview_result_for_candidate(result), "sessionId": session_id})


@router.post("/interview/next")
async def next_interview_question(
    request: Request,
    payload: InterviewNextBody = Body(default_factory=InterviewNextBody),
    email: str = AuthEmail,
) -> Response:
    body = payload.model_dump()
    if wants_personalized(request.url.path, "POST", body):
        return api_json(200, await handle_personalized(request.url.path, "POST", email, body))
    if not runtime.rate_limit(f"ivnext:{email}", 30):
        return api_json(429, {"error": "Next-question rate limited."})
    db = runtime.load_db()
    session_id = str(body.get("sessionId") or "")
    session = await read_fresh_interview_session(db, session_id, email)
    if not session:
        return api_json(404, {"error": "Interview session not found."})
    if session.get("status") == "completed":
        return api_json(409, {"error": "This interview is already finished.", "code": "SESSION_COMPLETED"})
    refused = await _activate_interview_session(session, session_id, email)
    claimed_billing = session.get("billing")
    expired_now = session.get("status") == ivlife.STATUS_EXPIRED
    answered_index = int_param(body.get("questionIndex"), -1, lo=-1, hi=100)
    last_question = body.get("lastQuestion")
    last_answer = str(body.get("lastAnswer") or "")
    last_answer_clean = last_answer.strip()
    advance_reason = str(body.get("advanceReason") or "") or None
    client_history = body.get("history")

    def _stage1_next(latest: dict) -> tuple[bool, dict]:
        st = latest.get("status")
        if st == "completed":
            return False, {"completed": True}
        if st in _ENDED_STATUSES:
            return False, {"ended": _session_ended_response(latest)}
        if refused:
            if expired_now and latest.get("status") == ivlife.STATUS_PENDING:
                latest["status"] = ivlife.STATUS_EXPIRED
                return True, {"refused": refused}
            return False, {"refused": refused}
        if claimed_billing and not latest.get("billing"):
            latest["billing"] = claimed_billing
        if latest.get("status") == ivlife.STATUS_PENDING:
            ivlife.mark_entered(latest)
        latest["lastActivityAt"] = ivlife.now_iso()
        previous = [dict(t) for t in latest.get("history") or [] if isinstance(t, dict)]
        base_history = previous if previous else (client_history if isinstance(client_history, list) else [])
        history = runtime.merge_turn_into_interview_history(
            base_history,
            last_question if answered_index < 0 else None,
            last_answer if answered_index < 0 else "",
        )
        if answered_index >= 0 and last_question:
            history = ivlife.record_answer(
                {"questions": latest.get("questions") or [], "history": history},
                answered_index,
                last_question,
                last_answer,
                advance_reason=advance_reason,
            )
        for i, turn in enumerate(history):
            if i < len(previous) and "advanceReason" not in turn and previous[i].get("advanceReason"):
                turn["advanceReason"] = previous[i]["advanceReason"]
            if i < len(previous) and not str(turn.get("answer") or "").strip():
                kept = str(previous[i].get("answer") or "")
                if kept.strip():
                    turn["answer"] = kept
        latest["history"] = history
        total_turns = int(latest.get("totalTurns") or ia.INTERVIEW_TURN_COUNT)
        if len(history) >= total_turns:
            return True, {"complete": True, "turn": len(history)}
        next_turn = len(history) + 1
        fallback_turn = latest.get("fallbackTurn")
        closing_turn = latest.get("closingTurn")
        deferred_turn = next_turn in (fallback_turn, closing_turn)
        qs = latest.get("questions") or []
        cached = qs[next_turn - 1] if latest.get("preloadedQuestionBatch") and next_turn - 1 < len(qs) else None
        closing_cached = isinstance(cached, dict) and str(cached.get("focus") or "") in (
            "structured-closing",
            "pending-closing",
        )
        cached_valid = isinstance(cached, dict) and len(str(cached.get("text") or "").strip()) >= 24
        return True, {
            "snapshot": {
                "history": [dict(t) for t in history],
                "role": latest.get("role"),
                "level": latest.get("level"),
                "jobDescription": latest.get("jobDescription") or "",
                "varietySeed": latest.get("varietySeed") or "",
                "totalTurns": total_turns,
                "questionModel": latest.get("questionModel"),
                "personaName": persona_mod.session_persona(latest)["name"],
                "preloadedQuestionBatch": bool(latest.get("preloadedQuestionBatch")),
                "deferredTurn": deferred_turn,
                "closingCached": closing_cached,
                "cached": dict(cached) if isinstance(cached, dict) else None,
                "cachedValid": cached_valid,
                "nextTurn": next_turn,
            }
        }

    stage1 = await mutate_interview_session(db, session_id, email, _stage1_next)
    if not stage1.found or not stage1.session:
        return api_json(404, {"error": "Interview session not found."})
    s1 = stage1.value or {}
    if s1.get("completed"):
        return api_json(409, {"error": "This interview is already finished.", "code": "SESSION_COMPLETED"})
    if s1.get("ended"):
        return s1["ended"]
    if s1.get("refused"):
        return s1["refused"]
    if s1.get("complete"):
        return api_json(200, {"complete": True, "turn": s1["turn"]})
    snap = s1["snapshot"]
    next_turn = int(snap["nextTurn"])
    cached = snap["cached"]
    cached_valid = bool(snap["cachedValid"])
    if (
        snap["preloadedQuestionBatch"]
        and not snap["deferredTurn"]
        and (not last_answer_clean or snap["closingCached"])
        and cached_valid
    ):
        return api_json(200, {"question": cached, "turn": next_turn, "preloaded": True})
    profile = await asyncio.to_thread(runtime.merge_interview_profile, db, email, body.get("profile"))
    account = await asyncio.to_thread(find_user, db, email=email)
    digest = ia.summarize_profile(profile, account.get("name") if account else None)
    try:
        nxt = await ia.generate_adaptive_question(
            {
                "ctx": digest,
                "profile": profile,
                "role": snap["role"] or body.get("role"),
                "level": snap["level"] or body.get("level"),
                "jobDescription": snap["jobDescription"] or body.get("jobDescription") or "",
                "history": snap["history"],
                "lastAnswer": last_answer_clean,
                "plannedQuestion": cached if cached_valid else None,
                "accountName": account.get("name") if account else None,
                "varietySeed": str(snap["varietySeed"] or body.get("varietySeed") or ""),
                "totalTurns": snap["totalTurns"],
                "questionModel": snap["questionModel"],
                "interviewerName": snap["personaName"],
                "previousQuestions": ivlife.previous_question_texts(
                    [item for item in await asyncio.to_thread(session_items_for_email, db, email) if item[0] != session_id]
                ),
            }
        )
    except Exception as err:
        if cached_valid:
            nxt = cached
        elif isinstance(err, InterviewLlmQuestionError):
            return api_json(err.status, {"error": safe_error_message(err, err.status), "code": err.code})
        else:
            raise
    if not isinstance(nxt, dict) or len(str(nxt.get("text") or "").strip()) < 12:
        if cached_valid:
            nxt = cached
        else:
            return api_json(503, {"error": "Could not generate next interview question.", "code": "QUESTION_UNAVAILABLE"})
    if isinstance(cached, dict):
        merged_q = dict(nxt)
        for meta_key in ("planSlot", "scoringProfile", "questionModel", "lookFor", "jdTarget", "resumeAnchor", "category"):
            if not merged_q.get(meta_key) and cached.get(meta_key):
                merged_q[meta_key] = cached[meta_key]
        nxt = merged_q

    def _stage2_store_question(latest: dict) -> tuple[bool, bool]:
        if latest.get("status") == "completed":
            return False, False
        if latest.get("preloadedQuestionBatch"):
            updated = list(latest.get("questions") or [])
            while len(updated) < next_turn:
                updated.append({"text": "", "focus": "pending"})
            updated[next_turn - 1] = nxt
            latest["questions"] = updated
        else:
            updated = list(latest.get("questions") or [])
            while len(updated) < next_turn - 1:
                updated.append({"text": "", "focus": "pending"})
            if next_turn - 1 < len(updated):
                updated[next_turn - 1] = nxt
            else:
                updated.append(nxt)
            latest["questions"] = updated
        return True, True

    await mutate_interview_session(db, session_id, email, _stage2_store_question)
    return api_json(200, {"question": nxt, "turn": next_turn, "preloaded": False})


@router.post("/interview/turn")
async def interview_turn(
    request: Request,
    payload: FlexibleBody = Body(default_factory=FlexibleBody),
    email: str = AuthEmail,
) -> Response:
    body = payload.model_dump()
    if wants_personalized(request.url.path, "POST", body):
        return api_json(200, await handle_personalized(request.url.path, "POST", email, body))
    db = runtime.load_db()
    profile = await asyncio.to_thread(runtime.merge_interview_profile, db, email, body.get("profile"))
    account = await asyncio.to_thread(find_user, db, email=email)
    digest = ia.summarize_profile(profile, (account or {}).get("name"))
    turn = await ia.generate_interview_turn(
        {
            "ctx": digest,
            "profile": profile,
            "role": body.get("role") or "Full Stack Engineer",
            "level": body.get("level") or "1–3 years",
            "question": body.get("question") if isinstance(body.get("question"), dict) else {},
            "answer": str(body.get("answer") or ""),
            "questionIndex": int_param(body.get("questionIndex"), 0, lo=0, hi=100),
            "totalQuestions": int_param(body.get("totalQuestions"), 0, lo=0, hi=100),
            "nextQuestion": body.get("nextQuestion") if isinstance(body.get("nextQuestion"), dict) else {},
        }
    )
    return api_json(200, turn)


@router.post("/interview/interact")
async def interview_interact(
    payload: FlexibleBody = Body(default_factory=FlexibleBody),
    email: str = AuthEmail,
) -> Response:
    body = payload.model_dump()
    db = runtime.load_db()
    profile = await asyncio.to_thread(runtime.merge_interview_profile, db, email, body.get("profile"))
    account = await asyncio.to_thread(find_user, db, email=email)
    digest = ia.summarize_profile(profile, account.get("name") if account else None)
    result = ia.process_interview_interactive(
        {
            "phase": body.get("phase") or "day_check",
            "userText": body.get("userText") or "",
            "role": body.get("role") or "Full Stack Engineer",
            "profile": profile,
            "accountName": account.get("name") if account else None,
            "ctx": digest,
        }
    )
    return api_json(200, result)


@router.post("/interview/integrity")
async def interview_integrity(
    payload: InterviewIntegrityBody = Body(default_factory=InterviewIntegrityBody),
    email: str = AuthEmail,
) -> Response:
    body = payload.model_dump()
    db = runtime.load_db()
    session_id = str(body.get("sessionId") or "")
    face_count = int_param(body.get("faceCount"), 1, lo=0, hi=20)

    def _apply_integrity(latest: dict) -> tuple[bool, dict]:
        integrity = dict(latest.get("integrity") or {"faceViolations": 0, "singlePersonOk": True, "maxFacesSeen": 1})
        integrity["maxFacesSeen"] = max(int(integrity.get("maxFacesSeen") or 1), face_count)
        if face_count != 1:
            integrity["faceViolations"] = int(integrity.get("faceViolations") or 0) + 1
            integrity["singlePersonOk"] = False
        latest["integrity"] = integrity
        return True, integrity

    res_mut = await mutate_interview_session(db, session_id, email, _apply_integrity)
    if not res_mut.found:
        return api_json(404, {"error": "Interview session not found."})
    return api_json(200, {"integrity": res_mut.value})


@router.post("/interview")
async def save_interview(
    payload: InterviewSessionIdBody = Body(default_factory=InterviewSessionIdBody),
    email: str = AuthEmail,
) -> Response:
    db = runtime.load_db()
    sid = str(payload.sessionId or "").strip()
    session = await asyncio.to_thread(lambda: (db.get("interviewSessions") or {}).get(sid) if sid else None)
    if (
        not session
        or str(session.get("email") or "").lower() != email
        or session.get("status") != "completed"
        or not isinstance(session.get("result"), dict)
    ):
        return api_json(400, {"error": "Only interviews scored by the server can be saved.", "code": "SERVER_SCORE_REQUIRED"})
    await asyncio.to_thread(lambda: db.setdefault("interviews", {}).__setitem__(email, session["result"]))
    await runtime.save_db(db)
    return api_json(200, {"interview": strip_interview_result_for_candidate(session["result"])})


@router.get("/interview/review-events")
async def get_review_events(request: Request, email: str = AuthEmail) -> Response:
    session_id = str(request.query_params.get("sessionId") or "")
    db = runtime.load_db()
    session = await read_fresh_interview_session(db, session_id, email)
    if not session:
        return api_json(404, {"error": "Interview not found."})
    return api_json(200, {"events": session.get("reviewEvents") or []})


@router.post("/interview/review-events")
async def post_review_events(
    payload: FlexibleBody = Body(default_factory=FlexibleBody),
    email: str = AuthEmail,
) -> Response:
    body = payload.model_dump()
    session_id = str(body.get("sessionId") or "")
    raw_events = body.get("events")
    db = runtime.load_db()

    def _post_events(latest: dict) -> tuple[bool, dict]:
        try:
            latest["reviewEvents"] = merge_review_events(latest.get("reviewEvents"), raw_events)
        except ValueError as err:
            return False, {"error": str(err)}
        return True, {"events": latest.get("reviewEvents") or []}

    res_mut = await mutate_interview_session(db, session_id, email, _post_events)
    if not res_mut.found:
        return api_json(404, {"error": "Interview not found."})
    if (res_mut.value or {}).get("error"):
        return api_json(400, {"error": res_mut.value["error"]})
    return api_json(200, {"events": (res_mut.value or {}).get("events") or []})


@router.patch("/interview/review-events")
async def patch_review_event(
    payload: InterviewReviewEventPatchBody = Body(default_factory=InterviewReviewEventPatchBody),
    email: str = AuthEmail,
) -> Response:
    body = payload.model_dump()
    session_id = str(body.get("sessionId") or "")
    expl = body.get("explanation")
    if not isinstance(expl, str) or len(expl) > 2000:
        return api_json(400, {"error": "Explanation must be at most 2000 characters."})
    event_id = body.get("eventId")
    explained_at = datetime.now(UTC).isoformat().replace("+00:00", "Z")
    db = runtime.load_db()

    def _patch_event(latest: dict) -> tuple[bool, dict]:
        events = [dict(e) for e in (latest.get("reviewEvents") or []) if isinstance(e, dict)]
        target = next((e for e in events if e.get("id") == event_id), None)
        if not target:
            return False, {"missing": True}
        target["candidateExplanation"] = expl.strip()
        target["explainedAt"] = explained_at
        latest["reviewEvents"] = events
        return True, {"events": events}

    res_mut = await mutate_interview_session(db, session_id, email, _patch_event)
    if not res_mut.found:
        return api_json(404, {"error": "Interview not found."})
    if (res_mut.value or {}).get("missing"):
        return api_json(404, {"error": "Event not found."})
    return api_json(200, {"events": (res_mut.value or {}).get("events") or []})


@router.post("/interview/confirmation-email")
async def send_interview_confirmation_email(
    request: Request,
    payload: InterviewConfirmationBody = Body(default_factory=InterviewConfirmationBody),
    email: str = AuthEmail,
) -> Response:
    if not runtime.rate_limit(f"confirm-mail:{email}", 10, 3_600_000):
        return api_json(429, {"error": "Too many booking emails. Try again later."})
    body = payload.model_dump()
    start_raw = body.get("scheduledStart") or body.get("scheduledAt")
    try:
        start = datetime.fromisoformat(str(start_raw).replace("Z", "+00:00"))
    except Exception:
        return api_json(400, {"error": "scheduledStart is required."})
    if start.tzinfo is None:
        start = start.replace(tzinfo=UTC)
    if not persistence_ready(config.database_url):
        return api_json(503, {"error": "Database required."})
    try:
        duration = float(body.get("durationMinutes") or 60)
    except (TypeError, ValueError):
        duration = -1.0
    if not math.isfinite(duration) or duration < 15 or duration > 180:
        return api_json(400, {"error": "Duration must be between 15 and 180 minutes."})
    now = datetime.now(UTC)
    if start <= now:
        return api_json(400, {"error": "Choose a future interview time."})
    if start < now + timedelta(hours=2):
        return api_json(400, {"error": "Pick a time at least 2 hours from now."})
    db = runtime.load_db()
    end = invite_join_window_end(start)
    token = new_invite_token()
    invite_url = invite_public_url(token, trusted_request_origin(request))

    def _prepare_booking() -> tuple[str | None, str | None, str | None, dict, str, str | None]:
        user = find_user(db, email=email)
        org_id = user.get("primaryOrganizationId") if user else None
        if not org_id:
            member = next(iter(memberships_for_user(db, user.get("id") if user else None)), None)
            org_id = member.get("organizationId") if member else None
        context_json = {
            **runtime.build_job_seeker_invite_context(db, email, body),
            "interviewDurationMinutes": int(duration),
            "joinWindowMinutes": INVITE_JOIN_WINDOW_MINUTES,
        }
        booked_job_id = None
        booked_app_id = None
        if body.get("jobId"):
            booked_job = find_job(db, str(body["jobId"]))
            if booked_job and str(booked_job.get("status") or "published").lower() in ("active", "published"):
                booked_job_id = booked_job.get("id")
                own = find_employer_app_for(db, booked_job_id, email)
                booked_app_id = own.get("id") if own else None
                if booked_job.get("organizationId"):
                    org_id = booked_job.get("organizationId")
        self_name = candidate_display_name(db, email, given=user.get("name") if user else "")
        if self_name.lower() == str(email or "").lower():
            self_name = ""
        return org_id, booked_job_id, booked_app_id, context_json, self_name, user.get("id") if user else None

    org_id, booked_job_id, booked_app_id, context_json, self_name, user_id = await asyncio.to_thread(_prepare_booking)
    pool = db_store.db_pool(config.database_url)
    await insert_interview_invite(
        pool,
        {
            "token": token,
            "organizationId": org_id,
            "jobId": booked_job_id,
            "applicationId": booked_app_id,
            "candidateEmail": email,
            "candidateName": self_name,
            "jobTitle": body.get("jobTitle") or context_json.get("jobTitle") or "AI Interview",
            "scheduledStart": start.isoformat().replace("+00:00", "Z"),
            "scheduledEnd": end.isoformat().replace("+00:00", "Z"),
            "createdByUserId": user_id,
            "contextJson": context_json,
        },
    )
    if await asyncio.to_thread(
        runtime.mark_candidate_onboarding_complete,
        db,
        email,
        interview_notes=f"Scheduled: {start.isoformat().replace('+00:00', 'Z')}",
    ):
        await runtime.save_db(db)
    mail = build_interview_invite_email(
        candidateName=self_name,
        jobTitle=body.get("jobTitle") or context_json.get("jobTitle"),
        scheduledStart=start.isoformat().replace("+00:00", "Z"),
        scheduledEnd=end.isoformat().replace("+00:00", "Z"),
        durationMinutes=int(duration),
        inviteUrl=invite_url,
    )
    email_sent = False
    email_error = None
    if not smtp_configured():
        email_error = "Email is not configured on the server. Keep this invite link to join."
    else:
        try:
            await send_mail(to=email, subject=mail["subject"], html=mail["html"], text=mail.get("text"))
            await asyncio.to_thread(_mark_invite_email_sent, pool, token)
            email_sent = True
        except Exception:
            logger.warning("Booking confirmation email failed", exc_info=True)
            email_error = MAIL_SEND_FAILED
    return api_json(
        200,
        {
            "ok": True,
            "inviteUrl": invite_url,
            "emailSent": email_sent,
            "emailError": email_error,
            "token": token,
            "scheduledStart": start.isoformat().replace("+00:00", "Z"),
            "scheduledEnd": end.isoformat().replace("+00:00", "Z"),
            "smtpConfigured": smtp_configured(),
        },
    )


@router.post("/interview/transcribe")
async def transcribe_deprecated(email: str = AuthEmail) -> Response:
    del email
    return api_json(
        410,
        {
            "error": "Server-side transcription was removed. The interview app uses on-device Moonshine STT (Silero VAD + WASM).",
        },
    )


@router.get("/interview/flow")
async def get_interview_flow(request: Request) -> Response:
    return api_json_etag(
        request, {"flow": ia.get_interview_interactive_flow_json()}, cache_control="public, max-age=3600"
    )


@router.get("/interview/recordings/playback")
async def candidate_recording_playback(email: str = AuthEmail) -> Response:
    del email
    return api_json(403, {"error": "Interview recordings are not available to candidates."})


@router.post("/interview/recordings/upload")
async def upload_interview_recording(request: Request, email: str = AuthEmail) -> Response:
    if not s3_storage_configured():
        return api_json(503, {"error": "Recording storage is not configured (S3).", "skipped": True})
    if not persistence_ready(config.database_url):
        return api_json(503, {"error": "Database required for interview recordings."})
    form = await request.form()
    upload = form.get("file")
    if upload is None or not hasattr(upload, "read"):
        return api_json(400, {"error": "Recording file is required."})
    upload.file.seek(0, 2)
    upload_size = upload.file.tell()
    upload.file.seek(0)
    filename = str(form.get("filename") or getattr(upload, "filename", "") or "interview_recording.webm")[:200]
    content_type = str(getattr(upload, "content_type", "") or form.get("contentType") or "")
    duration_raw = form.get("durationSeconds")
    try:
        duration_seconds = int(float(duration_raw)) if duration_raw not in (None, "") else None
    except (TypeError, ValueError):
        duration_seconds = None
    try:
        db = runtime.load_db()
        account = await asyncio.to_thread(find_user, db, email=email)
        pool = db_store.db_pool(config.database_url)
        out = await rec_store.store_interview_recording_bytes(
            pool=pool,
            db=db,
            requesterEmail=email,
            account=account,
            sessionId=str(form.get("sessionId") or ""),
            filename=filename,
            contentType=content_type,
            fileobj=upload.file,
            size=upload_size,
            durationSeconds=duration_seconds,
        )
        return api_json(200, out)
    except rec_store.StorageError as err:
        body: dict[str, Any] = {"error": safe_error_message(err, err.status, "Recording upload failed.")}
        if err.skipped:
            body["skipped"] = True
        return api_json(err.status, body)


@router.post("/interview/recordings/upload-url")
async def create_recording_upload_url(
    payload: RecordingUploadUrlBody = Body(default_factory=RecordingUploadUrlBody),
    email: str = AuthEmail,
) -> Response:
    if not s3_storage_configured():
        return api_json(503, {"error": "Recording storage is not configured (S3).", "skipped": True})
    if not persistence_ready(config.database_url):
        return api_json(503, {"error": "Database required for interview recordings."})
    body = payload.model_dump()
    try:
        db = runtime.load_db()
        account = await asyncio.to_thread(find_user, db, email=email)
        pool = db_store.db_pool(config.database_url)
        out = await rec_store.authorize_interview_recording_upload(
            pool=pool,
            db=db,
            requesterEmail=email,
            account=account,
            sessionId=str(body.get("sessionId") or ""),
            filename=str(body.get("filename") or "interview_recording.webm"),
            contentType=str(body.get("contentType") or ""),
            fileSize=int_param(body.get("fileSize"), 0, lo=0, hi=10**12),
        )
        return api_json(200, {"ok": True, **out})
    except rec_store.StorageError as err:
        err_body: dict[str, Any] = {"error": safe_error_message(err, err.status, "Recording upload authorization failed.")}
        if getattr(err, "skipped", False):
            err_body["skipped"] = True
        return api_json(err.status, err_body)


@router.post("/interview/recordings/complete")
async def complete_recording_upload(
    payload: RecordingCompleteBody = Body(default_factory=RecordingCompleteBody),
    email: str = AuthEmail,
) -> Response:
    if not persistence_ready(config.database_url):
        return api_json(503, {"error": "Database required for interview recordings."})
    body = payload.model_dump()
    try:
        pool = db_store.db_pool(config.database_url)
        duration = body.get("durationSeconds")
        out = await rec_store.complete_interview_recording_upload(
            pool=pool,
            requesterEmail=email,
            recordingId=str(body.get("recordingId") or ""),
            sessionId=str(body.get("sessionId") or ""),
            durationSeconds=duration if isinstance(duration, (int, float)) else None,
        )
        return api_json(200, {"ok": True, **out})
    except rec_store.StorageError as err:
        return api_json(err.status, {"error": safe_error_message(err, err.status, "Recording completion failed.")})


@router.get("/interview/recordings/{recording_id}/download")
async def download_interview_recording(request: Request, recording_id: str) -> Response:
    db = runtime.load_db()
    access = await runtime.require_employer_tenant(request, db)
    require_org_permission(access["tenant"], "canViewReports")
    if (access["tenant"].get("membership") or {}).get("role") not in ("owner", "admin", "recruiter"):
        return api_json(403, {"error": "Reviewer access required."})
    try:
        pool = db_store.db_pool(config.database_url)
        signed = await rec_store.resolve_interview_recording_download(
            pool=pool,
            requesterEmail=access["user"]["email"],
            tenantId=access["tenant"]["organization"]["id"],
            recordingId=recording_id.strip(),
        )
        if "application/json" in request.headers.get("accept", "") or request.query_params.get("format") == "json":
            return api_json(200, {"downloadUrl": signed["url"], "expiresInSeconds": signed["expiresInSeconds"]})
        return RedirectResponse(signed["url"], status_code=302)
    except rec_store.StorageError as err:
        return api_json(err.status, {"error": safe_error_message(err, err.status, "Recording download failed.")})


@router.post("/interview/artifacts/report")
async def upload_interview_report_artifact(
    payload: ArtifactReportBody = Body(default_factory=ArtifactReportBody),
    email: str = AuthEmail,
) -> Response:
    try:
        db = runtime.load_db()
        account = await asyncio.to_thread(find_user, db, email=email)
        pool = db_store.db_pool(config.database_url)
        out = await art_store.persist_interview_report_pdf_to_s3(
            pool=pool,
            db=db,
            requesterEmail=email,
            account=account,
            sessionId=str(payload.sessionId or ""),
            fileBase64=str(payload.file_base64 or ""),
        )
        return api_json(200, {"ok": True, **out})
    except art_store.ArtifactStorageError as err:
        body_out: dict[str, Any] = {"error": safe_error_message(err, err.status, "Artifact upload failed.")}
        if err.skipped:
            body_out["skipped"] = True
        return api_json(err.status, body_out)


@router.get("/interview/artifacts/{session_id}/{artifact_type}/download")
async def download_interview_artifact(
    request: Request, session_id: str, artifact_type: str, email: str = AuthEmail
) -> Response:
    if not session_id or artifact_type not in ("transcript", "report"):
        return api_json(400, {"error": "Use /api/interview/artifacts/{sessionId}/transcript|report/download"})
    if artifact_type == "report" and request.query_params.get("format") == "json":
        db = runtime.load_db()
        session = await asyncio.to_thread(lambda: (db.get("interviewSessions") or {}).get(session_id) or {})
        result = session.get("result") if isinstance(session, dict) else None
        owner = str(session.get("email") or "").strip().lower()
        if owner == str(email or "").strip().lower() and isinstance(result, dict) and result:
            return api_json(200, strip_interview_result_for_candidate(result) or {})
    try:
        pool = db_store.db_pool(config.database_url)
        signed = await art_store.resolve_interview_artifact_download(
            pool=pool,
            requesterEmail=email,
            sessionId=session_id,
            artifactType=artifact_type,
        )
        if "application/json" in request.headers.get("accept", "") or request.query_params.get("format") == "json":
            return api_json(200, {"downloadUrl": signed["url"], "expiresInSeconds": signed["expiresInSeconds"]})
        return RedirectResponse(signed["url"], status_code=302)
    except art_store.ArtifactStorageError as err:
        return api_json(err.status, {"error": safe_error_message(err, err.status, "Artifact download failed.")})


@router.get("/interview/artifacts/{rest:path}")
async def invalid_interview_artifact_path(rest: str, email: str = AuthEmail) -> Response:
    del rest, email
    return api_json(400, {"error": "Use /api/interview/artifacts/{sessionId}/transcript|report/download"})


@router.get("/interview-invites/{token}")
async def lookup_interview_invite(request: Request, token: str) -> Response:
    clean_token = token.strip()
    if not clean_token:
        return api_json(400, {"error": "Invite token required."})
    if not runtime.rate_limit(f"ivinvite-ip:{runtime.client_ip(request)}", 120, 3_600_000):
        return api_json(429, {"error": "Too many invite lookups. Try again later."})
    if not runtime.rate_limit(f"ivinvite-token:{clean_token[:48]}", 40, 3_600_000):
        return api_json(429, {"error": "Too many requests for this invite link."})
    if not persistence_ready(config.database_url):
        return api_json(503, {"error": "Database required for interview invites."})
    pool = db_store.db_pool(config.database_url)
    row = await get_interview_invite_by_token(pool, clean_token)
    if not row:
        return api_json(404, {"error": "Invite not found."})
    server_now = datetime.now(UTC)
    access = invite_access_state(row, server_now)
    if access.get("status") == "invalid":
        return api_json(410, {"error": "This invitation has an invalid schedule. Ask for a new link."})
    db = runtime.load_db()
    if await asyncio.to_thread(invite_attempt_used, db, clean_token):
        access = {**access, "status": "completed", "canStart": False, "reason": "already_completed"}
    org_id = row.get("organization_id")
    job = await asyncio.to_thread(get_org_job, db, org_id, row.get("job_id")) if org_id and row.get("job_id") else None
    app = (
        await asyncio.to_thread(get_org_application, db, org_id, row.get("application_id"))
        if org_id and row.get("application_id")
        else None
    )
    ctx_json = parse_invite_context(row)
    viewer_email = None
    try:
        viewer_email = await runtime.require_auth_email(request)
    except Exception:
        viewer_email = None
    is_invitee = bool(viewer_email) and viewer_email == str(row.get("candidate_email") or "").strip().lower()
    email_verification_required = False
    if is_invitee:
        from app.services import email_verification as ev

        if ev.verification_enforced() and not await asyncio.to_thread(
            ev.is_email_verified, config.database_url, viewer_email
        ):
            email_verification_required = True
    if (is_invitee or not viewer_email) and not row.get("opened_at"):
        from app.services.vendor.invite_status import mark_invite_opened

        try:
            await asyncio.to_thread(mark_invite_opened, pool, clean_token)
        except Exception:
            logger.warning("Could not record invite open", exc_info=True)
    resume_text = ctx_json.get("resumeText") or (app or {}).get("data", {}).get("resumeText") or ""
    if not resume_text:
        invitee_profile = await asyncio.to_thread(
            lambda: (db.get("profiles") or {}).get(row.get("candidate_email")) or {}
        )
        resume_text = invitee_profile.get("resumeText") or ""
    job_description = (
        ctx_json.get("jobDescription")
        or (job or {}).get("jobDescription")
        or (app or {}).get("data", {}).get("jobDescription")
        or ""
    )
    resume_ready = len(str(resume_text or "").strip()) >= 30
    if not is_invitee or email_verification_required:
        resume_text = ""
        job_description = ""
    can_reschedule = False
    if is_invitee:
        viewer = await asyncio.to_thread(find_user, db, email=viewer_email)
        can_reschedule = await asyncio.to_thread(lambda: reschedule_refusal(row, viewer, db) is None)
    cand_name = await asyncio.to_thread(
        candidate_display_name, db, row.get("candidate_email"), resume_text=resume_text, given=row.get("candidate_name")
    )
    return api_json(
        200,
        {
            "invite": {
                "token": row.get("token"),
                "serverNow": server_now.isoformat().replace("+00:00", "Z"),
                "candidateEmail": row.get("candidate_email"),
                "candidateName": cand_name,
                "jobTitle": row.get("job_title") or (job or {}).get("title") or ctx_json.get("jobTitle"),
                "scheduledStart": row.get("scheduled_start"),
                "scheduledEnd": row.get("scheduled_end"),
                "applicationId": row.get("application_id"),
                "jobId": row.get("job_id"),
                "organizationId": org_id,
                "jobDescription": job_description,
                "resumeText": resume_text,
                "resumeReady": resume_ready,
                "signedInAsInvitee": is_invitee,
                "emailVerificationRequired": email_verification_required,
                "resumeName": ctx_json.get("resumeName") or (app or {}).get("data", {}).get("resumeName"),
                "roleTrack": ctx_json.get("roleTrack") or (job or {}).get("roleTrack") or "",
                "experienceLevel": ctx_json.get("experienceLevel") or (job or {}).get("experienceLevel") or "",
                "company": (job or {}).get("company") or "",
                "primarySkills": ctx_json.get("primarySkills")
                or (app or {}).get("data", {}).get("primarySkills")
                or (job or {}).get("requiredSkills")
                or [],
                "atsScore": (app or {}).get("data", {}).get("atsScore") if is_invitee else None,
                "jdMatchScore": (app or {}).get("data", {}).get("jdMatchScore") if is_invitee else None,
                "contextSource": ctx_json.get("source"),
                "status": access.get("status"),
                "canStart": access.get("canStart"),
                "reason": access.get("reason"),
                "canReschedule": can_reschedule,
                "reminder": _invite_reminder_info(row) if is_invitee else None,
                "interviewPath": f"/interview/invite/{row.get('token')}",
            }
        },
    )
