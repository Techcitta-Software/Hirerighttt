"""Atomic row-locked mutations for contended records (profiles, employer applications, jobs).

Prevents lost updates when parallel requests update disjoint fields of the same record,
while running blocking Postgres transactions in a worker thread (never on the event loop).
"""

from __future__ import annotations

import asyncio
import copy
import json
from collections import OrderedDict
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any, Generic, TypeVar

from app.db import store as db_store
from app.db.finders import find_employer_app, find_job
from app.db.persistence import persistence_ready
from app.node_config import config
from app.server import runtime

T = TypeVar("T")

_LOCK_CACHE_MAX = 16384
_locks: OrderedDict[str, asyncio.Lock] = OrderedDict()


def _key_lock(scope: str, key: str) -> asyncio.Lock:
    full = f"{scope}:{key}"
    lock = _locks.get(full)
    if lock is not None:
        _locks.move_to_end(full)
        return lock
    lock = asyncio.Lock()
    _locks[full] = lock
    if len(_locks) > _LOCK_CACHE_MAX:
        for old_key in list(_locks.keys()):
            if len(_locks) <= _LOCK_CACHE_MAX:
                break
            candidate = _locks.get(old_key)
            if candidate is not None and not candidate.locked():
                _locks.pop(old_key, None)
    return lock


@dataclass
class AtomicMutationResult(Generic[T]):
    found: bool
    record: dict[str, Any] | None
    value: T | None


def _uses_postgres_row_lock(db: Any, database_url: str | None = None) -> bool:
    from app.db.uow import UnitOfWork

    url = (database_url or config.database_url or "").strip()
    return isinstance(db, UnitOfWork) and runtime._uses_unit_of_work() and persistence_ready(url)


def _sync_keyed_clean(db: Any, table_name: str, key: str, value: dict[str, Any]) -> None:
    from app.db.uow import UnitOfWork

    if not isinstance(db, UnitOfWork):
        return
    table = db.keyed(table_name)
    if hasattr(table, "sync_clean"):
        table.sync_clean(key, copy.deepcopy(value))


def _sync_list_clean(db: Any, list_name: str, obj: dict[str, Any]) -> None:
    from app.db.uow import UnitOfWork

    if not isinstance(db, UnitOfWork):
        return
    coll = db.list(list_name)
    if hasattr(coll, "sync_clean"):
        coll.sync_clean(copy.deepcopy(obj))


async def mutate_profile(
    db: Any,
    email: str,
    mutator: Callable[[dict[str, Any], dict[str, Any] | None], tuple[bool, dict[str, Any], T]],
    *,
    database_url: str | None = None,
) -> AtomicMutationResult[T]:
    """Atomically read-modify-write one candidate/user profile (`profiles` table).

    `mutator(current_profile, account)` returns `(dirty, updated_profile, value)`.
    """
    target_email = str(email or "").strip().lower()
    if not target_email:
        return AtomicMutationResult(found=False, record=None, value=None)

    if _uses_postgres_row_lock(db, database_url):
        url = (database_url or config.database_url or "").strip()

        def _tx() -> AtomicMutationResult[T]:
            from psycopg.rows import dict_row

            from app.db.uow import _user_obj

            with db_store.db_pool(url).connection() as conn:
                conn.row_factory = dict_row
                user_row = conn.execute(
                    "SELECT * FROM users WHERE lower(email) = %s LIMIT 1",
                    (target_email,),
                ).fetchone()
                account = _user_obj(user_row) if user_row else None
                row = conn.execute(
                    "SELECT data FROM profiles WHERE email = %s FOR UPDATE",
                    (target_email,),
                ).fetchone()
                current = dict(row["data"]) if row and isinstance(row.get("data"), dict) else {}
                dirty, updated, val = mutator(current, account)
                if dirty:
                    payload = json.dumps(updated, default=str)
                    conn.execute(
                        """INSERT INTO profiles (email, user_id, data, updated_at)
                           VALUES (%s, %s, %s::jsonb, NOW())
                           ON CONFLICT (email) DO UPDATE SET
                             user_id = COALESCE(EXCLUDED.user_id, profiles.user_id),
                             data = EXCLUDED.data,
                             updated_at = NOW()""",
                        (target_email, account.get("id") if account else None, payload),
                    )
                    conn.commit()
                else:
                    conn.rollback()
                return AtomicMutationResult(found=True, record=updated, value=val)

        res = await asyncio.to_thread(_tx)
        if res.found and res.record is not None:
            _sync_keyed_clean(db, "profiles", target_email, res.record)
            db_store.invalidate_read_caches()
        return res

    async with _key_lock("profile", target_email):
        from app.db.finders import find_user

        def _mem() -> AtomicMutationResult[T]:
            account = find_user(db, email=target_email)
            profiles = db.setdefault("profiles", {})
            raw = profiles.get(target_email)
            current = dict(raw) if isinstance(raw, dict) else {}
            dirty, updated, val = mutator(current, account)
            if dirty:
                profiles[target_email] = updated
            return AtomicMutationResult(found=True, record=updated, value=val)

        return await asyncio.to_thread(_mem)


