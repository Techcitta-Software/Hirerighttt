"""Single platform Admin account configured via .env (`ADMIN_EMAIL` and `ADMIN_PASSWORD`)."""

from __future__ import annotations

import os
from datetime import datetime, timezone
from typing import Any

from app.auth_passwords import hash_password, verify_password
from app.db.finders import find_user, find_user_by_phone

DEFAULT_ADMIN_EMAIL = "admin@hirerighttt.com"
DEFAULT_ADMIN_PASSWORD = "HireRightAdmin#2026"


def configured_admin_email() -> str:
    return (os.environ.get("ADMIN_EMAIL") or DEFAULT_ADMIN_EMAIL).strip().lower()


def configured_admin_password() -> str:
    return (os.environ.get("ADMIN_PASSWORD") or DEFAULT_ADMIN_PASSWORD).strip()


def is_admin_email(email: str | None) -> bool:
    clean = str(email or "").strip().lower()
    return bool(clean) and clean == configured_admin_email()


def ensure_single_admin_user(db: dict[str, Any]) -> tuple[dict[str, Any], bool]:
    """Ensure the single .env-configured admin account exists in `db['users']` and matches `.env` credentials."""
    admin_email = configured_admin_email()
    admin_password = configured_admin_password()
    if not admin_email or not admin_password:
        return db, False

    users = db.setdefault("users", [])
    changed = False
    now = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    account = find_user(db, email=admin_email)
    if not account:
        import secrets

        admin_id = "platform-admin-1"
        if find_user(db, user_id=admin_id):
            admin_id = f"platform-admin-{secrets.token_hex(4)}"
        admin_phone: str | None = "+919000000000"
        if find_user_by_phone(db, admin_phone):
            admin_phone = None
        account = {
            "id": admin_id,
            "name": "Platform Admin",
            "email": admin_email,
            "phone": admin_phone,
            "passwordHash": hash_password(admin_password),
            "role": "employer",
            "companyName": "HireRighttt Admin",
            "status": "active",
            "isAdmin": True,
            "mustChangePassword": False,
            "createdAt": now,
        }
        users.append(account)
        changed = True
    else:
        if not verify_password(admin_password, account.get("passwordHash") or ""):
            account["passwordHash"] = hash_password(admin_password)
            changed = True
        for key, val in (
            ("status", "active"),
            ("role", "employer"),
            ("isAdmin", True),
            ("mustChangePassword", False),
        ):
            if account.get(key) != val:
                account[key] = val
                changed = True
    return db, changed
