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
        if hasattr(req, "_raw"):
            return json.loads(req._raw.decode("utf-8"))
        return json.loads((await req.body()).decode("utf-8") or "{}")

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
        assert prov["emailSent"] is False
        assert "not configured" in (prov["emailError"] or "").lower()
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
        return prov["tempPassword"]

    temp_password = asyncio.run(run_flow())

    # 8. First login with tempPassword -> mustChangePassword=True -> forced change-password -> login with new password
    from fastapi.testclient import TestClient
    from app.main import app

    async def fake_save_db(next_db):
        if next_db is not db:
            db.clear()
            db.update(next_db)

    async def fake_register_session(token: str, email: str) -> None:
        sessions[token] = email

    monkeypatch.setattr(runtime, "load_db", lambda: db)
    monkeypatch.setattr(runtime, "save_db", fake_save_db)
    monkeypatch.setattr(runtime, "register_session", fake_register_session)
    monkeypatch.setattr(runtime, "rate_limit", lambda *_args, **_kwargs: True)
    monkeypatch.setattr(runtime, "forget_sessions", lambda **_kwargs: None)

    with TestClient(app) as client:
        login_res = client.post(
            "/api/login",
            json={
                "email": "riya@acmehiring.com",
                "password": temp_password,
                "expectedRole": "employer",
            },
        )
        assert login_res.status_code == 200, login_res.text
        login_body = login_res.json()
        assert login_body["user"]["mustChangePassword"] is True
        assert login_body["user"]["role"] == "employer"
        first_token = login_body["token"]

        me_res = client.get("/api/me?lite=1", headers={"authorization": f"Bearer {first_token}"})
        assert me_res.status_code == 200, me_res.text
        assert me_res.json()["user"]["mustChangePassword"] is True

        same_pw_res = client.post(
            "/api/password/change",
            json={"newPassword": temp_password},
            headers={"authorization": f"Bearer {first_token}"},
        )
        assert same_pw_res.status_code == 400

        change_res = client.post(
            "/api/password/change",
            json={"newPassword": "RiyaNewPass#2026"},
            headers={"authorization": f"Bearer {first_token}"},
        )
        assert change_res.status_code == 200, change_res.text
        change_body = change_res.json()
        assert change_body["ok"] is True
        new_token = change_body["token"]

        org_user = next(u for u in db["users"] if u["email"] == "riya@acmehiring.com")
        assert org_user["mustChangePassword"] is False

        me_after = client.get("/api/me?lite=1", headers={"authorization": f"Bearer {new_token}"})
        assert me_after.status_code == 200, me_after.text
        assert me_after.json()["user"]["mustChangePassword"] is False

        old_login = client.post(
            "/api/login",
            json={"email": "riya@acmehiring.com", "password": temp_password},
        )
        assert old_login.status_code == 401

        new_login = client.post(
            "/api/login",
            json={
                "email": "riya@acmehiring.com",
                "password": "RiyaNewPass#2026",
                "expectedRole": "employer",
            },
        )
        assert new_login.status_code == 200, new_login.text
        assert new_login.json()["user"]["mustChangePassword"] is False

    # 9. Admin deletes the organisation
    org_id = db["organizations"][0]["id"]
    del_res = asyncio.run(
        dispatch(
            _FakeRequest(
                "POST",
                "/api/admin/organizations/delete",
                {"organizationId": org_id},
                headers={"authorization": "Bearer admin-tok"},
            )
        )
    )
    assert del_res.status_code == 200
    assert json.loads(del_res.body)["deletedId"] == org_id
    assert len(db["organizations"]) == 0
    assert org_user["status"] == "suspended"

    # 10. Mark as read & permanent deletion of contact/complaint and org request
    async def verify_read_and_delete():
        mark_res = await dispatch(
            _FakeRequest(
                "POST",
                "/api/admin/notifications/read",
                {"all": True},
                headers={"authorization": "Bearer admin-tok"},
            )
        )
        assert mark_res.status_code == 200
        assert db["organizationRequests"][0]["adminRead"] is True
        assert db["contactRequests"][0]["adminRead"] is True

        cid = db["contactRequests"][0]["id"]
        del_contact = await dispatch(
            _FakeRequest(
                "POST",
                "/api/admin/contacts/delete",
                {"id": cid},
                headers={"authorization": "Bearer admin-tok"},
            )
        )
        assert del_contact.status_code == 200
        assert len(db["contactRequests"]) == 0

        rid = db["organizationRequests"][0]["id"]
        del_req = await dispatch(
            _FakeRequest(
                "POST",
                "/api/admin/organizations/request/delete",
                {"requestId": rid},
                headers={"authorization": "Bearer admin-tok"},
            )
        )
        assert del_req.status_code == 200
        assert len(db["organizationRequests"]) == 0

        ov = await dispatch(_FakeRequest("GET", "/api/admin/overview", headers={"authorization": "Bearer admin-tok"}))
        ov_data = json.loads(ov.body)
        assert ov_data["organizationRequests"] == []
        assert ov_data["contactRequests"] == []

    asyncio.run(verify_read_and_delete())


