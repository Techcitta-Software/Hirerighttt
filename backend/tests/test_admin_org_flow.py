import asyncio
import json

from app.admin_account import configured_admin_email, configured_admin_password, ensure_single_admin_user, is_admin_email
from app.dispatch.api_dispatch import handle_api_dispatch
from app.dispatch.context import DispatchContext
from app.node_config import config
from app.server import runtime


class _FakeRequest:
    def __init__(self, method: str, path: str, body: dict | None = None, headers: dict | None = None):
        self.method = method
        self.url = type("U", (), {"path": path, "query": ""})()
        self.headers = headers or {}
        self.query_params = {}
        self._raw = json.dumps(body or {}).encode("utf-8")


def _make_ctx(db: dict):
    async def save_db(next_db):
        if next_db is not db:
            db.clear()
            db.update(next_db)

    return DispatchContext(
        load_db=lambda: db,
        save_db=save_db,
        rate_limit=lambda *_args, **_kwargs: True,
        config=config,
        is_prod_like=False,
        client_ip=lambda _r: "127.0.0.1",
    )


def test_single_env_admin_account_and_org_provisioning_flow(monkeypatch, tmp_path):
    monkeypatch.setenv("ADMIN_EMAIL", "admin@hirerighttt.com")
    monkeypatch.setenv("ADMIN_PASSWORD", "HireRightAdmin#2026")
    assert configured_admin_email() == "admin@hirerighttt.com"
    assert configured_admin_password() == "HireRightAdmin#2026"
    assert is_admin_email("admin@hirerighttt.com") is True
    assert is_admin_email("employer@hireright.com") is False

    db: dict = {"users": [], "organizations": [], "organizationRequests": [], "contactRequests": []}
    ensure_single_admin_user(db)
    assert len(db["users"]) == 1
    assert db["users"][0]["email"] == "admin@hirerighttt.com"
    assert db["users"][0]["isAdmin"] is True

    sessions: dict[str, str] = {}

    async def fake_read_json(req):
        return json.loads(req._raw.decode("utf-8"))

    async def fake_require_auth(req):
        tok = (req.headers.get("authorization") or "").replace("Bearer ", "").strip()
        if tok not in sessions:
            raise PermissionError("Unauthorized")
        return sessions[tok]

    monkeypatch.setattr(runtime, "read_json_body", fake_read_json)
    monkeypatch.setattr(runtime, "require_auth_email", fake_require_auth)
    monkeypatch.setattr(runtime, "client_ip", lambda _r: "127.0.0.1")

    ctx = _make_ctx(db)

    async def dispatch(req):
        return await handle_api_dispatch(req, ctx)

    async def run_flow():
        # 1. Public org access request
        res = await dispatch(
            _FakeRequest(
                "POST",
                "/api/organizations/request",
                {
                    "name": "Riya Sen",
                    "companyName": "Acme Hiring Pvt Ltd",
                    "email": "riya@acmehiring.com",
                    "phone": "+919876543210",
                    "teamSize": "26-100",
                    "notes": "Need 10 backend interviews",
                },
            )
        )
        assert res.status_code == 200
        req_id = json.loads(res.body)["request"]["id"]

        # 2. Public complaint submission
        res = await dispatch(
            _FakeRequest(
                "POST",
                "/api/contact",
                {
                    "name": "Vikram",
                    "email": "vikram@example.com",
                    "type": "complaint",
                    "message": "Microphone level warning appeared twice during my test.",
                },
            )
        )
        assert res.status_code == 200
        contact_id = json.loads(res.body)["id"]

        # 3. Non-admin gets 403 on admin overview
        sessions["cand-tok"] = "vikram@example.com"
        res = await dispatch(_FakeRequest("GET", "/api/admin/overview", headers={"authorization": "Bearer cand-tok"}))
        assert res.status_code == 403

        # 4. Admin views both org request and complaint
        sessions["admin-tok"] = "admin@hirerighttt.com"
        res = await dispatch(_FakeRequest("GET", "/api/admin/overview", headers={"authorization": "Bearer admin-tok"}))
        assert res.status_code == 200
        overview = json.loads(res.body)
        assert overview["pendingRequestsCount"] == 1
        assert overview["openContactsCount"] == 1
        assert overview["organizationRequests"][0]["companyName"] == "Acme Hiring Pvt Ltd"
        assert overview["contactRequests"][0]["type"] == "complaint"

        # 5. Admin provisions org & gets temp password
        res = await dispatch(
            _FakeRequest(
                "POST",
                "/api/admin/organizations/provision",
                {"requestId": req_id},
                headers={"authorization": "Bearer admin-tok"},
            )
        )
        assert res.status_code == 200
        prov = json.loads(res.body)
        assert prov["ok"] is True
        assert prov["email"] == "riya@acmehiring.com"
        assert prov["tempPassword"]
        org_user = next(u for u in db["users"] if u["email"] == "riya@acmehiring.com")
        assert org_user["mustChangePassword"] is True
        assert org_user["role"] == "employer"

        # 6. Admin resolves complaint
        res = await dispatch(
            _FakeRequest(
                "POST",
                "/api/admin/contacts/status",
                {"id": contact_id, "status": "resolved"},
                headers={"authorization": "Bearer admin-tok"},
            )
        )
        assert res.status_code == 200
        assert json.loads(res.body)["contact"]["status"] == "resolved"

        # 7. Admin views provisioned organisation & updates permissions
        res = await dispatch(_FakeRequest("GET", "/api/admin/overview", headers={"authorization": "Bearer admin-tok"}))
        assert res.status_code == 200
        overview2 = json.loads(res.body)
        assert len(overview2["organizations"]) == 1
        org = overview2["organizations"][0]
        assert org["permissions"]["canCreateJobs"] is True
        assert org["permissions"]["canManageTeam"] is True

        res = await dispatch(
            _FakeRequest(
                "POST",
                "/api/admin/organizations/permissions",
                {
                    "organizationId": org["id"],
                    "status": "suspended",
                    "permissions": {"canCreateJobs": False, "canInviteCandidates": True},
                },
                headers={"authorization": "Bearer admin-tok"},
            )
        )
        assert res.status_code == 200
        updated_org = json.loads(res.body)["organization"]
        assert updated_org["status"] == "suspended"
        assert updated_org["permissions"]["canCreateJobs"] is False
        assert updated_org["permissions"]["canInviteCandidates"] is True

    asyncio.run(run_flow())
