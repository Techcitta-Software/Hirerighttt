"""Re-run the legacy -> hr back-fill (phase P2) and print per-table counts and orphans. Counts only, never values.

    cd backend
    python -m app.data.tools.sync_legacy             # sync + Appendix C checks, commit
    python -m app.data.tools.sync_legacy --dry-run   # sync + checks inside a transaction that is rolled back
    python -m app.data.tools.sync_legacy --verify    # checks only (read-only)
    python -m app.data.tools.sync_legacy --json      # machine-readable output

Uses DATABASE_URL (repo-root .env or the environment; the environment wins) unless --database-url is given.
S3_BUCKET is passed to the function as `hr.s3_bucket` so legacy S3 keys are registered with their bucket.

hr.sync_from_legacy() is legacy -> hr ONLY and must not run after the first P4 read switch (the P4 release replaces
it with a function that raises). Exit code: 0 = all parity checks passed, 1 = a check failed, 2 = usage/connection.
"""

from __future__ import annotations

import argparse
import json
import os
import sys


def _database_url(explicit: str | None) -> str:
    if explicit:
        return explicit
    from app.load_env import load_env

    load_env()
    return (os.environ.get("DATABASE_URL") or "").strip()


def run(database_url: str, *, verify_only: bool = False, dry_run: bool = False) -> dict:
    import psycopg

    from app.data.db import _pool_conninfo
    from app.data.tools.hr_verify import run_checks

    out: dict = {}
    with psycopg.connect(_pool_conninfo(database_url)) as conn:
        if verify_only:
            conn.read_only = True
        else:
            conn.execute(
                "SELECT set_config('hr.s3_bucket', %s, true)", ((os.environ.get("S3_BUCKET") or "").strip(),)
            )
            out["sync"] = conn.execute("SELECT hr.sync_from_legacy()").fetchone()[0]
        out["checks"] = run_checks(conn)
        if dry_run or verify_only:
            conn.rollback()
        else:
            conn.commit()
    out["committed"] = not (dry_run or verify_only)
    return out


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--verify", action="store_true", help="only run the Appendix C checks (read-only)")
    parser.add_argument("--dry-run", action="store_true", help="sync and check, then roll back")
    parser.add_argument("--json", action="store_true", help="print JSON")
    parser.add_argument("--database-url", default=None, help="defaults to DATABASE_URL")
    args = parser.parse_args(argv)

    url = _database_url(args.database_url)
    if not url:
        print("DATABASE_URL is not set", file=sys.stderr)
        return 2
    try:
        result = run(url, verify_only=args.verify, dry_run=args.dry_run)
    except Exception as exc:  # connection / SQL error: report the type and message, never the URL
        print(f"sync_legacy failed: {type(exc).__name__}: {str(exc).replace(url, '<DATABASE_URL>')}", file=sys.stderr)
        return 2

    if args.json:
        print(json.dumps(result, indent=2, sort_keys=True, default=str))
    else:
        from app.data.tools.hr_verify import format_report

        if "sync" in result:
            print("hr.sync_from_legacy():")
            for key, value in sorted(result["sync"].items()):
                print(f"  {key:<40} {value}")
            print()
        print(format_report(result["checks"]))
        print("committed" if result["committed"] else "rolled back (nothing written)")
    return 0 if result["checks"]["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
