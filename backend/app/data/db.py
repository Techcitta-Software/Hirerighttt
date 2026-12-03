"""Connection pool and transactions for the data-access layer (design §5.2).

The pool code moved here verbatim from app/db/store.py, which re-exports the old names, so there is still exactly one
pool per process and runtime behaviour is unchanged. New code (repositories, P3+) uses `tx()`:

    with tx(database_url, organization_id=org_id, user_id=uid) as conn:
        repo.do_something(conn, ...)

One transaction per unit of work; `app.organization_id` / `app.user_id` are set transaction-locally for the RLS
policies prepared in 0010_hr_schema.sql (D4: created, not enabled yet).
"""

from __future__ import annotations

import os
import threading
import time
import weakref
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, unquote, urlparse

import certifi
from psycopg import Connection
from psycopg.conninfo import make_conninfo
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

_pool: ConnectionPool | None = None
_pool_lock = threading.Lock()


def _require_database_url(database_url: str) -> str:
    url = (database_url or "").strip()
    if not url:
        raise RuntimeError(
            "DATABASE_URL is required. Set Neon PostgreSQL in repo-root .env (see .env.example)"
        )
    return url


def _pg_ssl(database_url: str) -> str | None:
    if "sslmode=require" in database_url.lower() or "neon.tech" in database_url or "amazonaws.com" in database_url:
        return "require"
    return None


_RDS_CA_BUNDLE = Path(__file__).with_name("rds-global-bundle.pem")


def _ssl_root_cert(hostname: str) -> str:
    """CA bundle for verify-full. RDS is signed by Amazon's CA, which is not in the public certifi bundle."""
    override = (os.environ.get("PG_SSL_ROOT_CERT") or "").strip()
    if override:
        return override
    host = (hostname or "").lower().rstrip(".")
    if host.endswith(".rds.amazonaws.com") or host.endswith(".rds.amazonaws.com.cn"):
        return str(_RDS_CA_BUNDLE)
    return certifi.where()


def _pool_conninfo(database_url: str) -> str:
    url = _require_database_url(database_url)
    parsed = urlparse(url)
    hostname = parsed.hostname or "localhost"
    query = parse_qs(parsed.query)
    direct_dns = os.environ.get("PG_DIRECT_DNS", "").lower() in ("1", "true", "yes")
    if _pg_ssl(url) and direct_dns:
        # AWS (Aurora / RDS Proxy): the VPC resolver is reliable, and the cluster endpoint's IP changes on fail-over,
        # so connect by name. Verify the server certificate against the bundle in PG_SSL_ROOT_CERT (Amazon RDS CAs).
        kwargs_direct: dict[str, Any] = {
            "host": hostname,
            "port": parsed.port or 5432,
            "dbname": unquote(parsed.path.lstrip("/")),
            "sslmode": "verify-full",
            "sslrootcert": _ssl_root_cert(hostname),
        }
        if parsed.username:
            kwargs_direct["user"] = unquote(parsed.username)
        if parsed.password:
            kwargs_direct["password"] = unquote(parsed.password)
        return make_conninfo(**kwargs_direct)
    if _pg_ssl(url):
        # Imported here: `app.db` (package __init__) imports app.db.store, which imports this module.
        from app.db.resolve_pg_host import resolve_pg_host

        host, servername = resolve_pg_host(hostname)
    else:
        # Local / docker / CI Postgres (no TLS requested): connect straight to the host. The resolver below forces
        # verified TLS, which a plain self-hosted server does not offer.
        host, servername = hostname, None
    channel_binding = (query.get("channel_binding") or [None])[0]
    kwargs: dict[str, Any] = {
        "port": parsed.port or 5432,
        "dbname": unquote(parsed.path.lstrip("/")),
    }
    if parsed.username:
        kwargs["user"] = unquote(parsed.username)
    if parsed.password:
        kwargs["password"] = unquote(parsed.password)
    if servername:
        kwargs["host"] = servername
        kwargs["hostaddr"] = host
        kwargs["sslmode"] = "verify-full"
        kwargs["sslrootcert"] = _ssl_root_cert(servername)
    else:
        kwargs["host"] = host
        sslmode = _pg_ssl(url) or (query.get("sslmode") or [None])[0]
        if sslmode:
            kwargs["sslmode"] = sslmode
    if channel_binding:
        kwargs["channel_binding"] = channel_binding
    return make_conninfo(**kwargs)


