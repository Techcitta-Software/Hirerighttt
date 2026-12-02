"""Short-lived, per-process read cache (moved verbatim from app/db/store.py; store.py re-exports these names).

Several hot GET routes used to query Postgres on EVERY request (open jobs, org jobs, all employer applications, a
candidate's applications). With a remote database that is ~1s per call and the connection pool (10) becomes the
ceiling: 1000 users => minutes of queueing. These helpers keep a result for READ_CACHE_TTL_S seconds, let only ONE
thread refresh it (single-flight; the rest reuse the result), and every write invalidates it so a user always sees
their own change at once. Set READ_CACHE_TTL_S=0 to disable. State is per process: with several API instances
another instance's write is visible after at most one TTL.
"""

from __future__ import annotations

import copy
import functools
import os
import threading
import time
from typing import Any

_READ_TTL_S = float(os.environ.get("READ_CACHE_TTL_S", "4") or 0)
_read_state_lock = threading.Lock()
_read_fresh_at: dict[tuple, float] = {}
_read_values: dict[tuple, Any] = {}
_read_key_locks: dict[tuple, threading.Lock] = {}
_read_epoch = 0


def invalidate_read_caches() -> None:
    global _read_epoch
    with _read_state_lock:
        _read_epoch += 1
        _read_fresh_at.clear()
        _read_values.clear()


def read_cache_epoch() -> int:
    """Bumped by every invalidation. Read it through this function: a `from ... import _read_epoch` copy goes stale."""
    return _read_epoch


def _read_key_lock(key: tuple) -> threading.Lock:
    with _read_state_lock:
        return _read_key_locks.setdefault(key, threading.Lock())


def throttled_sync(fn):
    """For `fn(database_url, db, *args)` that merges rows into `db`: skip the query while the last merge is fresh."""

    @functools.wraps(fn)
    def wrapper(database_url, db, *args):
        if _READ_TTL_S <= 0:
            return fn(database_url, db, *args)
        key = (fn.__name__, id(db), args)
        if time.monotonic() - _read_fresh_at.get(key, -1e9) < _READ_TTL_S:
            return db
        with _read_key_lock(key):
            if time.monotonic() - _read_fresh_at.get(key, -1e9) < _READ_TTL_S:
                return db
            epoch = _read_epoch
            out = fn(database_url, db, *args)
            if _read_epoch == epoch:  # a write during the query means this result may already be stale
                _read_fresh_at[key] = time.monotonic()
            return out

    return wrapper


def cached_rows(fn):
    """For `fn(database_url, key) -> list[dict]`: reuse the rows for a short time (callers get copies)."""

    @functools.wraps(fn)
    def wrapper(database_url, *args):
        if _READ_TTL_S <= 0:
            return fn(database_url, *args)
        key = (fn.__name__, args)
        if time.monotonic() - _read_fresh_at.get(key, -1e9) < _READ_TTL_S and key in _read_values:
            return [copy.deepcopy(r) for r in _read_values[key]]
        with _read_key_lock(key):
            if time.monotonic() - _read_fresh_at.get(key, -1e9) < _READ_TTL_S and key in _read_values:
                return [copy.deepcopy(r) for r in _read_values[key]]
            epoch = _read_epoch
            rows = fn(database_url, *args)
            if _read_epoch == epoch:
                _read_values[key] = rows
                _read_fresh_at[key] = time.monotonic()
            return [copy.deepcopy(r) for r in rows]

    return wrapper


def invalidates_reads(fn):
    """Writers: drop cached reads once the write has landed (and also if it failed half-way)."""

    @functools.wraps(fn)
    def wrapper(*args, **kwargs):
        try:
            return fn(*args, **kwargs)
        finally:
            invalidate_read_caches()

    return wrapper
