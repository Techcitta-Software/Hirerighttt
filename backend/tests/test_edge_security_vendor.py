"""Edge-case tests for Security, Admin & Vendor Tenant Isolation."""

from __future__ import annotations

import asyncio
import os

import pytest

for _k in (
    "DATABASE_URL", "S3_BUCKET", "S3_EXPECTED_BUCKET", "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY",
    "SMTP_EMAIL", "SMTP_APP_PASSWORD", "RESEND_API_KEY", "EMAIL_FROM", "GEMINI_API_KEY", "GOOGLE_API_KEY",
):
    os.environ[_k] = ""
os.environ["ENVIRONMENT"] = "development"

from fastapi.testclient import TestClient  # noqa: E402

from app.db import store as db_store  # noqa: E402
from app.main import app  # noqa: E402
from app.node_config import config  # noqa: E402
from app.routes import auth_node, candidate_routes, interview_routes  # noqa: E402
from app.server import ratelimit, runtime  # noqa: E402
from app.services.vendor.candidate_documents import (  # noqa: E402
    assert_vendor_may_open_stored_resume,
    assert_vendor_may_view_candidate_documents,
)
from app.services.vendor.org_candidates import list_organization_candidates  # noqa: E402


class _EmptyCur:
    def fetchone(self):
        return None

    def fetchall(self):
        return []


class _NoopConn:
    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def execute(self, *_a, **_k):
        return _EmptyCur()

    def commit(self):
        pass


class _Pool:
    def connection(self):
        return _NoopConn()


@pytest.fixture
def env(monkeypatch):
    pool = _Pool()
    sessions = {
        "tok-admin": "admin@hirerighttt.com",
        "tok-cand": "cand@example.com",
        "tok-emp": "rec@acme.test",
        "tok-emp2": "rec2@acme.test",
    }
    original_url = config.database_url
    object.__setattr__(config, "database_url", "postgresql://fake/fake")
    monkeypatch.setattr(db_store, "db_pool", lambda _url: pool)
    monkeypatch.setattr(db_store, "sync_employer_applications_from_database", lambda *_a, **_k: None)
    monkeypatch.setattr(runtime, "persist_db", lambda *_a, **_k: None)
    monkeypatch.setattr(runtime, "resolve_session_email", lambda _url, tok: sessions.get(tok))

    from app.services.vendor import org_candidates, platform_candidates

    monkeypatch.setattr(org_candidates, "_list_organization_talent_user_ids", lambda *_a, **_k: [])
    monkeypatch.setattr(platform_candidates, "_list_organization_talent_user_ids", lambda *_a, **_k: [])

    async def _noop_save_db(_db):
        return None

    monkeypatch.setattr(runtime, "save_db", _noop_save_db)
    runtime._SESSION_CACHE.clear()
    ratelimit.reset_for_tests()

    async def no_talent(*_a, **_k):
        return None

    async def no_search(*_a, **_k):
        return {"total": 0, "candidates": []}

    monkeypatch.setattr(auth_node, "upsert_candidate_talent", no_talent)
    monkeypatch.setattr(interview_routes, "upsert_candidate_talent", no_talent)
    monkeypatch.setattr(candidate_routes, "search_candidate_talent", no_search)
    from app.db import talent_index

    monkeypatch.setattr(talent_index, "db_pool", lambda _url: pool)

    base = runtime.load_db()
    db = {
        **base,
        "users": [
            {
                "id": "u-admin",
                "name": "Platform Admin",
                "email": "admin@hirerighttt.com",
                "role": "admin",
                "status": "active",
            },
            {
                "id": "u-cand",
                "name": "Cand",
                "email": "cand@example.com",
                "role": "jobseeker",
                "status": "active",
            },
            {
                "id": "u-priv",
                "name": "Private Cand",
                "email": "priv@example.com",
                "role": "jobseeker",
                "status": "active",
            },
            {
                "id": "u-rec",
                "name": "Rec Owner",
                "email": "rec@acme.test",
                "role": "employer",
                "status": "active",
                "primaryOrganizationId": "org1",
            },
            {
                "id": "u-rec2",
                "name": "Rec Zero Jobs",
                "email": "rec2@acme.test",
                "role": "employer",
                "status": "active",
                "primaryOrganizationId": "org1",
            },
        ],
        "organizations": [
            {
                "id": "org1",
                "name": "Acme",
                "status": "active",
                "permissions": {"canViewReports": True},
            }
        ],
        "organizationMembers": [
            {"userId": "u-rec", "organizationId": "org1", "role": "recruiter"},
            {"userId": "u-rec2", "organizationId": "org1", "role": "recruiter"},
        ],
        "profiles": {
            "cand@example.com": {
                "fullName": "Cand",
                "resumeText": "Python developer " * 10,
                "resumeStoragePath": "users/u-cand/resume/resume.pdf",
            },
            "priv@example.com": {
                "fullName": "Private Cand",
                "profileVisibility": "private",
                "resumeText": "Confidential resume " * 5,
                "resumeStoragePath": "users/u-priv/resume/resume.pdf",
            },
        },
        "jobs": [
            {
                "id": "job-rec1",
                "organizationId": "org1",
                "title": "Backend Engineer",
                "status": "published",
                "createdByUserId": "u-rec",
                "jobDescription": "Python APIs " * 10,
                "requiredSkills": ["Python"],
                "createdAt": "2026-11-01",
            }
        ],
        "employerApplications": [
            {
                "id": "app-1",
                "organizationId": "org1",
                "jobId": "job-rec1",
                "candidateEmail": "cand@example.com",
                "appliedAt": "2026-11-02T00:00:00Z",
                "data": {"candidateName": "Cand", "jobTitle": "Backend Engineer"},
            },
            {
                "id": "app-priv",
                "organizationId": "org1",
                "jobId": "job-rec1",
                "candidateEmail": "priv@example.com",
                "appliedAt": "2026-11-03T00:00:00Z",
                "data": {"candidateName": "Private Cand", "jobTitle": "Backend Engineer"},
            },
        ],
        "interviewSessions": {
            "sess-priv": {
                "id": "sess-priv",
                "organizationId": "org1",
                "jobId": "job-rec1",
                "email": "priv@example.com",
                "status": "completed",
                "result": {"overall": 82},
            }
        },
        "interviews": {},
        "organizationRequests": [],
    }
    runtime.set_db_cache(db)
    client = TestClient(app)
    yield client, db, pool
    object.__setattr__(config, "database_url", original_url)
    ratelimit.reset_for_tests()
    runtime._SESSION_CACHE.clear()


