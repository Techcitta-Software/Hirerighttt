"""Interview slot reminders, maintenance cron routes, and candidate self-service rescheduling."""

from __future__ import annotations

import asyncio
import hmac
import logging
import os
from datetime import UTC, datetime, timedelta
from typing import Any

from fastapi import APIRouter, Body, Request
from fastapi.responses import Response

from app.db import store as db_store
from app.db.finders import find_user
from app.db.persistence import persistence_ready
from app.node_config import config
from app.routes._common import ApiJsonRoute, AuthEmail, api_json
from app.routes.schemas import RescheduleBody
from app.server import runtime
from app.services.candidate_name import candidate_display_name
from app.services.interview_integrity import invite_attempt_used
from app.services.interview_invites import (
    build_interview_invite_email,
    get_interview_invite_by_token,
    invite_join_window_end,
    invite_public_url,
    trusted_request_origin,
)
from app.services.mail_service import send_mail, smtp_configured

logger = logging.getLogger("hireright.schedule")
router = APIRouter(route_class=ApiJsonRoute)

MAX_RESCHEDULES = 3
MIN_LEAD = timedelta(hours=2)
MAX_AHEAD = timedelta(days=30)
QUIET_AFTER_BOOKING = timedelta(minutes=45)


def _dt(value: Any) -> datetime | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=UTC)
    try:
        parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=UTC)


def reminder_kind(invite: dict, now: datetime) -> str | None:
    """Which reminder (if any) is due for this invite right now: '24h', '2h', or None."""
    start = _dt(invite.get("scheduled_start"))
    end = _dt(invite.get("scheduled_end"))
    created = _dt(invite.get("created_at")) or (start - timedelta(days=2) if start else None)
    if not start or not end:
        return None
    if (end - start) > timedelta(hours=24):
        return None
    until = start - now
    if until <= timedelta(0):
        return None
    if created and now - created < QUIET_AFTER_BOOKING:
        return None
    if until <= timedelta(hours=2):
        return None if invite.get("reminder_2h_sent_at") else "2h"
    if until <= timedelta(hours=24):
        return None if invite.get("reminder_24h_sent_at") else "24h"
    return None


def reschedule_refusal(invite: dict | None, user: dict | None, db: dict) -> str | None:
    """Why this candidate may not move this slot, or None when they may."""
    if not invite or not user:
        return "Invitation not found."
    if str(invite.get("candidate_email") or "").strip().lower() != str(user.get("email") or "").strip().lower():
        return "Sign in with the email address that received this invitation."
    if invite.get("application_id") or (
        invite.get("created_by_user_id") and invite.get("created_by_user_id") != user.get("id")
    ):
        return "This interview was scheduled by the recruiter. Ask them for a new time."
    if invite_attempt_used(db, str(invite.get("token") or "")):
        return "You have already completed this interview."
    if int(invite.get("reschedule_count") or 0) >= MAX_RESCHEDULES:
        return f"This slot has already been moved {MAX_RESCHEDULES} times. Book a new interview from your dashboard."
    return None


def _reminder_email(invite: dict, kind: str) -> dict[str, str]:
    mail = build_interview_invite_email(
        candidateName=invite.get("candidate_name"),
        jobTitle=invite.get("job_title"),
        scheduledStart=_dt(invite["scheduled_start"]).isoformat(),
        scheduledEnd=_dt(invite["scheduled_end"]).isoformat(),
        durationMinutes=20,
        inviteUrl=invite_public_url(str(invite["token"])),
    )
    when = "tomorrow" if kind == "24h" else "in about 2 hours"
    mail["subject"] = f"Reminder: your AI interview is {when}"
    return mail


def _current_resume_name(pool: Any, invite: dict) -> str:
    from app.services.candidate_name import resume_name

    try:
        with pool.connection() as conn:
            row = conn.execute(
                "SELECT data FROM profiles WHERE lower(email) = lower(%s)",
                (str(invite.get("candidate_email") or ""),),
            ).fetchone()
    except Exception:
        logger.warning("Could not load candidate profile name for reminder", exc_info=True)
        return ""
    data = (row.get("data") if isinstance(row, dict) else (row[0] if row else None)) if row else None
    return resume_name(data if isinstance(data, dict) else {})


