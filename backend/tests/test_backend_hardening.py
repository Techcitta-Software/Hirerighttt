"""Regression tests for backend hardening items #8-#12."""

from __future__ import annotations

import ast
import asyncio
import json
import logging
import threading
from pathlib import Path
from types import SimpleNamespace

from fastapi.testclient import TestClient

from app.db import atomic, uow
from app.db import store as db_store
from app.main import app as main_app
from app.node_config import config
from app.routes import auth_node, candidate_routes, confidential_routes, tts_node
from app.server import background, ratelimit, runtime
from app.server.create_app import create_app
from app.services import streaming_stt
from tests.test_security_fixes import _auth, env  # noqa: F401


def test_native_openapi_routers_and_dispatch_removed():
    """#8: Native FastAPI routers expose >= 65 paths and legacy app.dispatch is gone."""
    assert not (Path(__file__).resolve().parents[1] / "app" / "dispatch").exists()
    middleware_names = [getattr(m.cls, "__name__", str(m.cls)) for m in main_app.user_middleware]
    assert "python_api_dispatch" not in middleware_names

    schema = main_app.openapi()
    paths = set(schema["paths"].keys())
    assert len(paths) >= 65
    expected = {
        "/api/jobs",
        "/api/applications",
        "/api/vendor/jobs",
        "/api/vendor/applicants/{app_id}",
        "/api/interview/start",
        "/api/admin/overview",
        "/api/confidential/candidates",
        "/api/payments/retake/status",
        "/api/internal/interview-reminders",
        "/api/assessments",
    }
    missing = expected - paths
    assert not missing, f"Missing expected native paths: {sorted(missing)}"


def test_atomic_mutations_preserve_concurrent_disjoint_updates():
    """#9: Concurrent atomic mutations to disjoint keys preserve both updates."""
    db = {
        "users": [{"id": "u1", "email": "cand@example.com", "name": "Cand", "role": "jobseeker"}],
        "profiles": {"cand@example.com": {"currentRole": "Engineer", "skills": ["Python"]}},
        "employerApplications": [
            {"id": "app-1", "organizationId": "org-1", "jobId": "job-1", "status": "applied", "data": {}}
        ],
        "jobs": [{"id": "job-1", "organizationId": "org-1", "title": "SWE", "status": "published"}],
    }

    async def run() -> None:
        async def set_profile_a():
            def mut(cur, acc):
                nxt = dict(cur)
                nxt["headline"] = "Backend"
                return True, nxt, acc

            await atomic.mutate_profile(db, "cand@example.com", mut)

        async def set_profile_b():
            def mut(cur, acc):
                nxt = dict(cur)
                nxt["location"] = "Bengaluru"
                return True, nxt, acc

            await atomic.mutate_profile(db, "cand@example.com", mut)

        async def set_app_status():
            def mut(app_obj):
                app_obj["status"] = "shortlisted"
                return True, None

            await atomic.mutate_employer_application(db, "app-1", mut)

        async def set_app_note():
            def mut(app_obj):
                app_obj.setdefault("data", {})["note"] = "Strong SQL"
                return True, None

            await atomic.mutate_employer_application(db, "app-1", mut)

        async def set_job_title():
            def mut(job):
                job["title"] = "Senior SWE"
                return True, None

            await atomic.mutate_job(db, "job-1", mut)

        async def set_job_location():
            def mut(job):
                job["location"] = "Remote"
                return True, None

            await atomic.mutate_job(db, "job-1", mut)

        await asyncio.gather(
            set_profile_a(),
            set_profile_b(),
            set_app_status(),
            set_app_note(),
            set_job_title(),
            set_job_location(),
        )

    asyncio.run(run())
    assert db["profiles"]["cand@example.com"]["headline"] == "Backend"
    assert db["profiles"]["cand@example.com"]["location"] == "Bengaluru"
    assert db["employerApplications"][0]["status"] == "shortlisted"
    assert db["employerApplications"][0]["data"]["note"] == "Strong SQL"
    assert db["jobs"][0]["title"] == "Senior SWE"
    assert db["jobs"][0]["location"] == "Remote"


