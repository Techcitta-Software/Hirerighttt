"""Email ownership checks.

Signup never confirmed the address, so anyone could register someone else's email first and then open the
interview invite a recruiter sent to that person: see their resume text and the job description, and take the
interview in their name. A verified email is now required before an invite can be used.

Stored in app_kv (no migration): namespace `email_verified` (key = email) and `email_verify_token` (key = sha256 of
the token). Tokens are single use and expire after TOKEN_TTL_HOURS. Verification is enforced only when email can
actually be sent (otherwise nobody could ever verify); EMAIL_VERIFICATION=off disables it.
"""

from __future__ import annotations

import hashlib
import json
import os
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any

from app.db.store import db_pool

TOKEN_TTL_HOURS = 24
_VERIFIED_NS = "email_verified"
_TOKEN_NS = "email_verify_token"


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _norm(email: str) -> str:
    return str(email or "").strip().lower()


def verification_enforced() -> bool:
    if (os.environ.get("EMAIL_VERIFICATION") or "").strip().lower() in ("off", "false", "0", "no"):
        return False
    from app.services.mail_service import smtp_configured

    return bool(smtp_configured() or (os.environ.get("RESEND_API_KEY") or "").strip())


def is_email_verified(database_url: str, email: str) -> bool:
    if not database_url:
        return False
    with db_pool(database_url).connection() as conn:
        row = conn.execute(
            "SELECT 1 FROM app_kv WHERE namespace = %s AND key = %s", (_VERIFIED_NS, _norm(email))
        ).fetchone()
    return bool(row)


def issue_token(database_url: str, email: str) -> str:
    """A new single-use token for this email (earlier unused ones stay valid until they expire)."""
    token = secrets.token_urlsafe(32)
    expires = datetime.now(timezone.utc) + timedelta(hours=TOKEN_TTL_HOURS)
    payload = {"email": _norm(email), "expiresAt": expires.isoformat()}
    with db_pool(database_url).connection() as conn:
        conn.execute(
            """INSERT INTO app_kv (namespace, key, data, updated_at) VALUES (%s, %s, %s::jsonb, NOW())
               ON CONFLICT (namespace, key) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()""",
            (_TOKEN_NS, _hash(token), json.dumps(payload)),
        )
        conn.commit()
    return token


def consume_token(database_url: str, token: str) -> str | None:
    """The email the token was issued for, after marking it verified; None for an unknown / used / expired token."""
    token = str(token or "").strip()
    if not token or len(token) > 200:
        return None
    with db_pool(database_url).connection() as conn:
        row = conn.execute(
            "DELETE FROM app_kv WHERE namespace = %s AND key = %s RETURNING data", (_TOKEN_NS, _hash(token))
        ).fetchone()
        if not row:
            conn.commit()
            return None
        data: Any = row[0] if not isinstance(row, dict) else row.get("data")
        if isinstance(data, str):
            data = json.loads(data)
        email = _norm((data or {}).get("email"))
        try:
            expired = datetime.fromisoformat(str((data or {}).get("expiresAt"))) < datetime.now(timezone.utc)
        except ValueError:
            expired = True
        if not email or expired:
            conn.commit()
            return None
        conn.execute(
            """INSERT INTO app_kv (namespace, key, data, updated_at) VALUES (%s, %s, %s::jsonb, NOW())
               ON CONFLICT (namespace, key) DO NOTHING""",
            (_VERIFIED_NS, email, json.dumps({"verifiedAt": datetime.now(timezone.utc).isoformat()})),
        )
        conn.commit()
    return email


def verification_email(name: str, link: str) -> tuple[str, str, str]:
    who = (name or "").strip() or "there"
    subject = "Confirm your email for HireRighttt"
    text = (
        f"Hi {who},\n\nConfirm this is your email address so you can use interview invitations sent to it:\n{link}\n\n"
        f"The link works for {TOKEN_TTL_HOURS} hours. If you did not create a HireRighttt account, ignore this email."
    )
    html = (
        f"<p>Hi {who},</p><p>Confirm this is your email address so you can use interview invitations sent to it.</p>"
        f'<p><a href="{link}">Confirm my email</a></p>'
        f"<p>The link works for {TOKEN_TTL_HOURS} hours. If you did not create a HireRighttt account, ignore this email.</p>"
    )
    return subject, html, text
