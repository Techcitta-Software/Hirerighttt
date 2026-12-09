"""Atomic per-session updates for interview_sessions.

Prevents lost updates when background answer flushes, proctoring heartbeats,
/next turns, or multi-worker requests hit the same session concurrently.
Never holds a Postgres row lock across slow external LLM or TTS calls.
"""

from __future__ import annotations

import asyncio
import copy
import json
from collections import OrderedDict
from dataclasses import dataclass
from typing import Any, Callable, Generic, TypeVar

from app.db import store as db_store
from app.db.persistence import persistence_ready
from app.node_config import config
from app.server import runtime

T = TypeVar("T")

_LOCK_CACHE_MAX = 16384
_session_locks: OrderedDict[str, asyncio.Lock] = OrderedDict()


def _session_lock(session_id: str) -> asyncio.Lock:
    key = str(session_id or "")
    lock = _session_locks.get(key)
    if lock is not None:
        _session_locks.move_to_end(key)
        return lock
    lock = asyncio.Lock()
    _session_locks[key] = lock
    if len(_session_locks) > _LOCK_CACHE_MAX:
        for old_key in list(_session_locks.keys()):
            if len(_session_locks) <= _LOCK_CACHE_MAX:
                break
            candidate = _session_locks.get(old_key)
            if candidate is not None and not candidate.locked():
                _session_locks.pop(old_key, None)
    return lock


@dataclass
class AtomicMutationResult(Generic[T]):
    found: bool
    session: dict[str, Any] | None
    value: T | None


def _uses_postgres_row_lock(db: Any, database_url: str | None = None) -> bool:
    from app.db.uow import UnitOfWork

    url = (database_url or config.database_url or "").strip()
    return isinstance(db, UnitOfWork) and runtime._uses_unit_of_work() and persistence_ready(url)


def _sync_uow_clean(db: Any, session_id: str, session: dict[str, Any]) -> None:
    from app.db.uow import UnitOfWork

    if not isinstance(db, UnitOfWork):
        return
    table = db.keyed("interviewSessions")
    if hasattr(table, "sync_clean"):
        table.sync_clean(session_id, copy.deepcopy(session))


async def read_fresh_interview_session(
    db: Any,
    session_id: str,
    email: str,
    *,
    database_url: str | None = None,
) -> dict[str, Any] | None:
    """Read the latest committed interview session state without dirtying UoW tracking."""
    if not session_id:
        return None
    target_email = str(email or "").strip().lower()
    if _uses_postgres_row_lock(db, database_url):
        url = (database_url or config.database_url or "").strip()

        def _fetch() -> dict[str, Any] | None:
            from psycopg.rows import dict_row

            with db_store.db_pool(url).connection() as conn:
                conn.row_factory = dict_row
                row = conn.execute(
                    "SELECT email, data FROM interview_sessions WHERE session_id = %s",
                    (session_id,),
                ).fetchone()
            if not row or not isinstance(row.get("data"), dict):
                return None
            row_email = str(row.get("email") or row["data"].get("email") or "").strip().lower()
            if row_email != target_email:
                return None
            return dict(row["data"])

        session = await asyncio.to_thread(_fetch)
        if session is not None:
            _sync_uow_clean(db, session_id, session)
        return session

    def _from_mem() -> dict[str, Any] | None:
        raw = (db.get("interviewSessions") or {}).get(session_id)
        if not isinstance(raw, dict):
            return None
        if str(raw.get("email") or "").strip().lower() != target_email:
            return None
        return raw

    return await asyncio.to_thread(_from_mem)


async def mutate_interview_session(
    db: Any,
    session_id: str,
    email: str,
    mutator: Callable[[dict[str, Any]], tuple[bool, T]],
    *,
    database_url: str | None = None,
) -> AtomicMutationResult[T]:
    """Atomically read-modify-write one interview session.

    ``mutator(session)`` returns ``(commit_dirty, value)``. When ``commit_dirty`` is False,
    nothing is written to the database and ``value`` is returned directly.
    """
    if not session_id:
        return AtomicMutationResult(found=False, session=None, value=None)
    target_email = str(email or "").strip().lower()

    if _uses_postgres_row_lock(db, database_url):
        url = (database_url or config.database_url or "").strip()

        def _tx() -> AtomicMutationResult[T]:
            from psycopg.rows import dict_row

            with db_store.db_pool(url).connection() as conn:
                conn.row_factory = dict_row
                row = conn.execute(
                    "SELECT email, data FROM interview_sessions WHERE session_id = %s FOR UPDATE",
                    (session_id,),
                ).fetchone()
                if not row or not isinstance(row.get("data"), dict):
                    conn.rollback()
                    return AtomicMutationResult(found=False, session=None, value=None)
                row_email = str(row.get("email") or row["data"].get("email") or "").strip().lower()
                if row_email != target_email:
                    conn.rollback()
                    return AtomicMutationResult(found=False, session=None, value=None)
                session = dict(row["data"])
                dirty, val = mutator(session)
                if dirty:
                    payload = json.dumps(session, default=str)
                    conn.execute(
                        "UPDATE interview_sessions SET data = %s::jsonb, updated_at = NOW() WHERE session_id = %s",
                        (payload, session_id),
                    )
                    conn.commit()
                else:
                    conn.rollback()
                return AtomicMutationResult(found=True, session=session, value=val)

        res = await asyncio.to_thread(_tx)
        if res.found and res.session is not None:
            _sync_uow_clean(db, session_id, res.session)
        return res

    async with _session_lock(session_id):
        sessions = db.setdefault("interviewSessions", {})
        session = sessions.get(session_id)
        if not isinstance(session, dict) or str(session.get("email") or "").strip().lower() != target_email:
            return AtomicMutationResult(found=False, session=None, value=None)
        dirty, val = mutator(session)
        if dirty:
            sessions[session_id] = session
        return AtomicMutationResult(found=True, session=session, value=val)
