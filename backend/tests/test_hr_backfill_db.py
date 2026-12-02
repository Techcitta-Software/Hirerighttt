"""P2 (Back-fill): hr.sync_from_legacy() + the Appendix C checks on synthetic legacy rows. Skipped without
TEST_DATABASE_URL. Everything runs in ONE transaction that is rolled back, so the shared test database is unchanged."""

from __future__ import annotations

import json
import os

import pytest

pytestmark = pytest.mark.skipif(not os.environ.get("TEST_DATABASE_URL"), reason="TEST_DATABASE_URL not set")

P = "hrt"  # prefix of every synthetic legacy id / e-mail (domain example.test)


def _seed(c) -> None:
    def ex(sql, *args):
        c.execute(sql, args)

    ex("INSERT INTO organizations (id, name, slug) VALUES (%s, 'HRT Org', %s)", f"{P}-org", f"{P}-org")
    users = [  # id, email, role, phone
        (f"{P}-emp", f"{P}.emp@example.test", "employer", None),
        (f"{P}-c1", f" {P}.C1@Example.test ", "jobseeker", "98765 43210"),
        (f"{P}-c2", f"{P}.c2@example.test", "jobseeker", "+919876543210"),  # same number, newer account
        (f"{P}-c3", f"{P}.c3@example.test", "jobseeker", "12-34"),  # not normalisable
    ]
    for i, (uid, email, role, phone) in enumerate(users):
        ex(
            "INSERT INTO users (id, email, name, password_hash, role, phone, primary_organization_id, created_at) "
            "VALUES (%s, %s, %s, 'scrypt$x$y', %s, %s, %s, now() - make_interval(days => %s))",
            uid, email, f"User {i}", role, phone, f"{P}-org" if role == "employer" else None, 10 - i,
        )
    ex("INSERT INTO organization_members (id, organization_id, user_id, role) VALUES (%s, %s, %s, 'owner')",
       f"{P}-m1", f"{P}-org", f"{P}-emp")
    ex(
        "INSERT INTO jobs (id, organization_id, created_by_user_id, title, company, shareable_code, status, "
        "required_skills) VALUES (%s, %s, %s, 'Backend Engineer', 'HRT', %s, 'active', %s::jsonb)",
        f"{P}-job", f"{P}-org", f"{P}-emp", f"{P.upper()}CODE", json.dumps(["Python", {"name": "SQL"}, "python"]),
    )
    ex(
        "INSERT INTO profiles (email, user_id, data) VALUES (%s, %s, %s::jsonb)",
        f"{P}.c1@example.test", f"{P}-c1",
        json.dumps({
            "profileVisibility": "organization_only", "skills": ["Python", "SQL", "python"],
            "workExperiences": [{"company": "A", "jobTitle": "Dev", "startDate": "2020-01", "endDate": "2019-01"}],
            "education": [{"institution": "IIT", "startYear": "2015", "endYear": "2019"}],
            "resumeStoragePath": f"resumes/{P}-c1/cv.pdf", "resumeText": "text", "resumeName": "cv.pdf",
            "completedSteps": 3.0, "selfRating": 7.6,
        }),
    )
    ex("INSERT INTO profiles (email, user_id, data) VALUES (%s, %s, '{}'::jsonb)", f"{P}.c2@example.test", f"{P}-c2")
    ex(
        "INSERT INTO employer_applications (id, organization_id, job_id, candidate_user_id, candidate_email, status, data)"
        " VALUES (%s, %s, %s, %s, %s, 'new', %s::jsonb)",
        f"{P}-app", f"{P}-org", f"{P}-job", f"{P}-c1", f"{P}.c1@example.test", json.dumps({"atsScore": 81.4}),
    )
    session = {
        "status": "completed", "agent": "jd-first-v2", "role": "Backend Engineer", "inviteToken": f"{P}-tok",
        "questions": [{"text": "Q1?"}, {"text": "Q2?"}, {"text": "Q3?"}],
        "history": [{"question": "Q1?", "answer": "an answer"}, {"question": "Q2 rephrased", "answer": ""}],
        "reviewEvents": [{"id": "e1", "eventType": "face_missing", "severity": "warn", "timestamp": "2026-11-01T10:00:00Z"},
                         {"eventType": "tab_switch", "severity": "odd"}],
        "consent": {"version": "v2", "recording": True, "ip": "203.0.113.9"},
        "integrity": {"faceViolations": 2, "banned": False},
        "result": {"overall": 72, "categories": [{"label": "Depth", "score": 70}, {"label": "Clarity", "score": 74}],
                   "answers": [{"question": "Q1?", "score": 80}, {"question": "Q2 rephrased", "score": 0}],
                   "strengths": ["clear"], "date": "2026-11-01T10:30:00Z"},
    }
    ex(
        "INSERT INTO interview_sessions (session_id, email, user_id, organization_id, job_id, application_id, data) "
        "VALUES (%s, %s, %s, %s, %s, %s, %s::jsonb)",
        f"{P}-s1", f"{P}.c1@example.test", f"{P}-c1", f"{P}-org", f"{P}-job", f"{P}-app", json.dumps(session),
    )
    ex(
        "INSERT INTO interview_sessions (session_id, email, user_id, data) VALUES (%s, %s, %s, %s::jsonb)",
        f"{P}-s2", f"{P}.c2@example.test", f"{P}-c2", json.dumps({"status": "active", "history": []}),
    )
    ex("INSERT INTO interview_results (email, user_id, overall, data) VALUES (%s, %s, 72, %s::jsonb)",
       f"{P}.c1@example.test", f"{P}-c1", json.dumps({"sessionId": f"{P}-s1"}))
    ex(
        "INSERT INTO interview_invites (token, organization_id, job_id, candidate_email, scheduled_start, scheduled_end,"
        " context_json, reminder_24h_sent_at) VALUES (%s, %s, %s, %s, now() + interval '2 days', now() + interval '3 days',"
        " %s::jsonb, now())",
        f"{P}-tok", f"{P}-org", f"{P}-job", f"{P}.c1@example.test", json.dumps({"joinWindowMinutes": 15}),
    )
    ex(  # an open invite with neither org nor job: an orphan, listed and not copied
        "INSERT INTO interview_invites (token, candidate_email, scheduled_start, scheduled_end) "
        "VALUES (%s, %s, now(), now() + interval '1 day')", f"{P}-tok-orphan", f"{P}.c3@example.test",
    )
    ex(
        "INSERT INTO interview_recordings (id, tenant_id, interview_id, candidate_id, candidate_email, s3_object_key, "
        "original_filename, content_type, status) VALUES (%s, 'platform', %s, %s, %s, %s, 'r.webm', 'video/webm', 'uploaded')",
        f"{P}-rec", f"{P}-s1", f"{P}-c1", f"{P}.c1@example.test", f"recordings/{P}-s1/r.webm",
    )
    ex(
        "INSERT INTO interview_artifacts (id, tenant_id, interview_id, candidate_email, artifact_type, s3_object_key, "
        "content_type) VALUES (%s, 'platform', %s, %s, 'report', %s, 'application/pdf')",
        f"{P}-art", f"{P}-s1", f"{P}.c1@example.test", f"reports/{P}-s1/report.pdf",
    )
    ex(
        "INSERT INTO interview_retake_payments (id, email, provider_order_id, amount_paise, status, used_session_id) "
        "VALUES (%s, %s, %s, 0, 'free_used', %s)", f"{P}-pay", f"{P}.c2@example.test", f"{P}-order", f"{P}-s2",
    )
    ex("INSERT INTO app_kv (namespace, key, data) VALUES ('candidate_alerts', %s, %s::jsonb)",
       f"{P}.c1@example.test", json.dumps([{"id": "a1", "jobId": f"{P}-job", "title": "New job", "read": True}]))
    ex("INSERT INTO audit_logs (action, user_id, entity_type, entity_id, meta) VALUES ('auth.login', %s, 'user', %s, "
       "%s::jsonb)", f"{P}-c1", f"{P}-c1", json.dumps({"ip": "203.0.113.9", "ok": True}))


