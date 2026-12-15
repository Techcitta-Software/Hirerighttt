"""B1: a recorded answer is never replaced by an empty one.

After a failed next-question load the candidate stayed on the answered question; a later Skip / Submit sent "" for the
same index and the server overwrote the real answer. The latency plan also sends /answer and /next in parallel for a
live follow-up question, so /next records the answer the same way (with the same guard and the advance reason).
No real database or LLM is used.
"""

from __future__ import annotations

from app.routes import interview_routes
from app.services import interview_session_lifecycle as ivlife
from tests.test_interview_session_lifecycle import _start, batch_calls  # noqa: F401  (pytest fixture)
from tests.test_security_fixes import _auth, env  # noqa: F401  (pytest fixture)


def test_record_answer_never_replaces_a_saved_answer_with_an_empty_one():
    session = {"questions": [{"text": "Q1 about APIs"}, {"text": "Q2 about caching"}, {"text": "Q3 about queues"}]}
    ivlife.record_answer(session, 0, None, "I designed the REST API.", advance_reason="voice-complete")
    ivlife.record_answer(session, 1, None, "We cached sessions in Redis.", advance_reason="voice-complete")
    # Skip / Submit after a failed next-question load: empty, for an index that already has an answer.
    history = ivlife.record_answer(session, 0, None, "", advance_reason="skip")
    assert [t["answer"] for t in history] == ["I designed the REST API.", "We cached sessions in Redis."]
    assert history[0]["advanceReason"] == "voice-complete"
    ivlife.record_answer(session, 0, None, "   ", advance_reason="submit")
    assert session["history"][0]["answer"] == "I designed the REST API."
    # Skip after a failed next-question load resends the SAVED answer: it keeps its original reason, and the
    # later turns stay.
    history = ivlife.record_answer(session, 0, None, "I designed the REST API.", advance_reason="skip")
    assert history[0]["advanceReason"] == "voice-complete"
    assert [t["answer"] for t in history] == ["I designed the REST API.", "We cached sessions in Redis."]
    # A real (longer) answer for the same index still replaces it; an empty answer for a NEW index is a real skip.
    ivlife.record_answer(session, 1, None, "We cached sessions in Redis with a 15 minute TTL.")
    assert session["history"][1]["answer"].endswith("TTL.")
    ivlife.record_answer(session, 2, None, "", advance_reason="skip")
    assert session["history"][2] == {"question": {"text": "Q3 about queues"}, "answer": "", "advanceReason": "skip"}


def test_answer_endpoint_keeps_the_saved_answer_when_an_empty_one_follows(env, batch_calls):  # noqa: F811
    client, db, _pool = env
    started = _start(client).json()
    sid = started["sessionId"]
    q0 = started["questions"][0]

    def answer(text: str, reason: str):
        return client.post(
            "/api/interview/answer",
            headers=_auth("tok-cand"),
            json={"sessionId": sid, "questionIndex": 0, "question": q0, "answer": text, "advanceReason": reason},
        )

    assert answer("I migrated the monolith to services.", "voice-complete").status_code == 200
    assert answer("", "skip").status_code == 200
    turn = db["interviewSessions"][sid]["history"][0]
    assert turn["answer"] == "I migrated the monolith to services."
    assert turn["advanceReason"] == "voice-complete"


def test_next_records_the_answer_with_its_reason_and_the_same_guard(env, batch_calls, monkeypatch):  # noqa: F811
    client, db, _pool = env
    started = _start(client).json()
    sid = started["sessionId"]
    q0 = started["questions"][0]

    async def fake_next(_payload):
        return {"text": "A live follow-up question about the migration you described?", "focus": "follow-up"}

    monkeypatch.setattr(interview_routes.ia, "generate_adaptive_question", fake_next)
    # /answer was written first...
    client.post(
        "/api/interview/answer",
        headers=_auth("tok-cand"),
        json={"sessionId": sid, "questionIndex": 0, "question": q0, "answer": "We used blue-green deploys.", "advanceReason": "said-next"},
    )
    # ...then /next (sent in parallel by the client) carries the same answer, index and reason.
    res = client.post(
        "/api/interview/next",
        headers=_auth("tok-cand"),
        json={
            "sessionId": sid,
            "history": [],
            "lastQuestion": q0,
            "lastAnswer": "We used blue-green deploys.",
            "questionIndex": 0,
            "advanceReason": "said-next",
        },
    )
    assert res.status_code == 200, res.text
    turn = db["interviewSessions"][sid]["history"][0]
    assert turn["answer"] == "We used blue-green deploys."
    assert turn["advanceReason"] == "said-next"

    # A stale /next with an empty answer for the same question never wipes it.
    res = client.post(
        "/api/interview/next",
        headers=_auth("tok-cand"),
        json={"sessionId": sid, "history": [], "lastQuestion": q0, "lastAnswer": "", "questionIndex": 0, "advanceReason": "skip"},
    )
    assert res.status_code == 200, res.text
    assert db["interviewSessions"][sid]["history"][0]["answer"] == "We used blue-green deploys."
