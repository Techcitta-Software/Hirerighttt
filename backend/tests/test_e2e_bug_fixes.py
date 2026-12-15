"""Regression tests for the 3 backend E2E bug fixes across native FastAPI routes."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

from app.main import app
from app.routes import interview_routes, jobs_routes, vendor_routes
from app.server import runtime
from app.services.vendor.jobs import create_job_application, create_vendor_job


def _setup_runtime(monkeypatch, db: dict, *, auth_email: str | None = None, tenant: dict | None = None) -> None:
    async def save_db(next_db):
        if next_db is not db:
            db.clear()
            db.update(next_db)

    async def fake_require_auth(_req):
        if not auth_email:
            raise PermissionError("Unauthorized")
        return auth_email

    monkeypatch.setattr(runtime, "load_db", lambda: db)
    monkeypatch.setattr(runtime, "save_db", save_db)
    monkeypatch.setattr(runtime, "rate_limit", lambda *_a, **_kw: True)
    monkeypatch.setattr(runtime, "require_auth_email", fake_require_auth)
    monkeypatch.setattr(runtime, "client_ip", lambda _r: "127.0.0.1")
    if tenant is not None:
        async def fake_require_employer_tenant(_req, _db):
            return tenant

        monkeypatch.setattr(runtime, "require_employer_tenant", fake_require_employer_tenant)


def test_used_interview_invite_returns_completed_and_cannot_start(monkeypatch) -> None:
    token = "tok-used-123"
    now = datetime.now(timezone.utc)
    db: dict = {
        "users": [{"id": "u-cand", "email": "cand@example.com", "role": "jobseeker", "status": "active"}],
        "profiles": {},
        "jobs": [],
        "employerApplications": [],
        "interviewSessions": {
            "sess-1": {
                "id": "sess-1",
                "inviteToken": token,
                "candidateEmail": "cand@example.com",
                "status": "completed",
            }
        },
    }

    _setup_runtime(monkeypatch, db, auth_email="cand@example.com")
    monkeypatch.setattr(interview_routes, "persistence_ready", lambda _url: True)
    monkeypatch.setattr(interview_routes.db_store, "db_pool", lambda _url: object())

    async def fake_get_invite(_pool, tok):
        assert tok == token
        return {
            "token": token,
            "candidate_email": "cand@example.com",
            "candidate_name": "Cand",
            "job_title": "Backend Engineer",
            "scheduled_start": (now - timedelta(minutes=10)).isoformat(),
            "scheduled_end": (now + timedelta(minutes=50)).isoformat(),
            "application_id": None,
            "job_id": None,
            "organization_id": "org-1",
            "opened_at": now.isoformat(),
        }

    monkeypatch.setattr(interview_routes, "get_interview_invite_by_token", fake_get_invite)

    with TestClient(app) as client:
        res = client.get(f"/api/interview-invites/{token}")
    assert res.status_code == 200
    invite = res.json()["invite"]
    assert invite["status"] == "completed"
    assert invite["canStart"] is False
    assert invite["reason"] == "already_completed"


def test_owner_can_mark_other_recruiters_job_deleted_but_other_recruiter_gets_404(monkeypatch) -> None:
    db: dict = {
        "users": [
            {"id": "u-owner", "email": "owner@org.com", "role": "employer", "status": "active"},
            {"id": "u-rec1", "email": "rec1@org.com", "role": "employer", "status": "active"},
            {"id": "u-rec2", "email": "rec2@org.com", "role": "employer", "status": "active"},
        ],
        "jobs": [],
        "employerApplications": [],
        "jobApplications": {},
    }
    job = create_vendor_job(
        db,
        "org-1",
        "u-rec1",
        {
            "title": "Backend Engineer",
            "jobDescription": "Build Python services and REST APIs with PostgreSQL.",
            "requiredSkills": ["Python", "PostgreSQL"],
            "company": "Acme",
            "roleTrack": "Backend Engineer",
            "experienceLevel": "3-5 Years",
            "location": "Bengaluru",
            "createdByEmail": "rec1@org.com",
        },
    )

    monkeypatch.setattr(vendor_routes, "persistence_ready", lambda _url: False)

    _setup_runtime(
        monkeypatch,
        db,
        auth_email="rec2@org.com",
        tenant={
            "user": {"id": "u-rec2", "email": "rec2@org.com"},
            "tenant": {
                "organization": {"id": "org-1", "permissions": {"canCreateJobs": True}},
                "membership": {"role": "recruiter"},
            },
        },
    )
    with TestClient(app) as client:
        rec2_res = client.post(f"/api/vendor/jobs/{job['id']}/mark-deleted-for-candidates")
    assert rec2_res.status_code == 404

    _setup_runtime(
        monkeypatch,
        db,
        auth_email="owner@org.com",
        tenant={
            "user": {"id": "u-owner", "email": "owner@org.com"},
            "tenant": {
                "organization": {"id": "org-1", "permissions": {"canCreateJobs": True}},
                "membership": {"role": "owner"},
            },
        },
    )
    with TestClient(app) as client:
        owner_res = client.post(f"/api/vendor/jobs/{job['id']}/mark-deleted-for-candidates")
    assert owner_res.status_code == 200
    owner_body = owner_res.json()
    assert owner_body["ok"] is True
    assert owner_body["jobId"] == job["id"]


def test_reapply_already_applied_includes_ats_dict(monkeypatch) -> None:
    db: dict = {
        "users": [
            {"id": "u-cand", "email": "cand@example.com", "role": "jobseeker", "status": "active"},
            {"id": "u-vend", "email": "vendor@example.com", "role": "employer", "status": "active"},
        ],
        "profiles": {},
        "jobs": [],
        "employerApplications": [],
        "jobApplications": {},
    }
    job = create_vendor_job(
        db,
        "org-1",
        "u-vend",
        {
            "title": "Backend Engineer",
            "jobDescription": "Build Python and PostgreSQL services and REST APIs.",
            "requiredSkills": ["Python", "PostgreSQL", "Docker"],
            "company": "Acme",
            "roleTrack": "Backend Engineer",
            "experienceLevel": "3-5 Years",
            "location": "Bengaluru",
        },
    )
    resume = "Python developer with PostgreSQL and REST APIs experience. " * 2
    existing = create_job_application(
        db,
        job,
        {"candidateEmail": "cand@example.com", "candidateName": "Cand", "resumeText": resume},
    )["application"]

    _setup_runtime(monkeypatch, db, auth_email="cand@example.com")
    monkeypatch.setattr(jobs_routes, "persistence_ready", lambda _url: False)

    with TestClient(app) as client:
        res = client.post(f"/api/jobs/public/{job['shareableCode']}/apply", json={"resumeText": resume})
    assert res.status_code == 200
    body = res.json()
    assert body["alreadyApplied"] is True
    assert body["applicationId"] == existing["id"]
    assert isinstance(body.get("ats"), dict)
    assert body["ats"]["atsScore"] == existing["data"]["atsScore"]
    assert body["ats"]["jdMatchScore"] == existing["data"]["jdMatchScore"]
    assert isinstance(body["ats"]["matchedSkills"], list)
    assert isinstance(body["ats"]["missingSkills"], list)