def test_provision_email_delivery_and_uow_must_change_password(monkeypatch):
    from app.db import uow
    from app.dispatch import api_dispatch

    # Verify UOW row mapping & writer include mustChangePassword
    mapped_true = uow._user_obj(
        {
            "id": "u1",
            "email": "org@example.com",
            "name": "Org User",
            "password_hash": "hash",
            "role": "employer",
            "must_change_password": True,
        }
    )
    assert mapped_true["mustChangePassword"] is True

    mapped_false = uow._user_obj(
        {
            "id": "u2",
            "email": "org2@example.com",
            "name": "Org User 2",
            "password_hash": "hash",
            "role": "employer",
        }
    )
    assert mapped_false["mustChangePassword"] is False

    captured_params = []

    class _FakeConn:
        def execute(self, sql, params):
            captured_params.append((sql, json.loads(params[0])))

    uow._write_users(_FakeConn(), [mapped_true, mapped_false])
    assert "must_change_password" in captured_params[0][0]
    assert captured_params[0][1][0]["must_change_password"] is True
    assert captured_params[0][1][1]["must_change_password"] is False

    # Verify provision sends email when SMTP is configured and surfaces errors on failure
    db: dict = {"users": [], "organizations": [], "organizationRequests": [], "contactRequests": []}
    sent_mails = []

    async def fake_read_json(req):
        if hasattr(req, "_raw"):
            return json.loads(req._raw.decode("utf-8"))
        return json.loads((await req.body()).decode("utf-8") or "{}")

    async def fake_require_auth(_req):
        return "admin@hirerighttt.com"

    async def fake_send_mail(**kwargs):
        sent_mails.append(kwargs)

    monkeypatch.setenv("ADMIN_EMAIL", "admin@hirerighttt.com")
    monkeypatch.setattr(runtime, "read_json_body", fake_read_json)
    monkeypatch.setattr(runtime, "require_auth_email", fake_require_auth)
    monkeypatch.setattr(runtime, "client_ip", lambda _r: "127.0.0.1")
    monkeypatch.setattr(api_dispatch, "smtp_configured", lambda: True)
    monkeypatch.setattr(api_dispatch, "send_mail", fake_send_mail)

    ctx = _make_ctx(db)

    async def run_email_cases():
        res_ok = await handle_api_dispatch(
            _FakeRequest(
                "POST",
                "/api/admin/organizations/provision",
                {"email": "ceo@newco.com", "name": "CEO", "companyName": "NewCo"},
            ),
            ctx,
        )
        assert res_ok.status_code == 200
        body_ok = json.loads(res_ok.body)
        assert body_ok["emailSent"] is True
        assert body_ok["emailError"] is None
        assert len(sent_mails) == 1
        assert sent_mails[0]["to"] == "ceo@newco.com"
        assert body_ok["tempPassword"] in sent_mails[0]["text"]
        assert "/login?role=employer" in sent_mails[0]["text"]

        async def failing_send_mail(**_kwargs):
            raise RuntimeError("SMTP auth failed")

        monkeypatch.setattr(api_dispatch, "send_mail", failing_send_mail)
        res_err = await handle_api_dispatch(
            _FakeRequest(
                "POST",
                "/api/admin/organizations/provision",
                {"email": "ceo2@newco.com", "name": "CEO2", "companyName": "NewCo2"},
            ),
            ctx,
        )
        assert res_err.status_code == 200
        body_err = json.loads(res_err.body)
        assert body_err["emailSent"] is False
        assert "SMTP auth failed" in body_err["emailError"]

    asyncio.run(run_email_cases())