def _auth(tok: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {tok}"}


# --------------------------------------------------------------------------------------------- 1. Signup reserved admin
@pytest.mark.parametrize(
    "email_input",
    [
        "admin@hirerighttt.com",
        "ADMIN@HIRERIGHTTT.COM",
        "  ADMIN@HIRERIGHTTT.COM ",
        "  Admin@HireRighttt.Com\t",
    ],
)
def test_signup_rejects_reserved_admin_email_variants_with_403(env, email_input):
    client, db, _ = env
    res = client.post(
        "/api/signup",
        json={
            "name": "Attacker",
            "email": email_input,
            "password": "Password123!",
            "phone": "+14155550101",
            "role": "jobseeker",
        },
    )
    assert res.status_code == 403
    msg = res.json().get("detail") or res.json().get("error") or ""
    assert "reserved" in msg.lower()


def test_signup_rejects_admin_email_even_for_employer_role(env):
    client, _, _ = env
    res = client.post(
        "/api/signup",
        json={
            "name": "Fake Employer",
            "email": "  ADMIN@HIRERIGHTTT.COM ",
            "password": "Password123!",
            "phone": "+14155550102",
            "role": "employer",
            "companyName": "Evil Corp",
        },
    )
    assert res.status_code == 403


# --------------------------------------------------------------------------------------------- 2. Admin provision org
def test_admin_provision_rejects_non_admin_with_403(env):
    client, _, _ = env
    res = client.post(
        "/api/admin/organizations/provision",
        headers=_auth("tok-emp"),
        json={"email": "neworg@example.com", "companyName": "NewOrg"},
    )
    assert res.status_code == 403


@pytest.mark.parametrize(
    "admin_email_variant",
    ["admin@hirerighttt.com", "  ADMIN@HIRERIGHTTT.COM "],
)
def test_admin_provision_rejects_platform_admin_email_with_409(env, admin_email_variant):
    client, _, _ = env
    res = client.post(
        "/api/admin/organizations/provision",
        headers=_auth("tok-admin"),
        json={"email": admin_email_variant, "companyName": "AdminOrg"},
    )
    assert res.status_code == 409
    assert "admin" in res.json()["error"].lower()


def test_admin_provision_rejects_existing_candidate_email_with_409(env):
    client, _, _ = env
    res = client.post(
        "/api/admin/organizations/provision",
        headers=_auth("tok-admin"),
        json={"email": "  CAND@EXAMPLE.COM ", "companyName": "CandOrg"},
    )
    assert res.status_code == 409
    assert "candidate" in res.json()["error"].lower()


def test_admin_reprovision_existing_employer_revokes_sessions(env, monkeypatch):
    client, db, _ = env
    # Seed cached sessions for the target employer and an unrelated candidate.
    runtime.remember_session("tok-emp", "rec@acme.test")
    runtime.remember_session("tok-emp-old", "rec@acme.test")
    runtime.remember_session("tok-cand", "cand@example.com")

    forgotten_emails: list[str | None] = []
    orig_forget = runtime.forget_sessions

    def _spy_forget(*, token=None, email=None):
        forgotten_emails.append(email)
        return orig_forget(token=token, email=email)

    monkeypatch.setattr(runtime, "forget_sessions", _spy_forget)

    res = client.post(
        "/api/admin/organizations/provision",
        headers=_auth("tok-admin"),
        json={
            "email": "  REC@ACME.TEST ",
            "companyName": "Acme Updated",
            "permissions": {"canViewReports": False},
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["ok"] is True
    assert body["email"] == "rec@acme.test"
    assert body["companyName"] == "Acme Updated"

    # Existing employer sessions were revoked; unrelated candidate session remains intact.
    assert "rec@acme.test" in forgotten_emails
    assert runtime._cached_session_email("tok-emp") is None
    assert runtime._cached_session_email("tok-emp-old") is None
    assert runtime._cached_session_email("tok-cand") == "cand@example.com"

    emp = next(u for u in db["users"] if u["email"] == "rec@acme.test")
    assert emp["mustChangePassword"] is True
    assert emp["companyName"] == "Acme Updated"


# --------------------------------------------------------------------------------------------- 3. canViewReports enforcement
@pytest.mark.parametrize(
    "path",
    [
        "/api/vendor/candidates",
        "/api/vendor/candidates?scope=org",
        "/api/vendor/candidates?scope=platform",
        "/api/vendor/jobs/job-rec1/candidates",
    ],
)
def test_vendor_candidates_and_job_candidates_enforce_can_view_reports_403(env, path):
    client, db, _ = env
    db["organizations"][0]["permissions"] = {"canViewReports": False}

    res = client.get(path, headers=_auth("tok-emp"))
    assert res.status_code == 403
    msg = res.json().get("detail") or res.json().get("error") or ""
    assert "canViewReports" in msg


def test_vendor_candidates_enforces_can_view_reports_from_settings_permissions(env):
    client, db, _ = env
    db["organizations"][0].pop("permissions", None)
    db["organizations"][0]["settings"] = {"permissions": {"canViewReports": False}}

    assert client.get("/api/vendor/candidates", headers=_auth("tok-emp")).status_code == 403
    assert client.get("/api/vendor/jobs/job-rec1/candidates", headers=_auth("tok-emp")).status_code == 403


def test_vendor_candidates_and_job_candidates_succeed_when_can_view_reports_enabled(env):
    client, db, _ = env
    db["organizations"][0]["permissions"] = {"canViewReports": True}

    res_all = client.get("/api/vendor/candidates?scope=org", headers=_auth("tok-emp"))
    assert res_all.status_code == 200
    assert res_all.json()["total"] == 2

    res_job = client.get("/api/vendor/jobs/job-rec1/candidates", headers=_auth("tok-emp"))
    assert res_job.status_code == 200
    assert res_job.json()["job"]["id"] == "job-rec1"


# --------------------------------------------------------------------------------------------- 4. Recruiter with 0 jobs
def test_recruiter_with_zero_jobs_gets_zero_org_candidates(env):
    client, db, _ = env
    zero_scope = {"createdByUserId": "u-rec2"}
    owner_scope = {"createdByUserId": "u-rec"}

    # Service-level check: recruiter_job_ids == set() returns 0 org candidates.
    zero_roster = asyncio.run(
        list_organization_candidates(db, "org1", "", {"scope": "org"}, zero_scope)
    )
    assert zero_roster == {"total": 0, "candidates": []}

    owner_roster = asyncio.run(
        list_organization_candidates(db, "org1", "", {"scope": "org"}, owner_scope)
    )
    assert owner_roster["total"] == 2

    # HTTP-level check for the 0-job recruiter vs. job owner.
    res_zero = client.get("/api/vendor/candidates?scope=org", headers=_auth("tok-emp2"))
    assert res_zero.status_code == 200
    assert res_zero.json()["total"] == 0
    assert res_zero.json()["candidates"] == []

    # Teammate's job candidates endpoint also hidden from 0-job recruiter.
    res_job = client.get("/api/vendor/jobs/job-rec1/candidates", headers=_auth("tok-emp2"))
    assert res_job.status_code == 404


def test_recruiter_with_zero_jobs_blocked_from_teammates_candidate_documents(env):
    _, db, _ = env
    zero_scope = {"createdByUserId": "u-rec2"}
    owner_scope = {"createdByUserId": "u-rec"}

    # Job owner can view private candidate's documents because they applied/interviewed on u-rec's job.
    assert_vendor_may_view_candidate_documents(db, "org1", "priv@example.com", owner_scope)
    user = assert_vendor_may_open_stored_resume(db, "org1", "u-priv", owner_scope)
    assert user["email"] == "priv@example.com"

    # Teammate with 0 jobs (recruiter_job_ids == set()) is blocked from both app-linked and session-linked private docs.
    with pytest.raises(ValueError) as exc_doc:
        assert_vendor_may_view_candidate_documents(db, "org1", "priv@example.com", zero_scope)
    assert getattr(exc_doc.value, "status", None) == 404

    with pytest.raises(ValueError) as exc_resume:
        assert_vendor_may_open_stored_resume(db, "org1", "u-priv", zero_scope)
    assert getattr(exc_resume.value, "status", None) == 404

    # Even if only an interview session links priv@example.com to job-rec1 (no application), 0-job recruiter is blocked.
    db["employerApplications"] = []
    assert_vendor_may_view_candidate_documents(db, "org1", "priv@example.com", owner_scope)
    with pytest.raises(ValueError) as exc_sess:
        assert_vendor_may_view_candidate_documents(db, "org1", "priv@example.com", zero_scope)
    assert getattr(exc_sess.value, "status", None) == 404