def record_due_reminders(pool: Any, now: datetime | None = None) -> dict[str, int]:
    now = now or datetime.now(UTC)
    recorded = {"24h": 0, "2h": 0}
    with pool.connection() as conn:
        rows = conn.execute(
            """SELECT * FROM interview_invites
               WHERE scheduled_start > %s AND scheduled_start <= %s
                 AND (reminder_24h_sent_at IS NULL OR reminder_2h_sent_at IS NULL)""",
            (now, now + timedelta(hours=24)),
        ).fetchall()
        for row in rows:
            invite = dict(row)
            kind = reminder_kind(invite, now)
            if not kind:
                continue
            got = conn.execute(
                """UPDATE interview_invites SET reminder_due_kind = %s, reminder_due_at = %s
                   WHERE token = %s AND reminder_due_kind IS DISTINCT FROM %s RETURNING token""",
                (kind, now, invite["token"], kind),
            ).fetchone()
            if got:
                recorded[kind] += 1
        conn.commit()
    return recorded


async def send_due_reminders(pool: Any, now: datetime | None = None) -> dict[str, int]:
    now = now or datetime.now(UTC)

    def _due_rows():
        with pool.connection() as conn:
            return conn.execute(
                """SELECT * FROM interview_invites
                   WHERE scheduled_start > %s AND scheduled_start <= %s
                     AND (reminder_24h_sent_at IS NULL OR reminder_2h_sent_at IS NULL)""",
                (now, now + timedelta(hours=24)),
            ).fetchall()

    rows = await asyncio.to_thread(_due_rows)
    sent = {"24h": 0, "2h": 0, "failed": 0}
    for row in rows:
        invite = dict(row)
        kind = reminder_kind(invite, now)
        if not kind:
            continue
        column = "reminder_24h_sent_at" if kind == "24h" else "reminder_2h_sent_at"

        def _claim(col=column, tok=invite["token"]):
            with pool.connection() as conn:
                got = conn.execute(
                    f"UPDATE interview_invites SET {col} = NOW() WHERE token = %s AND {col} IS NULL RETURNING token",
                    (tok,),
                ).fetchone()
                conn.commit()
                return got

        claimed = await asyncio.to_thread(_claim)
        if not claimed:
            continue
        try:
            invite["candidate_name"] = await asyncio.to_thread(_current_resume_name, pool, invite) or invite.get("candidate_name")
            mail = _reminder_email(invite, kind)
            await send_mail(to=invite["candidate_email"], subject=mail["subject"], html=mail["html"], text=mail.get("text"))
            sent[kind] += 1
        except Exception:
            logger.exception("Reminder email failed for invite %s", str(invite["token"])[:8])
            sent["failed"] += 1

            def _unclaim(col=column, tok=invite["token"]):
                with pool.connection() as conn:
                    conn.execute(f"UPDATE interview_invites SET {col} = NULL WHERE token = %s", (tok,))
                    conn.commit()

            await asyncio.to_thread(_unclaim)
    return sent


def _valid_cron_secret(request: Request) -> bool:
    secret = os.environ.get("CRON_SECRET") or ""
    given = request.headers.get("x-cron-secret") or ""
    return bool(secret) and hmac.compare_digest(secret.encode(), given.encode("utf-8", "replace"))


@router.post("/internal/interview-reminders")
async def internal_interview_reminders(request: Request) -> Response:
    if not _valid_cron_secret(request):
        return api_json(401, {"error": "Unauthorized"})
    if not persistence_ready(config.database_url):
        return api_json(503, {"error": "Database must be configured."})
    pool = db_store.db_pool(config.database_url)
    if not smtp_configured():
        recorded = await asyncio.to_thread(record_due_reminders, pool)
        return api_json(
            200, {"ok": True, "emailConfigured": False, "sent": {"24h": 0, "2h": 0, "failed": 0}, "recorded": recorded}
        )
    sent = await send_due_reminders(pool)
    return api_json(200, {"ok": True, "emailConfigured": True, "sent": sent})