def test_uow_partial_jsonb_merges_emit_jsonb_concat_sql():
    """#9: UnitOfWork partial updates merge changed keys with `data || %s::jsonb`."""
    executed: list[tuple[str, tuple]] = []

    class _FakeConn:
        def execute(self, sql: str, params=()):
            executed.append((sql, params))
            return SimpleNamespace(rowcount=1)

    conn = _FakeConn()
    uow._upsert_applications(
        conn,
        [
            (
                "cand@example.com",
                [{"id": "a1", "title": "Role A", "status": "Selected"}],
                [{"id": "a1", "title": "Role A", "status": "Applied"}],
            )
        ],
    )
    assert any("data = (data || %s::jsonb) - %s::text[]" in sql for sql, _ in executed)
    assert json.loads(executed[0][1][0]) == {"status": "Selected"}

    executed.clear()
    uow._write_employer_apps(
        conn,
        [
            (
                {
                    "id": "ea-1",
                    "organizationId": "org-1",
                    "jobId": "job-1",
                    "status": "shortlisted",
                    "data": {"atsScore": 80, "note": "Good"},
                },
                {
                    "id": "ea-1",
                    "organizationId": "org-1",
                    "jobId": "job-1",
                    "status": "applied",
                    "data": {"atsScore": 80},
                },
            )
        ],
    )
    assert any("SET data = (data || %s::jsonb) - %s::text[]" in sql for sql, _ in executed)
    assert json.loads(executed[0][1][0]) == {"note": "Good"}


def test_async_routes_offload_db_work_to_worker_threads(env, monkeypatch):  # noqa: F811
    """#10: Async route handlers execute blocking DB/UoW operations off the event loop thread."""
    client, db, _pool = env
    loop_thread_id: int | None = None
    seen: list[tuple[str, int]] = []

    async def capture_loop_thread(request):
        nonlocal loop_thread_id
        loop_thread_id = threading.get_ident()
        return await real_require_auth(request)

    real_require_auth = runtime.require_auth_email
    monkeypatch.setattr(runtime, "require_auth_email", capture_loop_thread)
    monkeypatch.setattr(auth_node, "upsert_candidate_talent", lambda *_a, **_k: asyncio.sleep(0))

    orig_find_user = atomic.find_user if hasattr(atomic, "find_user") else None
    del orig_find_user
    import app.db.finders as finders

    real_find_user = finders.find_user

    def tracked_find_user(db_arg, email=None, user_id=None):
        seen.append(("find_user", threading.get_ident()))
        return real_find_user(db_arg, email=email, user_id=user_id)

    monkeypatch.setattr(finders, "find_user", tracked_find_user)

    res = client.put("/api/profile", headers=_auth("tok-cand"), json={"headline": "Worker thread check"})
    assert res.status_code == 200, res.text
    assert loop_thread_id is not None
    assert any(op == "find_user" and tid != loop_thread_id for op, tid in seen)

    # Track GET/POST /api/applications via db_store / candidate_submitted_application
    real_submitted = candidate_routes.candidate_submitted_application

    def tracked_submitted(*args, **kwargs):
        seen.append(("candidate_submitted_application", threading.get_ident()))
        return real_submitted(*args, **kwargs)

    monkeypatch.setattr(candidate_routes, "candidate_submitted_application", tracked_submitted)
    monkeypatch.setattr(candidate_routes, "persistence_ready", lambda _u: False)
    seen.clear()
    res_post = client.post(
        "/api/applications",
        headers=_auth("tok-cand"),
        json={"title": "Role X", "company": "Acme"},
    )
    assert res_post.status_code == 201, res_post.text
    assert any(op == "candidate_submitted_application" and tid != loop_thread_id for op, tid in seen)

    seen.clear()
    res_get = client.get("/api/applications", headers=_auth("tok-cand"))
    assert res_get.status_code == 200, res_get.text

    # Track GET /api/confidential/candidates via vault_for_org
    real_vault_for_org = confidential_routes.vault_for_org

    def tracked_vault(db_arg, tid):
        seen.append(("vault_for_org", threading.get_ident()))
        return real_vault_for_org(db_arg, tid)

    monkeypatch.setattr(confidential_routes, "vault_for_org", tracked_vault)
    seen.clear()
    res_conf = client.get("/api/confidential/candidates", headers=_auth("tok-emp"))
    assert res_conf.status_code == 200, res_conf.text
    assert any(op == "vault_for_org" and tid != loop_thread_id for op, tid in seen)


