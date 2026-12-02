"""hr migration foundation (WP0/WP1) without a database: ids, flags, mappers, cache/pool re-exports, migration files."""

from __future__ import annotations

import hashlib
import uuid
from datetime import UTC, date, datetime

import pytest

from app.data import flags, ids
from app.data import mappers as m


def test_legacy_uuid_matches_the_sql_formula():
    # SQL: md5(kind || ':' || legacy_id)::uuid
    expected = uuid.UUID(hashlib.md5(b"user:u_abc123").hexdigest())
    assert ids.legacy_uuid("user", "u_abc123") == expected
    assert ids.legacy_uuid("user", None) is None
    assert ids.legacy_uuid("user", "") is None
    assert ids.legacy_uuid("job", "x") != ids.legacy_uuid("user", "x")  # the kind is part of the id


def test_accept_id_takes_new_and_legacy_ids():
    new = uuid.uuid4()
    assert ids.accept_id(str(new), "job") == new
    assert ids.accept_id(new, "job") == new
    assert ids.accept_id("9f2c1e0a7b3d4c5e", "job") == ids.legacy_uuid("job", "9f2c1e0a7b3d4c5e")
    assert ids.accept_id("  ", "job") is None and ids.accept_id(None, "job") is None


def test_new_id_is_time_ordered_uuid7():
    a, b = ids.new_id(), ids.new_id()
    assert a.version == 7 and b.version == 7
    assert a.variant == uuid.RFC_4122
    assert a.int >> 80 <= b.int >> 80  # 48-bit millisecond prefix is monotonic
    assert ids.is_uuid(str(a)) and not ids.is_uuid("not-a-uuid")


def test_flags_default_off(monkeypatch):
    for name in ["HR_DUAL_WRITE", *(f"HR_READ_{a}" for a in flags.AGGREGATES)]:
        monkeypatch.delenv(name, raising=False)
    assert flags.dual_write_enabled() is False
    assert not any(flags.snapshot().values())
    monkeypatch.setenv("HR_READ_JOBS", "1")
    assert flags.read_from_hr("jobs") is True and flags.read_from_hr("IDENTITY") is False
    with pytest.raises(ValueError):
        flags.read_from_hr("nope")


def test_mappers_round_trip_and_iso_matches_store():
    from app.db.store import _iso

    ts = datetime(2026, 12, 1, 10, 30, tzinfo=UTC)
    assert m.iso(ts) == _iso(ts) == "2026-12-01T10:30:00Z"
    assert m.iso(datetime(2026, 12, 1, 10, 30)) == _iso(datetime(2026, 12, 1, 10, 30))
    assert m.iso(date(2026, 1, 2)) == "2026-01-02" and m.iso(None) is None
    row = {"id": uuid.UUID(int=1), "full_name": "A", "created_at": ts}
    dto = m.row_to_dto(row)
    assert dto == {"id": str(uuid.UUID(int=1)), "fullName": "A", "createdAt": "2026-12-01T10:30:00Z"}
    assert m.dto_to_row({"fullName": "A", "jobId": "j"}) == {"full_name": "A", "job_id": "j"}


def test_store_reexports_the_one_pool_and_cache():
    """WP1 moved the pool and read cache out of store.py; the old names must be the very same objects."""
    from app.data import cache, db
    from app.db import store

    assert store._ensure_pool is db._ensure_pool
    assert store._pool_conninfo is db._pool_conninfo
    assert store.invalidate_read_caches is cache.invalidate_read_caches
    assert store.read_cache_epoch is cache.read_cache_epoch
    before = store.read_cache_epoch()
    store.invalidate_read_caches()
    assert cache.read_cache_epoch() == before + 1


def test_hr_migration_files_are_in_order_after_the_reserved_numbers():
    from app.db.apply_schema import migration_files

    names = [p.stem for p in migration_files()]
    hr = [n for n in names if n.startswith("001")]
    assert hr[:4] == ["0010_hr_schema", "0011_hr_functions", "0012_hr_sync_from_legacy", "0013_hr_initial_backfill"]
    body = (migration_files()[names.index("0013_hr_initial_backfill")]).read_text(encoding="utf-8")
    assert "SELECT hr.sync_from_legacy();" in body


class _Cur:
    def __init__(self, log):
        self.log = log

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def execute(self, sql, params=None):
        self.log.append((sql.strip().split()[0:3], params))

    def fetchall(self):
        return []


class _Conn:
    def __init__(self, autocommit=False):
        self.autocommit = autocommit
        self.log: list = []

    def cursor(self):
        return _Cur(self.log)


def test_pending_migrations_get_bucket_and_timeout_transaction_local(monkeypatch, tmp_path):
    from app.db import apply_schema as mod

    (tmp_path / "9999_probe.sql").write_text("SELECT 1;", encoding="utf-8")
    monkeypatch.setattr(mod, "MIGRATIONS_DIR", tmp_path)
    monkeypatch.setenv("S3_BUCKET", "bucket-x")
    monkeypatch.setenv("MIGRATION_STATEMENT_TIMEOUT_MS", "1234")
    conn = _Conn()
    assert mod.apply_migrations(conn) == ["9999_probe"]
    params = [p for _sql, p in conn.log if p]
    assert ("bucket-x", True) in params and ("1234", True) in params  # set_config(..., is_local => true)


def test_nothing_pending_runs_no_extra_statements(monkeypatch, tmp_path):
    from app.db import apply_schema as mod

    monkeypatch.setattr(mod, "MIGRATIONS_DIR", tmp_path)  # empty: nothing pending
    conn = _Conn()
    assert mod.apply_migrations(conn) == []
    assert not any("set_config" in " ".join(words) for words, _ in conn.log)


def test_autocommit_resets_the_session_timeout(monkeypatch, tmp_path):
    from app.db import apply_schema as mod

    (tmp_path / "9999_probe.sql").write_text("SELECT 1;", encoding="utf-8")
    monkeypatch.setattr(mod, "MIGRATIONS_DIR", tmp_path)
    conn = _Conn(autocommit=True)
    mod.apply_migrations(conn)
    assert any(words[:2] == ["RESET", "statement_timeout"] for words, _ in conn.log)


def test_sync_tool_needs_a_database_url(monkeypatch, capsys):
    from app.data.tools import sync_legacy

    monkeypatch.setattr(sync_legacy, "_database_url", lambda explicit: "")
    assert sync_legacy.main([]) == 2
    assert "DATABASE_URL" in capsys.readouterr().err
