"""Comprehensive edge-case tests for Job Applications, Re-applications, and Public Job Lookup."""

from __future__ import annotations

from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.routes import jobs_routes
from app.server import runtime
from app.services.vendor.ats_score import compute_ats_score
from app.services.vendor.jobs import create_vendor_job

JD = (
    "We are hiring a Backend Engineer to build FastAPI and PostgreSQL services. "
    "You will design REST APIs, write SQL, deploy with Docker, and maintain unit tests."
)
VALID_RESUME = (
    "Priya Nair\n"
    "Senior Backend Engineer with 5 years of experience in Python, FastAPI, PostgreSQL, and REST APIs. "
    "Built scalable microservices and automated CI/CD pipelines."
)


def _seed_db() -> dict[str, Any]:
    return {
        "users": [
            {
                "id": "u-cand-1",
                "email": "priya@example.com",
                "name": "Priya Nair",
                "role": "jobseeker",
                "status": "active",
            },
            {
                "id": "u-cand-2",
                "email": "arjun@example.com",
                "name": "Arjun Mehta",
                "role": "jobseeker",
                "status": "active",
            },
            {
                "id": "u-vend-1",
                "email": "vendor@example.com",
                "name": "Vendor Admin",
                "role": "employer",
                "status": "active",
            },
        ],
        "profiles": {
            "priya@example.com": {
                "fullName": "Priya Nair",
                "currentRole": "Backend Engineer",
                "totalExperience": "5",
                "contactPhone": "+91-9000000001",
            }
        },
        "jobs": [],
        "employerApplications": [],
        "applications": {},
        "interviews": {},
        "employerApplicationAlerts": {},
    }


def _create_job(db: dict[str, Any], *, status: str = "active") -> dict[str, Any]:
    job = create_vendor_job(
        db,
        "org-1",
        "u-vend-1",
        {
            "title": "Backend Engineer",
            "jobDescription": JD,
            "requiredSkills": ["Python", "FastAPI", "PostgreSQL", "Docker"],
            "company": "Acme Fintech",
            "roleTrack": "Backend Engineer",
            "experienceLevel": "3-5 Years",
            "location": "Bengaluru",
        },
    )
    job["status"] = status
    return job


def _setup_env(
    monkeypatch: pytest.MonkeyPatch,
    db: dict[str, Any],
    *,
    auth_email: str = "priya@example.com",
    rate_limit_ok: bool = True,
    use_real_ats: bool = False,
) -> dict[str, Any]:
    state = {"current_email": auth_email, "eval_calls": 0}

    async def fake_auth_email(_request: Any) -> str:
        return state["current_email"]

    async def fake_eval(
        *,
        resume_text: str,
        job_description: str,
        required_skills: list[str],
        role_title: str | None = None,
    ) -> dict[str, Any]:
        state["eval_calls"] += 1
        if use_real_ats:
            return compute_ats_score(
                {
                    "resumeText": resume_text,
                    "jobDescription": job_description,
                    "requiredSkills": required_skills,
                }
            )
        return {
            "atsScore": 86,
            "jdMatchScore": 82,
            "primarySkills": ["Python", "FastAPI", "PostgreSQL"],
            "matchedSkills": ["Python", "FastAPI", "PostgreSQL"],
            "missingSkills": ["Docker"],
            "strengths": ["Strong Python & FastAPI background"],
            "gaps": ["Docker not mentioned"],
            "summary": "Strong backend match.",
            "confidence": "high",
            "aiEnhanced": True,
        }

    async def async_noop(_db: Any = None) -> None:
        return None

    monkeypatch.setattr(runtime, "load_db", lambda: db)
    monkeypatch.setattr(runtime, "save_db", async_noop)
    monkeypatch.setattr(runtime, "rate_limit", lambda *_a, **_k: rate_limit_ok)
    monkeypatch.setattr(runtime, "require_auth_email", fake_auth_email)
    monkeypatch.setattr(jobs_routes, "persistence_ready", lambda _url: False)
    monkeypatch.setattr(jobs_routes.ai_eval, "evaluate_resume_against_jd", fake_eval)
    return state


# ---------------------------------------------------------------------------
# 1. Valid candidate job application with resume, skills, and ATS computation
# ---------------------------------------------------------------------------