@router.post("/internal/maintenance")
async def internal_maintenance(request: Request) -> Response:
    if not _valid_cron_secret(request):
        return api_json(401, {"error": "Unauthorized"})
    if not persistence_ready(config.database_url):
        return api_json(503, {"error": "Database must be configured."})
    from app.services import audit, retention
    from app.services.storage.s3_storage import delete_object, object_storage_configured

    counts = await asyncio.to_thread(
        retention.purge_expired,
        db_store.db_pool(config.database_url),
        delete_object=delete_object if object_storage_configured() else None,
    )
    await audit.record_async(audit.DATA_PURGED, meta=counts)
    return api_json(200, {"ok": True, "purged": counts})


@router.post("/interview-invites/{token}/reschedule")
async def reschedule_interview_invite(
    request: Request,
    token: str,
    payload: RescheduleBody = Body(default_factory=RescheduleBody),
    email: str = AuthEmail,
) -> Response:
    if not runtime.rate_limit(f"resched:{email}", 6, 3_600_000):
        return api_json(429, {"error": "Too many changes. Try again later."})
    if not persistence_ready(config.database_url):
        return api_json(503, {"error": "Database required."})
    pool = db_store.db_pool(config.database_url)
    invite = await get_interview_invite_by_token(pool, token)
    db = runtime.load_db()
    user = await asyncio.to_thread(find_user, db, email=email)
    refusal = await asyncio.to_thread(reschedule_refusal, invite, user, db)
    if refusal:
        return api_json(403, {"error": refusal, "code": "RESCHEDULE_NOT_ALLOWED"})
    start = _dt(payload.scheduledStart)
    now = datetime.now(UTC)
    if not start:
        return api_json(400, {"error": "Choose a new date and time."})
    if start <= now:
        return api_json(400, {"error": "Choose a future interview time."})
    if start < now + MIN_LEAD:
        return api_json(400, {"error": "Pick a time at least 2 hours from now."})
    if start > now + MAX_AHEAD:
        return api_json(400, {"error": "Pick a time within the next 30 days."})
    end = invite_join_window_end(start)

    def _move() -> bool:
        with pool.connection() as conn:
            cur = conn.execute(
                """UPDATE interview_invites
                   SET scheduled_start = %s, scheduled_end = %s, reschedule_count = COALESCE(reschedule_count, 0) + 1,
                       reminder_24h_sent_at = NULL, reminder_2h_sent_at = NULL
                   WHERE token = %s AND COALESCE(reschedule_count, 0) < %s""",
                (start, end, token, MAX_RESCHEDULES),
            )
            conn.commit()
            return (cur.rowcount or 0) > 0

    if not await asyncio.to_thread(_move):
        return api_json(
            409,
            {"error": f"This slot has already been moved {MAX_RESCHEDULES} times. Book a new interview from your dashboard."},
        )
    email_sent = False
    if smtp_configured():
        try:
            name = await asyncio.to_thread(
                candidate_display_name, db, email, given=invite.get("candidate_name")
            )
            mail = build_interview_invite_email(
                candidateName=name,
                jobTitle=invite.get("job_title"),
                scheduledStart=start.isoformat(),
                scheduledEnd=end.isoformat(),
                durationMinutes=20,
                inviteUrl=invite_public_url(token, trusted_request_origin(request)),
            )
            mail["subject"] = "Rescheduled: " + mail["subject"].replace("Booking confirmed: ", "")
            await send_mail(to=email, subject=mail["subject"], html=mail["html"], text=mail.get("text"))
            email_sent = True
        except Exception:
            logger.exception("Reschedule email failed for invite %s", token[:8])
    await asyncio.sleep(0)
    return api_json(
        200,
        {
            "ok": True,
            "scheduledStart": start.isoformat().replace("+00:00", "Z"),
            "scheduledEnd": end.isoformat().replace("+00:00", "Z"),
            "emailSent": email_sent,
            "reschedulesLeft": MAX_RESCHEDULES - int(invite.get("reschedule_count") or 0) - 1,
        },
    )
