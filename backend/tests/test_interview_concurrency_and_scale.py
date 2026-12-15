"""Concurrency, atomic session persistence, and 100K+ scale guardrail tests."""

from __future__ import annotations

import asyncio
import json

from app.routes import interview_routes
from app.server import ratelimit, runtime
from app.services import interview_session_atomic as atomic
from app.services import interview_session_lifecycle as ivlife
from tests.test_interview_session_lifecycle import _start, batch_calls  # noqa: F401
from tests.test_security_fixes import _auth, env  # noqa: F401


def test_record_answer_out_of_order_preserves_later_turns_and_pads_gaps():
    session = {
        "questions": [
            {"text": "Q1 about APIs"},
            {"text": "Q2 about caching"},
            {"text": "Q3 about queues"},
            {"text": "Q4 about indexes"},
        ]
    }
    ivlife.record_answer(session, 0, None, "First answer", advance_reason="voice-complete")
    ivlife.record_answer(session, 1, None, "Second answer", advance_reason="submit")
    # Carry-over refinement to Q1 must NOT truncate Q2.
    ivlife.record_answer(session, 0, None, "First answer plus follow-up tail", advance_reason="voice-complete")
    assert len(session["history"]) == 2
    assert session["history"][0]["answer"] == "First answer plus follow-up tail"
    assert session["history"][1]["answer"] == "Second answer"

    # Sparse retry landing at index 3 pads index 2 cleanly without losing Q1/Q2.
    ivlife.record_answer(session, 3, None, "Fourth answer", advance_reason="submit")
    assert len(session["history"]) == 4
    assert session["history"][2]["answer"] == ""
    assert session["history"][2]["question"]["text"] == "Q3 about queues"
    assert session["history"][3]["answer"] == "Fourth answer"


def test_completed_session_rejects_next_and_preserves_slot_metadata(env, batch_calls, monkeypatch):  # noqa: F811
    client, db, _pool = env
    started = _start(client).json()
    sid = started["sessionId"]
    q0 = started["questions"][0]
    db["interviewSessions"][sid]["questions"][1]["planSlot"] = "jd-core-1"
    db["interviewSessions"][sid]["questions"][1]["scoringProfile"] = "technical"

    async def fake_next(payload):
        # Spoofed client role/level in request body must not override authoritative session metadata
        assert payload["role"] == db["interviewSessions"][sid]["role"]
        return {"text": "Walk me through the Postgres indexing trade-offs you mentioned?", "focus": "follow-up"}

    monkeypatch.setattr(interview_routes.ia, "generate_adaptive_question", fake_next)
    res = client.post(
        "/api/interview/next",
        headers=_auth("tok-cand"),
        json={
            "sessionId": sid,
            "role": "CEO",
            "level": "Principal",
            "questionIndex": 0,
            "lastQuestion": q0,
            "lastAnswer": "I tuned composite B-tree indexes in PostgreSQL.",
        },
    )
    assert res.status_code == 200, res.text
    q1_returned = res.json()["question"]
    assert q1_returned["planSlot"] == "jd-core-1"
    assert q1_returned["scoringProfile"] == "technical"

    db["interviewSessions"][sid]["status"] = "completed"
    res_done = client.post(
        "/api/interview/next",
        headers=_auth("tok-cand"),
        json={"sessionId": sid, "lastQuestion": q1_returned, "lastAnswer": "Late"},
    )
    assert res_done.status_code == 409
    assert res_done.json()["code"] == "SESSION_COMPLETED"


def test_atomic_postgres_row_lock_serializes_session_updates_and_syncs_uow(monkeypatch):
    from app.db.uow import UnitOfWork

    stored_row = {
        "email": "cand@example.com",
        "data": {
            "email": "cand@example.com",
            "status": "active",
            "questions": [{"text": "Q1"}, {"text": "Q2"}],
            "history": [],
        },
    }
    executed_sql: list[str] = []

    class FakeResult:
        def __init__(self, row):
            self._row = row

        def fetchone(self):
            return self._row

    class FakeConn:
        def __init__(self):
            self.row_factory = None
            self.committed = False
            self.rolled_back = False

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def execute(self, sql, params=()):
            executed_sql.append(sql)
            if "FOR UPDATE" in sql:
                return FakeResult({"email": stored_row["email"], "data": dict(stored_row["data"])})
            if "UPDATE interview_sessions SET data" in sql:
                stored_row["data"] = json.loads(params[0])
            return FakeResult(None)

        def commit(self):
            self.committed = True

        def rollback(self):
            self.rolled_back = True

    class FakePool:
        def connection(self):
            return FakeConn()

    class FakeUow(UnitOfWork):
        def __init__(self):
            super().__init__("postgresql://fake/db")

    uow = FakeUow()
    monkeypatch.setattr(atomic, "_uses_postgres_row_lock", lambda db, database_url=None: True)
    monkeypatch.setattr(atomic.db_store, "db_pool", lambda _url: FakePool())

    async def scenario():
        res = await atomic.mutate_interview_session(
            uow,
            "sess-pg",
            "cand@example.com",
            lambda s: (bool(ivlife.record_answer(s, 0, None, "Atomic PG Answer")), len(s["history"])),
            database_url="postgresql://fake/db",
        )
        assert res.found is True
        assert res.value == 1
        assert any("FOR UPDATE" in sql for sql in executed_sql)
        assert stored_row["data"]["history"][0]["answer"] == "Atomic PG Answer"
        # UoW keyed table must reflect synced clean row (zero pending changes to overwrite later)
        changed, deleted = uow.keyed("interviewSessions").changes()
        assert changed == [] and deleted == []

    asyncio.run(scenario())


def test_memory_caches_remain_bounded_under_high_user_churn():
    ratelimit.reset_for_tests()
    try:
        for i in range(25_000):
            ratelimit._memory_allow(f"user:{i}", 5, 60_000)
        assert len(ratelimit._buckets) <= ratelimit._MAX_MEMORY_KEYS
    finally:
        ratelimit.reset_for_tests()

    runtime._SESSION_CACHE.clear()
    for i in range(26_000):
        runtime.remember_session(f"tok-{i}", f"u{i}@example.com")
    assert len(runtime._SESSION_CACHE) <= runtime._SESSION_CACHE_MAX
    runtime._SESSION_CACHE.clear()