@pytest.fixture
def conn():
    import psycopg

    from app.db.apply_schema import apply_schema

    with psycopg.connect(os.environ["TEST_DATABASE_URL"]) as c:
        apply_schema(c)
        c.commit()
        _seed(c)
        c.execute("SELECT set_config('hr.s3_bucket', 'test-bucket', true)")
        yield c
        c.rollback()


def _one(c, sql, *args):
    return c.execute(sql, args).fetchone()


def _lid(kind, legacy):
    from app.data.ids import legacy_uuid

    return legacy_uuid(kind, legacy)


def test_backfill_passes_every_appendix_c_parity_check(conn):
    from app.data.tools.hr_verify import run_checks

    result = _one(conn, "SELECT hr.sync_from_legacy()")[0]
    assert result["orphan_invites_without_org"] >= 1 and result["orphan_phones_unparsed"] >= 1
    report = run_checks(conn)
    assert report["ok"], report["failures"]
    assert all(n == 0 for n in report["parity_mismatches"].values())
    assert report["orphans"]["invite without org"] >= 1


def test_backfill_is_idempotent(conn):
    from app.data.tools.hr_verify import run_checks

    def counts():
        tables = [r[0] for r in conn.execute(
            "SELECT table_name FROM information_schema.tables WHERE table_schema = 'hr' AND table_type = 'BASE TABLE'")]
        return {t: _one(conn, f"SELECT count(*) FROM hr.{t}")[0] for t in tables}

    first = _one(conn, "SELECT hr.sync_from_legacy()")[0]
    c1 = counts()
    second = _one(conn, "SELECT hr.sync_from_legacy()")[0]
    assert counts() == c1
    assert second["audit_events_new"] == 0  # append-only facts are not duplicated
    assert {k: v for k, v in first.items() if k != "audit_events_new"} == \
           {k: v for k, v in second.items() if k != "audit_events_new"}
    assert run_checks(conn)["ok"]


