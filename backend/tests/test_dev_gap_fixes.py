"""Fixes from the development-gap audit that can be checked without a database."""

from __future__ import annotations

import hashlib
import hmac

from app.services import retake_payments as rp
from app.services.storage.resume_storage import resume_bytes_match_extension


def test_resume_content_must_match_extension():
    assert resume_bytes_match_extension("cv.pdf", b"%PDF-1.7\n...")
    assert resume_bytes_match_extension("cv.pdf", b"\n  %PDF-1.4")
    assert not resume_bytes_match_extension("cv.pdf", b"MZ\x90\x00 exe")
    assert not resume_bytes_match_extension("cv.pdf", b"<html><script>")
    assert resume_bytes_match_extension("cv.docx", b"PK\x03\x04rest")
    assert not resume_bytes_match_extension("cv.docx", b"%PDF")
    assert resume_bytes_match_extension("cv.doc", bytes.fromhex("D0CF11E0A1B11AE1") + b"x")
    assert resume_bytes_match_extension("cv.txt", b"Plain resume text")
    assert not resume_bytes_match_extension("cv.txt", b"bin\x00ary")


def test_razorpay_webhook_signature():
    body = b'{"event":"payment.captured"}'
    sig = hmac.new(b"whsec", body, hashlib.sha256).hexdigest()
    assert rp.valid_webhook_signature(body, sig, secret="whsec")
    assert not rp.valid_webhook_signature(body, sig, secret="other")
    assert not rp.valid_webhook_signature(body, "nope", secret="whsec")
    assert not rp.valid_webhook_signature(body, sig, secret="")


def test_email_verification_only_enforced_when_mail_can_be_sent(monkeypatch):
    from app.services import email_verification as ev

    monkeypatch.setattr("app.services.mail_service.smtp_configured", lambda: False)
    monkeypatch.delenv("RESEND_API_KEY", raising=False)
    assert not ev.verification_enforced()
    monkeypatch.setattr("app.services.mail_service.smtp_configured", lambda: True)
    assert ev.verification_enforced()
    monkeypatch.setenv("EMAIL_VERIFICATION", "off")
    assert not ev.verification_enforced()


def test_verification_email_has_the_link():
    from app.services.email_verification import verification_email

    subject, html, text = verification_email("Asha", "https://example.test/verify-email?token=abc")
    assert "Confirm" in subject and "token=abc" in html and "token=abc" in text


def test_session_writer_sends_only_changed_fields():
    """A save that changed only reviewEvents must not rewrite history (and vice versa)."""
    from app.db.uow import _upsert_sessions

    calls: list[tuple[str, tuple]] = []

    class Cur:
        rowcount = 1

    class Conn:
        def execute(self, sql, params=()):
            calls.append((sql, params))
            return Cur()

    previous = {"email": "a@x.com", "history": [{"answer": "one"}], "reviewEvents": []}
    current = {"email": "a@x.com", "history": [{"answer": "one"}], "reviewEvents": [{"id": "e1"}]}
    _upsert_sessions(Conn(), [("s1", current, previous)])
    assert len(calls) == 1
    sql, params = calls[0]
    assert "data || " in sql
    import json

    assert json.loads(params[0]) == {"reviewEvents": [{"id": "e1"}]}
    assert params[1] == []


def test_public_job_apply_returns_created_pack_ats_without_name_error(monkeypatch):
    """POST /api/jobs/public/<code>/apply must return created_pack['ats'] cleanly without NameError (201 then 200)."""
    import asyncio
    import json
    from types import SimpleNamespace

    from app.dispatch import api_dispatch
    from app.dispatch.api_dispatch import handle_api_dispatch
    from app.server import runtime
    from app.services.vendor.jobs import create_vendor_job

    db: dict = {
        "users": [
            {"id": "u-cand-1", "email": "priya@example.com", "name": "Priya Nair", "role": "jobseeker", "status": "active"},
            {"id": "u-vend-1", "email": "vend@example.com", "name": "Vendor User", "role": "employer", "status": "active"},
        ],
        "profiles": {
            "priya@example.com": {"fullName": "Priya Nair", "currentRole": "Backend Engineer", "totalExperience": "4"}
        },
        "jobs": [],
        "employerApplications": [],
        "applications": {},
        "interviews": {},
        "employerApplicationAlerts": {},
    }
    job = create_vendor_job(
        db,
        "org-1",
        "u-vend-1",
        {
            "title": "Backend Engineer",
            "jobDescription": "Build FastAPI services on PostgreSQL with clean tests and observability across payments.",
            "requiredSkills": ["Python", "FastAPI", "PostgreSQL"],
            "company": "Acme Fintech",
            "roleTrack": "Backend Engineer",
            "experienceLevel": "3-5 Years",
            "location": "Bengaluru",
        },
    )

    async def fake_read_json_body(_request):
        return {
            "resumeText": "Priya Nair\nBackend Engineer with 4 years building Python, FastAPI, and PostgreSQL APIs.",
            "source": "public_link",
        }

    async def fake_auth_email(_request):
        return "priya@example.com"

    async def fake_eval(**_kwargs):
        return {
            "atsScore": 88,
            "jdMatchScore": 84,
            "primarySkills": ["Python", "FastAPI"],
            "matchedSkills": ["Python", "FastAPI", "PostgreSQL"],
            "missingSkills": [],
            "strengths": ["Strong FastAPI backend experience"],
            "gaps": [],
            "summary": "Strong match for Backend Engineer.",
            "confidence": "high",
            "aiEnhanced": True,
        }

    async def async_noop(_db=None):
        return None

    monkeypatch.setattr(runtime, "read_json_body", fake_read_json_body)
    monkeypatch.setattr(runtime, "require_auth_email", fake_auth_email)
    monkeypatch.setattr(api_dispatch, "persistence_ready", lambda _url: False)
    monkeypatch.setattr(api_dispatch.ai_eval, "evaluate_resume_against_jd", fake_eval)

    ctx = SimpleNamespace(
        load_db=lambda: db,
        save_db=async_noop,
        rate_limit=lambda *_a, **_k: True,
        client_ip=lambda _req: "127.0.0.1",
    )
    req = SimpleNamespace(
        method="POST",
        url=SimpleNamespace(path=f"/api/jobs/public/{job['shareableCode']}/apply"),
        query_params={},
        headers={},
    )

    first = asyncio.run(handle_api_dispatch(req, ctx))
    assert first is not None and first.status_code == 201
    payload = json.loads(first.body)
    assert payload["applicationId"]
    assert payload["organizationId"] == "org-1"
    assert payload["ats"]["atsScore"] == 88
    assert payload["ats"]["summary"] == "Strong match for Backend Engineer."
    assert payload["ats"]["aiEnhanced"] is True

    second = asyncio.run(handle_api_dispatch(req, ctx))
    assert second is not None and second.status_code == 200
    again = json.loads(second.body)
    assert again["alreadyApplied"] is True
    assert again["applicationId"] == payload["applicationId"]