def test_valid_candidate_application_with_ats_and_skills(monkeypatch: pytest.MonkeyPatch) -> None:
    db = _seed_db()
    job = _create_job(db)
    _setup_env(monkeypatch, db, use_real_ats=True)

    with TestClient(app) as client:
        res = client.post(
            f"/api/jobs/public/{job['shareableCode']}/apply",
            json={
                "resumeText": VALID_RESUME,
                "resumeName": "priya_cv.pdf",
                "source": "shared_link",
            },
        )

    assert res.status_code == 201
    body = res.json()
    assert body["applicationId"]
    assert body["organizationId"] == "org-1"
    assert body["job"]["id"] == job["id"]
    assert body["candidateApplication"]["jobId"] == job["id"]

    ats = body["ats"]
    assert isinstance(ats["atsScore"], (int, float))
    assert isinstance(ats["jdMatchScore"], (int, float))
    matched_lower = {s.lower() for s in ats["matchedSkills"]}
    missing_lower = {s.lower() for s in ats["missingSkills"]}
    assert {"python", "fastapi", "postgresql"} <= matched_lower
    assert "docker" in missing_lower

    assert len(db["employerApplications"]) == 1
    assert len(db["applications"]["priya@example.com"]) == 1


def test_valid_application_via_company_slug_route_and_trimmed_email(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db = _seed_db()
    job = _create_job(db)
    _setup_env(monkeypatch, db)

    with TestClient(app) as client:
        res = client.post(
            f"/api/jobs/public/{job['companySlug']}/{job['shareableCode']}/apply",
            json={
                "candidateEmail": "  PRIYA@EXAMPLE.COM ",
                "resumeText": VALID_RESUME,
                "source": "job_board",
            },
        )

    assert res.status_code == 201
    body = res.json()
    assert body["ats"]["atsScore"] == 86
    assert body["ats"]["aiEnhanced"] is True


def test_application_mismatched_candidate_email_returns_403(monkeypatch: pytest.MonkeyPatch) -> None:
    db = _seed_db()
    job = _create_job(db)
    _setup_env(monkeypatch, db, auth_email="priya@example.com")

    with TestClient(app) as client:
        res = client.post(
            f"/api/jobs/public/{job['shareableCode']}/apply",
            json={
                "candidateEmail": "arjun@example.com",
                "resumeText": VALID_RESUME,
            },
        )

    assert res.status_code == 403
    assert "match" in res.json()["error"].lower()
    assert db["employerApplications"] == []


# ---------------------------------------------------------------------------
# 2. Duplicate re-application returning alreadyApplied: True, applicationId, ats
# ---------------------------------------------------------------------------


def test_duplicate_reapplication_returns_already_applied_with_ats(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db = _seed_db()
    job = _create_job(db)
    state = _setup_env(monkeypatch, db)

    with TestClient(app) as client:
        first = client.post(
            f"/api/jobs/public/{job['shareableCode']}/apply",
            json={"resumeText": VALID_RESUME, "source": "shared_link"},
        )
        assert first.status_code == 201
        first_body = first.json()

        # Re-apply via company_slug route as well
        second = client.post(
            f"/api/jobs/public/{job['companySlug']}/{job['shareableCode']}/apply",
            json={"resumeText": VALID_RESUME, "source": "job_board"},
        )

    assert second.status_code == 200
    second_body = second.json()
    assert second_body["alreadyApplied"] is True
    assert second_body["applicationId"] == first_body["applicationId"]
    assert second_body["organizationId"] == "org-1"
    assert second_body["ats"]["atsScore"] == 86
    assert second_body["ats"]["jdMatchScore"] == 82
    assert "Python" in second_body["ats"]["matchedSkills"]
    assert state["eval_calls"] == 1
    assert len(db["employerApplications"]) == 1


# ---------------------------------------------------------------------------
# 3. Non-existent job (404), closed/archived/draft job (410), malformed/empty (400/422)
# ---------------------------------------------------------------------------


def test_apply_to_nonexistent_job_returns_404(monkeypatch: pytest.MonkeyPatch) -> None:
    db = _seed_db()
    _setup_env(monkeypatch, db)

    with TestClient(app) as client:
        res = client.post(
            "/api/jobs/public/nonexistent-code-999/apply",
            json={"resumeText": VALID_RESUME},
        )

    assert res.status_code == 404
    assert "not found" in res.json()["error"].lower()


@pytest.mark.parametrize("inactive_status", ["closed", "archived", "draft"])
def test_apply_to_inactive_job_returns_410(
    monkeypatch: pytest.MonkeyPatch, inactive_status: str
) -> None:
    db = _seed_db()
    job = _create_job(db, status=inactive_status)
    _setup_env(monkeypatch, db)

    with TestClient(app) as client:
        res = client.post(
            f"/api/jobs/public/{job['shareableCode']}/apply",
            json={"resumeText": VALID_RESUME},
        )

    assert res.status_code == 410
    body = res.json()
    assert body["code"] == "JOB_CLOSED"
    assert body["job"]["status"] == inactive_status
    assert db["employerApplications"] == []


@pytest.mark.parametrize(
    "payload",
    [
        {},
        {"resumeText": ""},
        {"resumeText": "Too short resume"},
        {"resumeText": "   " * 20},
        {"resumeText": "x" * 100_001},
    ],
)
def test_apply_with_empty_or_invalid_resume_length_returns_400(
    monkeypatch: pytest.MonkeyPatch, payload: dict[str, Any]
) -> None:
    db = _seed_db()
    job = _create_job(db)
    _setup_env(monkeypatch, db)

    with TestClient(app) as client:
        res = client.post(
            f"/api/jobs/public/{job['shareableCode']}/apply",
            json=payload,
        )

    assert res.status_code == 400
    assert "resume" in res.json()["error"].lower()
    assert db["employerApplications"] == []


def test_apply_with_malformed_json_or_wrong_field_type_returns_400(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db = _seed_db()
    job = _create_job(db)
    _setup_env(monkeypatch, db)

    with TestClient(app) as client:
        malformed = client.post(
            f"/api/jobs/public/{job['shareableCode']}/apply",
            content="{not-valid-json",
            headers={"content-type": "application/json"},
        )
        wrong_type = client.post(
            f"/api/jobs/public/{job['shareableCode']}/apply",
            json={"resumeText": ["not", "a", "string"]},
        )

    assert malformed.status_code == 400
    assert wrong_type.status_code == 400
    assert db["employerApplications"] == []


def test_apply_rate_limited_returns_429(monkeypatch: pytest.MonkeyPatch) -> None:
    db = _seed_db()
    job = _create_job(db)
    _setup_env(monkeypatch, db, rate_limit_ok=False)

    with TestClient(app) as client:
        res = client.post(
            f"/api/jobs/public/{job['shareableCode']}/apply",
            json={"resumeText": VALID_RESUME},
        )

    assert res.status_code == 429


# ---------------------------------------------------------------------------
# 4. Employer account attempting to apply as a candidate
# ---------------------------------------------------------------------------


def test_employer_account_cannot_apply_to_job(monkeypatch: pytest.MonkeyPatch) -> None:
    db = _seed_db()
    job = _create_job(db)
    _setup_env(monkeypatch, db, auth_email="vendor@example.com")

    with TestClient(app) as client:
        res = client.post(
            f"/api/jobs/public/{job['shareableCode']}/apply",
            json={"resumeText": VALID_RESUME},
        )

    assert res.status_code == 403
    assert "employer" in res.json()["error"].lower()
    assert db["employerApplications"] == []


def test_employer_account_blocked_from_candidate_job_alerts(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db = _seed_db()
    _setup_env(monkeypatch, db, auth_email="vendor@example.com")

    with TestClient(app) as client:
        res = client.get("/api/candidate/job-alerts")

    assert res.status_code == 403


# ---------------------------------------------------------------------------
# 5. Public job lookup (GET /api/jobs/public/{code})
# ---------------------------------------------------------------------------


def test_public_job_lookup_active_code_and_company_slug(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db = _seed_db()
    job = _create_job(db)
    _setup_env(monkeypatch, db)

    with TestClient(app) as client:
        by_code = client.get(f"/api/jobs/public/{job['shareableCode']}")
        by_upper_code = client.get(f"/api/jobs/public/{job['shareableCode'].upper()}")
        by_slug = client.get(f"/api/jobs/public/{job['companySlug']}/{job['shareableCode']}")

    assert by_code.status_code == 200
    assert by_code.json()["job"]["id"] == job["id"]
    assert by_code.json()["job"]["title"] == "Backend Engineer"
    assert by_upper_code.status_code == 200
    assert by_upper_code.json()["job"]["id"] == job["id"]
    assert by_slug.status_code == 200
    assert by_slug.json()["job"]["id"] == job["id"]


def test_public_job_lookup_nonexistent_returns_404(monkeypatch: pytest.MonkeyPatch) -> None:
    db = _seed_db()
    _setup_env(monkeypatch, db)

    with TestClient(app) as client:
        res = client.get("/api/jobs/public/missing-job-code")

    assert res.status_code == 404
    assert "not found" in res.json()["error"].lower()


@pytest.mark.parametrize("inactive_status", ["closed", "archived", "draft"])
def test_public_job_lookup_inactive_returns_410(
    monkeypatch: pytest.MonkeyPatch, inactive_status: str
) -> None:
    db = _seed_db()
    job = _create_job(db, status=inactive_status)
    _setup_env(monkeypatch, db)

    with TestClient(app) as client:
        res = client.get(f"/api/jobs/public/{job['shareableCode']}")

    assert res.status_code == 410
    assert res.json()["code"] == "JOB_CLOSED"
    assert res.json()["job"]["status"] == inactive_status
