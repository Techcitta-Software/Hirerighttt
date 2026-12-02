"""Apply Postgres schema (same SQL files as Node applySchema.mjs)."""

from __future__ import annotations

from pathlib import Path

from app.db.row_utils import row_value

SQL_DIR = Path(__file__).resolve().parents[2] / "db" / "sql"
MIGRATIONS_DIR = Path(__file__).resolve().parents[2] / "db" / "migrations"

SCHEMA_FILES = [
    "schema.sql",
    "schema-talent-search.sql",
    "schema-assessment.sql",
    "schema-interview-invites.sql",
    "schema-files.sql",
    "schema-role-skills.sql",
    "schema-password-reset.sql",
]

EXPECTED_TABLES = [
    "subscription_plans",
    "organizations",
    "organization_subscriptions",
    "hireright_sessions",
    "users",
    "organization_members",
    "organization_invites",
    "profiles",
    "jobs",
    "employer_applications",
    "job_applications",
    "interview_results",
    "interview_result_history",
    "interview_sessions",
    "confidential_candidates",
    "audit_logs",
    "candidate_talent_profiles",
    "organization_talent_access",
    "recruiter_saved_searches",
    "interview_invites",
    "assessment_jobs",
    "assessment_resumes",
    "interview_plans",
    "interview_questions",
    "assessment_sessions",
    "interview_answers",
    "answer_evaluations",
    "recruiter_reviews",
    "interview_reports",
    "assessment_events",
    "assessment_usage",
    "personalized_interview_links",
    "stored_files",
    "interview_recordings",
    "interview_artifacts",
    "role_skill_library",
    "password_reset_tokens",
    "schema_migrations",
]


def read_all_schema_sql() -> str:
    parts: list[str] = []
    for name in SCHEMA_FILES:
        parts.append((SQL_DIR / name).read_text(encoding="utf-8"))
    return "\n".join(parts)


def apply_schema(conn) -> None:  # psycopg connection
    """Baseline schema (idempotent CREATE ... IF NOT EXISTS), then any versioned migrations not yet applied."""
    sql = read_all_schema_sql()
    with conn.cursor() as cur:
        # Several API workers / containers start at once: only one applies the schema at a time (the others wait,
        # then find everything already in place). Concurrent CREATE ... IF NOT EXISTS can otherwise collide.
        # A transaction-level lock is released by the caller's commit.
        cur.execute("SELECT pg_advisory_xact_lock(872341)")
        cur.execute(sql)
    apply_migrations(conn)


def migration_files() -> list[Path]:
    return sorted(MIGRATIONS_DIR.glob("*.sql")) if MIGRATIONS_DIR.is_dir() else []


def _migration_statement_timeout_ms() -> int:
    """Upper bound for each statement of a pending migration (MIGRATION_STATEMENT_TIMEOUT_MS, default 10 min).

    A migration that hangs (lock wait, runaway back-fill) then fails and rolls back atomically instead of blocking
    API start-up forever. 0 disables the limit."""
    import os

    try:
        return max(0, int(os.environ.get("MIGRATION_STATEMENT_TIMEOUT_MS", "600000") or 600000))
    except ValueError:
        return 600000


def _prepare_migration_session(cur, local: bool) -> None:
    """Settings the migration bodies rely on, scoped to the migration transaction (`local`).

    - hr.s3_bucket: the back-fill (0012/0013, hr.sync_from_legacy) registers legacy S3 keys in hr.files with the
      bucket they live in. Empty when S3_BUCKET is unset (files are then marked bucket 'UNSET' and listed by the
      Appendix C checks).
    - statement_timeout: see _migration_statement_timeout_ms.
    """
    import os

    cur.execute("SELECT set_config('hr.s3_bucket', %s, %s)", ((os.environ.get("S3_BUCKET") or "").strip(), local))
    cur.execute("SELECT set_config('statement_timeout', %s, %s)", (str(_migration_statement_timeout_ms()), local))


def apply_migrations(conn) -> list[str]:
    """Run each db/migrations/NNNN_name.sql exactly once, in order. Applied versions live in schema_migrations.

    Add a new numbered file for every schema change instead of editing the baseline files, so existing databases
    (Neon) and fresh ones converge on the same schema. A file's checksum is stored; editing an applied migration
    is refused so history cannot silently diverge.
    """
    import hashlib

    applied_now: list[str] = []
    prepared = False
    autocommit = bool(getattr(conn, "autocommit", False))
    with conn.cursor() as cur:
        cur.execute(
            """CREATE TABLE IF NOT EXISTS schema_migrations (
                 version TEXT PRIMARY KEY,
                 checksum TEXT NOT NULL,
                 applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
               )"""
        )
        cur.execute("SELECT version, checksum FROM schema_migrations")
        done = {row_value(row, "version", 0): row_value(row, "checksum", 1) for row in cur.fetchall()}
        for path in migration_files():
            version = path.stem
            body = path.read_text(encoding="utf-8")
            checksum = hashlib.sha256(body.encode("utf-8")).hexdigest()
            if version in done:
                if done[version] != checksum:
                    raise RuntimeError(f"Migration {version} was edited after it was applied. Add a new migration instead.")
                continue
            if not prepared:
                # Only when something is pending, so an up-to-date start-up runs exactly the statements it did before.
                _prepare_migration_session(cur, local=not autocommit)
                prepared = True
            cur.execute(body)
            cur.execute("INSERT INTO schema_migrations (version, checksum) VALUES (%s, %s)", (version, checksum))
            applied_now.append(version)
        if prepared and autocommit:
            # Session-level in autocommit mode: do not leave the timeout on a (possibly pooled) connection.
            cur.execute("RESET statement_timeout")
            cur.execute("SELECT set_config('hr.s3_bucket', '', false)")
    return applied_now