def test_value_mapping_rules(conn):
    _one(conn, "SELECT hr.sync_from_legacy()")
    c1, c2, c3 = _lid("user", f"{P}-c1"), _lid("user", f"{P}-c2"), _lid("user", f"{P}-c3")
    # e-mail normalised, jobseeker -> candidate, older account keeps the shared phone (D6)
    assert _one(conn, "SELECT email, account_type, phone_e164 FROM hr.users WHERE id = %s", c1) == \
        (f"{P}.c1@example.test", "candidate", "+919876543210")
    assert _one(conn, "SELECT phone_e164 FROM hr.users WHERE id = %s", c2)[0] is None
    assert _one(conn, "SELECT phone_e164 FROM hr.users WHERE id = %s", c3)[0] is None
    # visibility collapsed (D5); a candidate without a legacy profile still gets one
    assert _one(conn, "SELECT visibility FROM hr.candidate_profiles WHERE user_id = %s", c1)[0] == "private"
    assert _one(conn, "SELECT visibility FROM hr.candidate_profiles WHERE user_id = %s", c3)[0] == "visible"
    # job active -> published with a published_at; skills de-duplicated case-insensitively
    assert _one(conn, "SELECT status, published_at IS NOT NULL, share_code FROM hr.jobs WHERE legacy_id = %s",
                f"{P}-job") == ("published", True, f"{P}code")
    assert _one(conn, "SELECT count(*) FROM hr.job_skills WHERE job_id = %s", _lid("job", f"{P}-job"))[0] == 2
    # application new -> applied, ATS score copied
    assert _one(conn, "SELECT a.status, s.ats_score FROM hr.applications a JOIN hr.application_assessments s "
                      "ON s.application_id = a.id WHERE a.legacy_id = %s", f"{P}-app") == ("applied", 81)
    # resume file registered with the bucket from hr.s3_bucket; end date before start date dropped
    assert _one(conn, "SELECT bucket, kind FROM hr.files WHERE object_key = %s", f"resumes/{P}-c1/cv.pdf") == \
        ("test-bucket", "resume")
    assert _one(conn, "SELECT end_on FROM hr.candidate_work_experiences WHERE candidate_user_id = %s", c1)[0] is None


