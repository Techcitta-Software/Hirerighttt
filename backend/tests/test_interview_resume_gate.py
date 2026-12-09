from __future__ import annotations

import asyncio

import pytest

from app.assessment import personalized
from app.assessment.contracts import AssessmentError
from app.services import interview_llm_questions as llm_q
from tests.test_interview_invites import _auth as invite_auth
from tests.test_interview_invites import env as invite_env  # noqa: F401
from tests.test_interview_session_lifecycle import batch_calls  # noqa: F401
from tests.test_security_fixes import CONSENT, _auth, env  # noqa: F401


def _start(client, **body):
    return client.post(
        "/api/interview/start",
        headers=_auth("tok-cand"),
        json={"consent": CONSENT, "role": "Software Engineer", **body},
    )


def test_career_interview_requires_resume_with_at_least_30_chars(env, batch_calls):
    client, db, _pool = env
    db["profiles"]["cand@example.com"] = {
        "completedSteps": 3,
        "resumeText": "Short summary 29 chars max...",  # 29 chars
    }
    res = _start(client)
    assert res.status_code == 400, res.text
    assert res.json()["code"] == "RESUME_REQUIRED"
    assert batch_calls == []
    assert db["interviewSessions"] == {}


def test_career_interview_blocks_incomplete_onboarding_even_with_valid_resume(env, batch_calls):
    client, db, _pool = env
    db["profiles"]["cand@example.com"] = {
        "completedSteps": 0,
        "resumeText": "Senior Python and React engineer with 5 years shipping distributed APIs.",
    }
    res = _start(client)
    assert res.status_code == 400, res.text
    assert res.json()["code"] == "ONBOARDING_INCOMPLETE"
    assert batch_calls == []
    assert db["interviewSessions"] == {}


def test_career_interview_succeeds_when_resume_and_onboarding_are_complete(env, batch_calls):
    client, db, _pool = env
    db["profiles"]["cand@example.com"] = {
        "completedSteps": 3,
        "currentRole": "Backend Engineer",
        "skills": ["Python", "PostgreSQL"],
        "resumeText": "Backend Engineer experienced with Python, FastAPI, PostgreSQL and Docker deployments.",
    }
    res = _start(client)
    assert res.status_code == 200, res.text
    assert len(batch_calls) == 1
    assert "Python" in batch_calls[0]["ctx"]["resumeSnippet"]


def test_application_interview_requires_resume_and_backfills_from_application(env, batch_calls):
    client, db, _pool = env
    db["profiles"]["cand@example.com"] = {"completedSteps": 0, "resumeText": ""}
    db["employerApplications"].append(
        {
            "id": "app-no-res",
            "organizationId": "org1",
            "jobId": "job-open",
            "candidateEmail": "cand@example.com",
            "data": {},
        }
    )
    missing = _start(client, applicationId="app-no-res", jobId="job-open")
    assert missing.status_code == 400
    assert missing.json()["code"] == "RESUME_REQUIRED"
    assert batch_calls == []

    db["employerApplications"][0]["data"]["resumeText"] = (
        "Built resilient FastAPI billing microservices and Redis worker pipelines in production."
    )
    ok = _start(client, applicationId="app-no-res", jobId="job-open")
    assert ok.status_code == 200, ok.text
    assert len(batch_calls) == 1
    assert "FastAPI billing microservices" in batch_calls[0]["ctx"]["resumeSnippet"]


def test_invite_resume_ready_requires_at_least_30_chars_and_blocks_short_resume(invite_env):
    client, pool, _sent, _captured = invite_env
    # Short resume on invitee's profile (< 30 chars): invite status reports resumeReady=False and start returns 400.
    from app.server import runtime

    db = runtime.load_db()
    db["profiles"]["asha@example.com"]["resumeText"] = "Only 22 chars of text."

    inv = client.post(
        "/api/vendor/interview-invites/send",
        headers=invite_auth("tok-employer"),
        json={"candidates": [{"email": "asha@example.com", "name": "Asha Rao"}], "jobTitle": "Engineer"},
    )
    assert inv.status_code == 201
    token = inv.json()["invites"][0]["inviteUrl"].rsplit("/", 1)[1]

    info = client.get(f"/api/interview-invites/{token}", headers=invite_auth("tok-asha"))
    assert info.status_code == 200
    assert info.json()["invite"]["resumeReady"] is False

    start = client.post(
        "/api/interview/start",
        headers=invite_auth("tok-asha"),
        json={"inviteToken": token, "consent": CONSENT},
    )
    assert start.status_code == 400
    assert start.json()["code"] == "RESUME_REQUIRED"


def test_personalized_start_enforces_resume_length_and_onboarding_steps(monkeypatch):
    stored_profile: dict = {}

    class _Cursor:
        def __init__(self, row):
            self._row = row

        def fetchone(self):
            return self._row

    class _Conn:
        def __init__(self):
            self.row_factory = None
            self.calls = 0

        def execute(self, _sql, _params=None):
            self.calls += 1
            if self.calls == 1:
                return _Cursor(None)
            return _Cursor({"data": dict(stored_profile)})

        def __enter__(self):
            return self

        def __exit__(self, *_a):
            return False

    class _Pool:
        def connection(self):
            return _Conn()

    monkeypatch.setattr(personalized, "_pool", lambda: _Pool())
    actor = {"id": "u-1", "email": "cand@example.com", "role": "jobseeker"}

    # Missing/short resume (< 30 chars)
    stored_profile = {
        "completedSteps": 3,
        "skills": ["Python"],
        "resumeText": "Short resume under 30 chars",
    }
    with pytest.raises(AssessmentError, match="30 characters"):
        asyncio.run(personalized._start(actor, {"requestId": "req-1", "role": "Backend Engineer"}))

    # Incomplete onboarding steps (0) even with long resume
    stored_profile = {
        "completedSteps": 0,
        "skills": ["Python"],
        "resumeText": "Senior Python developer building FastAPI services and PostgreSQL schemas.",
    }
    with pytest.raises(AssessmentError, match="onboarding"):
        asyncio.run(personalized._start(actor, {"requestId": "req-2", "role": "Backend Engineer"}))


def test_resume_grounded_role_skills_extracts_resume_tokens_before_catalog():
    ctx = {
        "skills": [],
        "resumeSnippet": "Developed event-driven services in Rust and Kafka deployed on Kubernetes clusters.",
    }
    chosen = llm_q._resume_grounded_role_skills("Software Engineer", {}, ctx)
    lowered = {s.lower() for s in chosen}
    assert "rust" in lowered or "kafka" in lowered or "kubernetes" in lowered
