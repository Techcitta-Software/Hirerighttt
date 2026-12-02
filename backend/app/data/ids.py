"""Identifiers for the `hr` schema (decision D3: UUIDv7 for entities).

`legacy_uuid(kind, legacy_id)` is the Python twin of the SQL function `hr.legacy_uuid` (0010_hr_schema.sql):
`md5(kind || ':' || legacy_id)::uuid`. The back-fill (hr.sync_from_legacy) and the dual-write code (P3) must derive
the same uuid for the same legacy row, so both sides use this exact formula. Kinds used by the back-fill: user, org,
plan, subscription, member, session, reset, job, application, candidate_application, invitation, interview, report,
recording, file, resume, talent, payment, credit, ...
"""

from __future__ import annotations

import hashlib
import os
import time
import uuid
from typing import Any

__all__ = ["legacy_uuid", "accept_id", "new_id", "is_uuid"]


def legacy_uuid(kind: str, legacy_id: Any) -> uuid.UUID | None:
    """Deterministic uuid for a legacy text id; None for a missing/empty id (same as the SQL function)."""
    if legacy_id is None:
        return None
    text = str(legacy_id)
    if text == "":
        return None
    return uuid.UUID(hex=hashlib.md5(f"{kind}:{text}".encode()).hexdigest())


def is_uuid(value: Any) -> bool:
    if isinstance(value, uuid.UUID):
        return True
    try:
        uuid.UUID(str(value))
    except (ValueError, TypeError, AttributeError):
        return False
    return True


def accept_id(value: Any, kind: str) -> uuid.UUID | None:
    """An id from a URL or payload: a uuid string (new ids) or a legacy text id (old links / old clients).

    Legacy ids map through `legacy_uuid(kind, ...)`, so `/api/jobs/<old 16-hex id>` and `/api/jobs/<uuid>` resolve to
    the same `hr.jobs.id` during the migration window (D13: legacy ids are accepted for 90 days).
    """
    if value is None:
        return None
    if isinstance(value, uuid.UUID):
        return value
    text = str(value).strip()
    if not text:
        return None
    try:
        return uuid.UUID(text)
    except ValueError:
        return legacy_uuid(kind, text)


def new_id() -> uuid.UUID:
    """UUIDv7 (RFC 9562): 48-bit Unix ms timestamp, version 7, 74 random bits. Time-ordered like `uuidv7()` on PG 18.

    Python < 3.14 has no uuid.uuid7(), so it is built here. Normally the database default (`hr.new_id()`) assigns ids;
    this is for code that needs the id before the INSERT.
    """
    ms = time.time_ns() // 1_000_000
    rand = int.from_bytes(os.urandom(10), "big")  # 80 bits, 74 used
    rand_a = (rand >> 62) & 0xFFF  # 12 bits
    rand_b = rand & ((1 << 62) - 1)  # 62 bits
    value = (ms & ((1 << 48) - 1)) << 80
    value |= 0x7 << 76
    value |= rand_a << 64
    value |= 0b10 << 62
    value |= rand_b
    return uuid.UUID(int=value)