def test_interview_is_decomposed_and_report_kept_verbatim(conn):
    _one(conn, "SELECT hr.sync_from_legacy()")
    iv = _lid("interview", f"{P}-s1")
    row = _one(conn, "SELECT kind, engine, organization_id IS NOT NULL, job_id IS NOT NULL, invitation_id IS NOT NULL, "
                     "status FROM hr.interviews WHERE id = %s", iv)
    assert row == ("invitation", "jd_first", True, True, True, "completed")
    assert _one(conn, "SELECT count(*) FROM hr.interview_questions WHERE interview_id = %s", iv)[0] == 3
    turns = conn.execute("SELECT turn_number, question_id IS NOT NULL, answer_status FROM hr.interview_turns "
                         "WHERE interview_id = %s ORDER BY turn_number", (iv,)).fetchall()
    assert turns == [(1, True, "answered"), (2, False, "skipped")]  # rephrased question: no link, text kept
    assert _one(conn, "SELECT count(*) FROM hr.turn_evaluations e JOIN hr.interview_turns t ON t.id = e.turn_id "
                      "WHERE t.interview_id = %s", iv)[0] == 2
    events = conn.execute("SELECT client_event_id, event_type, severity FROM hr.proctoring_events "
                          "WHERE interview_id = %s ORDER BY client_event_id", (iv,)).fetchall()
    assert events == [("e1", "FACE_MISSING", "warn"), ("legacy-2", "TAB_SWITCH", "warn")]
    doc, score = _one(conn, "SELECT document, overall_score FROM hr.interview_reports WHERE interview_id = %s", iv)
    legacy = _one(conn, "SELECT data->'result' FROM interview_sessions WHERE session_id = %s", f"{P}-s1")[0]
    assert doc == legacy and score == 72
    assert _one(conn, "SELECT pdf_file_id IS NOT NULL FROM hr.interview_reports WHERE interview_id = %s", iv)[0]
    # career interview (no org) consumed the free credit
    assert _one(conn, "SELECT kind FROM hr.interviews WHERE id = %s", _lid("interview", f"{P}-s2"))[0] == "career"
    assert _one(conn, "SELECT source, consumed_by_interview_id = %s FROM hr.interview_credits WHERE legacy_id = %s",
                _lid("interview", f"{P}-s2"), f"{P}-pay") == ("free_tier", True)


def test_raw_ips_are_not_copied(conn):
    """D15: consent IP and audit meta.ip stay behind in legacy."""
    _one(conn, "SELECT hr.sync_from_legacy()")
    consent_cols = {r[0] for r in conn.execute(
        "SELECT column_name FROM information_schema.columns WHERE table_schema = 'hr' AND table_name = 'interview_consents'")}
    assert not any("ip" == c or c.endswith("_ip") for c in consent_cols)
    assert _one(conn, "SELECT count(*) FROM hr.interview_consents WHERE interview_id = %s",
                _lid("interview", f"{P}-s1"))[0] == 1
    details = _one(conn, "SELECT details FROM hr.audit_events e JOIN audit_logs l ON l.id = e.legacy_id "
                         "WHERE l.entity_id = %s", f"{P}-c1")[0]
    assert "ip" not in details and details.get("ok") is True
    assert _one(conn, "SELECT count(*) FROM hr.notifications WHERE recipient_user_id = %s AND read_at IS NOT NULL",
                _lid("user", f"{P}-c1"))[0] == 1