# Testing a pooled connection before handing it out costs an extra round trip on EVERY query (0.1 ms locally, ~1 ms
# in-region, 100+ ms to a remote database). A connection that went back to the pool moments ago is almost certainly
# still alive, so only connections idle for longer than DB_POOL_CHECK_IDLE_SECONDS (default 30 s; 0 = always) are
# tested. Keepalives, max_idle and max_lifetime still recycle connections, and a broken connection is discarded by
# the pool when it is returned.
_conn_returned_at: "weakref.WeakKeyDictionary[Connection, float]" = weakref.WeakKeyDictionary()
_conn_returned_lock = threading.Lock()


def _pool_check_idle_seconds() -> float:
    try:
        return max(0.0, float(os.environ.get("DB_POOL_CHECK_IDLE_SECONDS", "30") or 30))
    except ValueError:
        return 30.0


def _note_connection_returned(conn: Connection) -> None:
    with _conn_returned_lock:
        _conn_returned_at[conn] = time.monotonic()


def _check_connection_if_idle(conn: Connection) -> None:
    with _conn_returned_lock:
        returned = _conn_returned_at.get(conn)
    if returned is not None and time.monotonic() - returned < _pool_check_idle_seconds():
        return
    ConnectionPool.check_connection(conn)


def _ensure_pool(database_url: str) -> ConnectionPool:
    global _pool
    with _pool_lock:
        if _pool is None:
            _pool = ConnectionPool(
                conninfo=_pool_conninfo(database_url),
                min_size=int(os.environ.get("DB_POOL_MIN", "2") or 2),
                max_size=int(os.environ.get("DB_POOL_MAX", "10") or 10),
                kwargs={
                    "row_factory": dict_row,
                    "connect_timeout": 15,
                    # Neon closes idle connections; keepalives help the OS notice, and the checks below replace dead ones.
                    "keepalives": 1,
                    "keepalives_idle": 30,
                    "keepalives_interval": 10,
                    "keepalives_count": 3,
                },
                check=_check_connection_if_idle,  # test a pooled connection that sat idle before handing it out
                reset=_note_connection_returned,
                max_idle=120,  # recycle before the server's idle timeout
                max_lifetime=900,
                reconnect_timeout=60,
                open=True,
            )
        return _pool


def pool(database_url: str) -> ConnectionPool:
    """The process-wide pool (created on first use)."""
    return _ensure_pool(_require_database_url(database_url))


def close_pool() -> None:
    global _pool
    with _pool_lock:
        current, _pool = _pool, None
    if current:
        current.close()


def _default_database_url() -> str:
    from app.node_config import config

    return config.database_url or ""


@contextmanager
def tx(
    database_url: str | None = None,
    *,
    organization_id: Any = None,
    user_id: Any = None,
    statement_timeout_ms: int | None = None,
    bypass_rls: bool = False,
) -> Iterator[Connection]:
    """One pooled connection, one transaction: commits when the block ends, rolls back on an exception.

    Tenant / user context and the statement timeout are transaction-local (`set_config(..., true)`), so nothing leaks
    to the next borrower of the pooled connection. Repositories take this `conn` explicitly (the caller owns the
    transaction).
    """
    p = pool(database_url if database_url is not None else _default_database_url())
    with p.connection() as conn:
        with conn.transaction():
            settings: list[tuple[str, str]] = []
            if organization_id is not None:
                settings.append(("app.organization_id", str(organization_id)))
            if user_id is not None:
                settings.append(("app.user_id", str(user_id)))
            if bypass_rls:
                settings.append(("app.bypass_rls", "on"))
            if statement_timeout_ms is not None:
                settings.append(("statement_timeout", str(max(0, int(statement_timeout_ms)))))
            for name, value in settings:
                conn.execute("SELECT set_config(%s, %s, true)", (name, value))
            yield conn
