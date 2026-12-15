"""Onboarding lock tests: starting an interview or booking a slot prevents returning to onboarding."""

from __future__ import annotations

from app.routes import auth_node
from app.server import runtime
from tests.test_interview_session_lifecycle import batch_calls, _start  # noqa: F401
from tests.test_security_fixes import _auth, env  # noqa: F401


def test_entering_interview_marks_onboarding_complete_in_profile_and_me(env, batch_calls):
    client, db, _pool = env
    db["profiles"]["cand@example.com"] = {
        "completedSteps": 3,
        "resumeName": "Resume.pdf",
        "resumeText": "Senior Python and React engineer building backend APIs and cloud web services.",
    }

    sid = _start(client).json()["sessionId"]
    # Preparing (pending) does not finish onboarding yet; entering (active) does.
    assert client.post("/api/interview/enter", headers=_auth("tok-cand"), json={"sessionId": sid}).status_code == 200
    assert db["profiles"]["cand@example.com"]["completedSteps"] == 5

    me = client.get("/api/me", headers=_auth("tok-cand"))
    assert me.status_code == 200
    assert me.json()["profile"]["completedSteps"] == 5
    assert me.json()["hasStartedInterview"] is True


def test_me_reports_started_interview_even_if_legacy_profile_steps_below_five(env, batch_calls, monkeypatch):
    client, db, _pool = env
    db["profiles"]["cand@example.com"] = {
        "completedSteps": 3,
        "resumeName": "Resume.pdf",
        "resumeText": "Senior Python and React engineer building backend APIs and cloud web services.",
    }
    sid = _start(client).json()["sessionId"]
    db["interviewSessions"][sid]["status"] = "active"

    # Simulate calling /api/me for a legacy account whose completedSteps remained < 5 despite active interview.
    monkeypatch.setattr(auth_node.runtime, "load_db", lambda: db)
    me = client.get("/api/me", headers=_auth("tok-cand"))
    assert me.status_code == 200
    assert me.json()["hasStartedInterview"] is True


def test_booking_helper_marks_onboarding_complete_with_schedule_note():
    db: dict = {"profiles": {"u@example.com": {"completedSteps": 3}}}
    changed = runtime.mark_candidate_onboarding_complete(
        db, "u@example.com", interview_notes="Scheduled: 2027-01-01T10:00:00Z"
    )
    assert changed is True
    assert db["profiles"]["u@example.com"]["completedSteps"] == 5
    assert db["profiles"]["u@example.com"]["interviewNotes"] == "Scheduled: 2027-01-01T10:00:00Z"


def test_next_uses_interactive_adaptive_turn_with_planned_fallback_when_answered(env, batch_calls, monkeypatch):
    from app.routes import interview_routes

    client, _db, _pool = env
    start = _start(client).json()
    sid = start["sessionId"]
    first_q = start["questions"][0]
    planned_q2 = start["questions"][1]

    adaptive_calls: list[dict] = []

    async def fake_adaptive(payload):
        adaptive_calls.append(payload)
        return {"text": "Why did you choose PostgreSQL pooling in that project?", "focus": "follow-up"}

    monkeypatch.setattr(interview_routes.ia, "generate_adaptive_question", fake_adaptive)
    res = client.post(
        "/api/interview/next",
        headers=_auth("tok-cand"),
        json={
            "sessionId": sid,
            "questionIndex": 0,
            "lastQuestion": first_q,
            "lastAnswer": "I built an API backed by PostgreSQL with connection pooling.",
            "history": [],
        },
    )
    assert res.status_code == 200, res.text
    assert res.json()["question"]["text"] == "Why did you choose PostgreSQL pooling in that project?"
    assert len(adaptive_calls) == 1
    assert adaptive_calls[0]["plannedQuestion"]["text"] == planned_q2["text"]
    assert _db["interviewSessions"][sid]["questions"][1]["text"] == "Why did you choose PostgreSQL pooling in that project?"
    assert len(_db["interviewSessions"][sid]["questions"]) == len(start["questions"])

    # If live adaptive generation fails, /api/interview/next falls back seamlessly to the planned question.
    async def broken_adaptive(_payload):
        raise RuntimeError("transient LLM timeout")

    monkeypatch.setattr(interview_routes.ia, "generate_adaptive_question", broken_adaptive)
    res2 = client.post(
        "/api/interview/next",
        headers=_auth("tok-cand"),
        json={
            "sessionId": sid,
            "questionIndex": 1,
            "lastQuestion": res.json()["question"],
            "lastAnswer": "We used PgBouncer in transaction pooling mode.",
        },
    )
    assert res2.status_code == 200, res2.text
    assert res2.json()["question"]["text"] == start["questions"][2]["text"]