async def mutate_employer_application(
    db: Any,
    app_id: str,
    mutator: Callable[[dict[str, Any]], tuple[bool, T]],
    *,
    database_url: str | None = None,
) -> AtomicMutationResult[T]:
    """Atomically read-modify-write one `employer_applications` row (`SELECT ... FOR UPDATE`)."""
    target_id = str(app_id or "").strip()
    if not target_id:
        return AtomicMutationResult(found=False, record=None, value=None)

    if _uses_postgres_row_lock(db, database_url):
        url = (database_url or config.database_url or "").strip()

        def _tx() -> AtomicMutationResult[T]:
            from psycopg.rows import dict_row

            from app.db.uow import _employer_app_obj

            with db_store.db_pool(url).connection() as conn:
                conn.row_factory = dict_row
                row = conn.execute(
                    "SELECT * FROM employer_applications WHERE id = %s FOR UPDATE",
                    (target_id,),
                ).fetchone()
                if not row:
                    conn.rollback()
                    return AtomicMutationResult(found=False, record=None, value=None)
                app_obj = _employer_app_obj(row)
                app_obj["data"] = dict(app_obj.get("data") or {})
                dirty, val = mutator(app_obj)
                if dirty:
                    conn.execute(
                        """UPDATE employer_applications
                           SET status = %s,
                               data = %s::jsonb,
                               candidate_user_id = COALESCE(%s, candidate_user_id)
                           WHERE id = %s""",
                        (
                            str(app_obj.get("status") or "new"),
                            json.dumps(app_obj.get("data") or {}, default=str),
                            app_obj.get("candidateUserId"),
                            target_id,
                        ),
                    )
                    conn.commit()
                else:
                    conn.rollback()
                return AtomicMutationResult(found=True, record=app_obj, value=val)

        res = await asyncio.to_thread(_tx)
        if res.found and res.record is not None:
            _sync_list_clean(db, "employerApplications", res.record)
            db_store.invalidate_read_caches()
        return res

    async with _key_lock("employer_app", target_id):
        def _mem() -> AtomicMutationResult[T]:
            app_obj = find_employer_app(db, target_id)
            if not isinstance(app_obj, dict):
                return AtomicMutationResult(found=False, record=None, value=None)
            dirty, val = mutator(app_obj)
            return AtomicMutationResult(found=True, record=app_obj, value=val)

        return await asyncio.to_thread(_mem)


async def mutate_job(
    db: Any,
    job_id: str,
    mutator: Callable[[dict[str, Any]], tuple[bool, T]],
    *,
    database_url: str | None = None,
) -> AtomicMutationResult[T]:
    """Atomically read-modify-write one `jobs` row (`SELECT ... FOR UPDATE`)."""
    target_id = str(job_id or "").strip()
    if not target_id:
        return AtomicMutationResult(found=False, record=None, value=None)

    if _uses_postgres_row_lock(db, database_url):
        url = (database_url or config.database_url or "").strip()

        def _tx() -> AtomicMutationResult[T]:
            from psycopg.rows import dict_row

            with db_store.db_pool(url).connection() as conn:
                conn.row_factory = dict_row
                row = conn.execute(
                    "SELECT * FROM jobs WHERE id = %s FOR UPDATE",
                    (target_id,),
                ).fetchone()
                if not row:
                    conn.rollback()
                    return AtomicMutationResult(found=False, record=None, value=None)
                job_obj = db_store._map_job_row(row)
                dirty, val = mutator(job_obj)
                if dirty:
                    conn.execute(db_store.job_upsert_sql(), db_store.job_upsert_params(job_obj))
                    conn.commit()
                else:
                    conn.rollback()
                return AtomicMutationResult(found=True, record=job_obj, value=val)

        res = await asyncio.to_thread(_tx)
        if res.found and res.record is not None:
            _sync_list_clean(db, "jobs", res.record)
            db_store.invalidate_read_caches()
        return res

    async with _key_lock("job", target_id):
        def _mem() -> AtomicMutationResult[T]:
            job_obj = find_job(db, target_id)
            if not isinstance(job_obj, dict):
                return AtomicMutationResult(found=False, record=None, value=None)
            dirty, val = mutator(job_obj)
            return AtomicMutationResult(found=True, record=job_obj, value=val)

        return await asyncio.to_thread(_mem)
