"""P1 (Expand): the hr schema migrations against a throwaway Postgres. Skipped without TEST_DATABASE_URL."""

from __future__ import annotations

import os
import uuid

import pytest

pytestmark = pytest.mark.skipif(not os.environ.get("TEST_DATABASE_URL"), reason="TEST_DATABASE_URL not set")

HR_FILES = [
    "0010_hr_schema",
    "0011_hr_functions",
    "0012_hr_sync_from_legacy",
    "0013_hr_initial_backfill",
    "0014_hr_sync_safe_casts",
]


@pytest.fixture(scope="module")
def conn():
    import psycopg

    from app.db.apply_schema import apply_schema

    with psycopg.connect(os.environ["TEST_DATABASE_URL"]) as c:
        apply_schema(c)
        c.commit()
        yield c
        c.rollback()


def test_hr_schema_is_applied_once_with_47_tables(conn):
    versions = {r[0] for r in conn.execute("SELECT version FROM schema_migrations").fetchall()}
    assert set(HR_FILES) <= versions
    n = conn.execute(
        "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'hr' AND table_type = 'BASE TABLE'"
    ).fetchone()[0]
    assert n == 47


def test_new_id_uses_uuidv7_on_pg18_and_v4_fallback_before(conn):
    version_num = int(conn.execute("SHOW server_version_num").fetchone()[0])
    a, b = conn.execute("SELECT hr.new_id(), hr.new_id()").fetchone()
    assert a != b
    assert uuid.UUID(str(a)).version == (7 if version_num >= 180000 else 4)


def test_sql_legacy_uuid_equals_python(conn):
    from app.data.ids import legacy_uuid

    for kind, legacy in [("user", "u_1"), ("job", "9f2c1e0a7b3d4c5e"), ("file", "profile:u_1")]:
        sql = conn.execute("SELECT hr.legacy_uuid(%s, %s)", (kind, legacy)).fetchone()[0]
        assert uuid.UUID(str(sql)) == legacy_uuid(kind, legacy)
    assert conn.execute("SELECT hr.legacy_uuid('user', '')").fetchone()[0] is None


def test_migration_bodies_are_idempotent(conn):
    """The design promises 0010-0013 are safe to re-run by hand (IF NOT EXISTS / OR REPLACE / ON CONFLICT)."""
    from app.db.apply_schema import MIGRATIONS_DIR

    before = conn.execute("SELECT count(*) FROM information_schema.tables WHERE table_schema = 'hr'").fetchone()[0]
    try:
        for name in HR_FILES:
            conn.execute((MIGRATIONS_DIR / f"{name}.sql").read_text(encoding="utf-8"))
        after = conn.execute("SELECT count(*) FROM information_schema.tables WHERE table_schema = 'hr'").fetchone()[0]
        assert after == before == 47
    finally:
        conn.rollback()


def test_rls_policies_exist_but_are_disabled(conn):
    rows = conn.execute(
        """SELECT c.relname, c.relrowsecurity FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
           JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'hr' ORDER BY 1"""
    ).fetchall()
    tables = {r[0] for r in rows}
    assert {"jobs", "applications", "interview_invitations", "talent_pool_entries", "organization_subscriptions"} <= tables
    assert not any(r[1] for r in rows)  # D4: prepared, not enabled


@pytest.mark.parametrize(
    "raw,expected",
    [
        ("9876543210", "+919876543210"),
        ("+91 98765 43210", "+919876543210"),
        ("919876543210", "+919876543210"),
        ("09876543210", "+919876543210"),
        ("+1 415 555 0100", "+14155550100"),
        ("12345", None),
        ("", None),
        (None, None),
    ],
)
def test_norm_phone_assumes_india_for_bare_numbers(conn, raw, expected):
    assert conn.execute("SELECT hr.norm_phone(%s)", (raw,)).fetchone()[0] == expected


def test_conversion_helpers_never_raise(conn):
    row = conn.execute(
        "SELECT hr.try_ts('nope'), hr.try_date('2024-03'), hr.try_date('Mar 2021'), hr.try_date('present'), "
        "hr.try_num('about 12.5 yrs'), hr.score100('140'::jsonb), hr.score100('\"x\"'::jsonb), "
        "hr.text_array('[\" a \", \"\", \"b\"]'::jsonb)"
    ).fetchone()
    assert row[0] is None and str(row[1]) == "2024-03-01" and str(row[2]) == "2021-03-01" and row[3] is None
    assert float(row[4]) == 12.5 and row[5] == 100 and row[6] is None and row[7] == ["a", "b"]
    # 0014: JSON numbers like 3.0 and loose booleans no longer abort the whole back-fill
    row = conn.execute(
        "SELECT hr.try_int('3.0'), hr.try_int(' 7 '), hr.try_int('x'), hr.try_int(''), "
        "hr.try_bool('yes '), hr.try_bool('false'), hr.try_bool('maybe'), hr.try_bool(NULL)"
    ).fetchone()
    assert row == (3, 7, None, None, True, False, None, None)


def test_pending_migration_sees_bucket_and_timeout(conn, tmp_path, monkeypatch):
    from app.db import apply_schema as mod

    (tmp_path / "9999_probe.sql").write_text(
        "CREATE TEMP TABLE hr_probe AS SELECT current_setting('hr.s3_bucket', true) AS bucket, "
        "current_setting('statement_timeout') AS timeout;",
        encoding="utf-8",
    )
    monkeypatch.setattr(mod, "MIGRATIONS_DIR", tmp_path)
    monkeypatch.setenv("S3_BUCKET", "probe-bucket")
    monkeypatch.setenv("MIGRATION_STATEMENT_TIMEOUT_MS", "90000")
    try:
        assert mod.apply_migrations(conn) == ["9999_probe"]
        assert conn.execute("SELECT bucket, timeout FROM hr_probe").fetchone() == ("probe-bucket", "90s")
    finally:
        conn.rollback()  # nothing recorded; the transaction-local settings are gone too
    assert conn.execute("SELECT current_setting('hr.s3_bucket', true)").fetchone()[0] in (None, "")
    conn.rollback()


def test_sync_function_body_is_valid(conn):
    """0014 shipped six invalid `hr.try_numhr.try_int(...)` calls; 0015 (staged in db/pending until it may be
    applied) replaces the function. Until 0015 is in db/migrations this fails on a freshly migrated database."""
    body = conn.execute(
        "SELECT prosrc FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace "
        "WHERE n.nspname = 'hr' AND p.proname = 'sync_from_legacy'"
    ).fetchone()[0]
    assert "try_numhr" not in body
    try:
        conn.execute("SELECT hr.sync_from_legacy()")  # compiles every statement
    finally:
        conn.rollback()