def test_routes_ast_has_no_direct_sync_finder_calls_in_async_defs():
    """#10: Async route handlers do not call sync find_user/find_job/vault_for_org directly."""
    routes_dir = Path(__file__).resolve().parents[1] / "app" / "routes"
    forbidden = {"find_user", "find_job", "vault_for_org"}
    violations: list[str] = []

    for py_file in sorted(routes_dir.glob("*.py")):
        tree = ast.parse(py_file.read_text(encoding="utf-8"), filename=str(py_file))
        for node in ast.walk(tree):
            if not isinstance(node, ast.AsyncFunctionDef):
                continue
            # Visit direct statements/expressions inside this async def, skipping nested sync defs.
            stack = list(ast.iter_child_nodes(node))
            while stack:
                cur = stack.pop()
                if isinstance(cur, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda)):
                    continue
                if isinstance(cur, ast.Call):
                    fn_name = cur.func.id if isinstance(cur.func, ast.Name) else None
                    if fn_name in forbidden:
                        violations.append(
                            f"{py_file.name}:{cur.lineno} {node.name} calls {fn_name}() directly"
                        )
                stack.extend(ast.iter_child_nodes(cur))

    assert not violations, "\n".join(violations)


def test_lifespan_drains_background_tasks_before_closing_store(monkeypatch):
    """#11: App shutdown awaits background tasks via background.drain() before closing pools."""
    events: list[str] = []
    original_url = config.database_url
    object.__setattr__(config, "database_url", "")

    def tracked_close_store():
        events.append("close_store")

    async def tracked_close_http():
        events.append("close_http")

    import app.db as app_db
    import app.services.gemini_client as gemini_mod

    monkeypatch.setattr(app_db, "close_store", tracked_close_store)
    monkeypatch.setattr(db_store, "close_store", tracked_close_store)
    monkeypatch.setattr(gemini_mod, "close_shared_http_client", tracked_close_http)

    async def slow_bg():
        await asyncio.sleep(0.05)
        events.append("task_done")

    try:
        fresh_app = create_app()

        @fresh_app.get("/_test/spawn")
        async def _spawn_endpoint():
            background.spawn(slow_bg(), name="hardening-test")
            return {"ok": True}

        with TestClient(fresh_app) as client:
            assert client.get("/_test/spawn").status_code == 200
    finally:
        object.__setattr__(config, "database_url", original_url)

    assert "task_done" in events and "close_store" in events
    assert events.index("task_done") < events.index("close_store")


def test_websocket_stt_masks_unexpected_exception_and_profile_logs_talent_failure(env, monkeypatch, caplog):  # noqa: F811
    """#12: WebSocket masks internal error messages; profile talent sync failures log a warning."""
    client, _db, _pool = env

    # Part 1: WebSocket STT stream masks raw exception text
    monkeypatch.setattr(streaming_stt, "streaming_stt_enabled", lambda: True)
    monkeypatch.setenv("JWT_SECRET", "hardening-ws-secret-key-for-tests-1234")
    ws_token = streaming_stt.create_stt_ws_token("cand@example.com")

    class _ExplodingSession:
        async def start(self) -> None:
            raise RuntimeError("INTERNAL_SECRET_42_DB_CONN_STRING")

        async def close(self) -> None:
            return None

    monkeypatch.setattr(tts_node, "streaming_stt", streaming_stt)
    monkeypatch.setattr(streaming_stt, "create_streaming_session", lambda **_k: _ExplodingSession())
    monkeypatch.setattr(tts_node, "_is_active_user", lambda _e: asyncio.sleep(0, result=True))

    with caplog.at_level(logging.ERROR):
        with client.websocket_connect(f"/api/interview/stt/stream?token={ws_token}") as ws:
            msg = ws.receive_json()
    assert msg == {"type": "error", "detail": "Live transcription encountered an error."}
    assert "INTERNAL_SECRET_42" not in json.dumps(msg)

    # Part 2: PUT /api/profile logs warning when upsert_candidate_talent raises
    monkeypatch.setattr(ratelimit, "allow", lambda *_a, **_k: True)

    async def failing_talent(*_a, **_k):
        raise RuntimeError("index boom")

    monkeypatch.setattr(auth_node, "upsert_candidate_talent", failing_talent)
    monkeypatch.setattr(
        atomic,
        "_uses_postgres_row_lock",
        lambda *_a, **_k: False,
    )
    caplog.clear()
    with caplog.at_level(logging.WARNING, logger="hireright.auth"):
        res = client.put("/api/profile", headers=_auth("tok-cand"), json={"headline": "Warn log check"})
    assert res.status_code == 200, res.text
    assert any(
        rec.levelno == logging.WARNING and "talent index" in rec.getMessage().lower()
        for rec in caplog.records
    )
