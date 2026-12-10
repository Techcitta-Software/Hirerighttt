"""Tests for scoring completed interviews when all questions are skipped/empty."""

from __future__ import annotations

from tests.test_security_fixes import CONSENT, _auth, env  # noqa: F401  (pytest fixture)


def test_skip_all_questions_returns_valid_zero_report(env):
    client, db, _pool = env
    started = client.post(
        "/api/interview/start",
        headers=_auth("tok-cand"),
        json={"consent": CONSENT, "role": "Backend Developer", "level": "Fresher"},
    )
    assert started.status_code == 200, started.text
    sid = started.json()["sessionId"]
    qs = started.json()["questions"][:6]
    assert len(qs) == 6

    # Ensure the session has exactly 6 questions and all 6 answers are empty/skipped.
    db["interviewSessions"][sid]["questions"] = qs

    res = client.post(
        "/api/interview/score",
        headers=_auth("tok-cand"),
        json={
            "sessionId": sid,
            "role": "Backend Developer",
            "level": "Fresher",
            "questions": qs,
            "answers": [""] * 6,
        },
    )
    assert res.status_code == 200, res.text
    body = res.json()
    iv = body["interview"]

    assert iv["overall"] == 0
    assert isinstance(iv.get("categories"), list) and len(iv["categories"]) > 0
    assert isinstance(iv.get("strengths"), list)
    assert isinstance(iv.get("improvements"), list) and len(iv["improvements"]) > 0

    scorecard = iv.get("scorecard")
    assert isinstance(scorecard, dict)
    assert scorecard["sessionStats"]["overallInterviewScore"] == 0
    assert scorecard["sessionStats"]["questionCount"] == 6
    assert "0/100" in scorecard["bandInterpretation"]
    assert len(scorecard["qaRows"]) == 6
    assert all(row["questionScore"] == 0 for row in scorecard["qaRows"])

    # Session is persisted as completed with the 0/100 report.
    session = db["interviewSessions"][sid]
    assert session["status"] == "completed"
    assert isinstance(session.get("result"), dict)
    assert session["result"]["overall"] == 0
