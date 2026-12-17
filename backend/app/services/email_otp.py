"""Email one-time passcode (OTP) generation, storage, and single-use verification.

OTPs are stored as SHA-256 hashes in `app_kv` under namespace `email_otp` (key = `<email>:<purpose>`).
Verification uses `SELECT ... FOR UPDATE` so concurrent requests cannot consume the same code twice,
enforces a 10-minute TTL and a 5-attempt lockout, and compares digests in constant time.
"""

from __future__ import annotations

import hashlib
import hmac
import html
import json
import re
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any

from app.db.store import db_pool

OTP_LENGTH = 6
OTP_TTL_SECONDS = 600
OTP_COOLDOWN_SECONDS = 60
OTP_MAX_ATTEMPTS = 5
_OTP_NS = "email_otp"


def normalize_email(email: str) -> str:
    return str(email or "").strip().lower()


def is_valid_email(email: str) -> bool:
    norm = normalize_email(email)
    return bool(norm) and len(norm) <= 254 and bool(re.match(r"^[^\s@]+@[^\s@]+\.[^\s@]+$", norm))


def generate_otp_code() -> str:
    return f"{secrets.randbelow(10**OTP_LENGTH):0{OTP_LENGTH}d}"


def hash_otp(email: str, purpose: str, code: str) -> str:
    payload = f"{normalize_email(email)}:{purpose}:{code}".encode("utf-8")
    return hashlib.sha256(payload).hexdigest()


def _kv_key(email: str, purpose: str) -> str:
    return f"{normalize_email(email)}:{purpose}"


def store_otp(database_url: str, email: str, purpose: str, code: str) -> None:
    """Store (or replace) a hashed OTP for `(email, purpose)` with a fresh TTL and 0 attempts."""
    norm_email = normalize_email(email)
    expires_at = datetime.now(timezone.utc) + timedelta(seconds=OTP_TTL_SECONDS)
    payload = {
        "codeHash": hash_otp(norm_email, purpose, code),
        "expiresAt": expires_at.isoformat(),
        "attempts": 0,
    }
    with db_pool(database_url).connection() as conn:
        conn.execute(
            """INSERT INTO app_kv (namespace, key, data, updated_at) VALUES (%s, %s, %s::jsonb, NOW())
               ON CONFLICT (namespace, key) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()""",
            (_OTP_NS, _kv_key(norm_email, purpose), json.dumps(payload)),
        )
        conn.commit()


def verify_and_consume_otp(
    database_url: str,
    email: str,
    purpose: str,
    code: str,
) -> tuple[bool, str | None]:
    """Verify an OTP with row-level locking, attempt tracking, and single-use deletion.

    Returns `(True, None)` on success, or `(False, error_message)` on failure.
    """
    norm_email = normalize_email(email)
    clean_code = str(code or "").strip()
    if not database_url or not norm_email or not clean_code:
        return False, "Invalid or expired verification code."

    kv_key = _kv_key(norm_email, purpose)
    with db_pool(database_url).connection() as conn:
        with conn.transaction():
            row = conn.execute(
                "SELECT data FROM app_kv WHERE namespace = %s AND key = %s FOR UPDATE",
                (_OTP_NS, kv_key),
            ).fetchone()
            if not row:
                return False, "Invalid or expired verification code."

            data: Any = row[0] if not isinstance(row, dict) else row.get("data")
            if isinstance(data, str):
                try:
                    data = json.loads(data)
                except ValueError:
                    data = {}
            if not isinstance(data, dict):
                data = {}

            try:
                expires_at = datetime.fromisoformat(str(data.get("expiresAt") or ""))
                if expires_at.tzinfo is None:
                    expires_at = expires_at.replace(tzinfo=timezone.utc)
                expired = expires_at < datetime.now(timezone.utc)
            except ValueError:
                expired = True

            if expired:
                conn.execute("DELETE FROM app_kv WHERE namespace = %s AND key = %s", (_OTP_NS, kv_key))
                return False, "Verification code has expired. Request a new one."

            try:
                attempts = int(data.get("attempts") or 0)
            except (TypeError, ValueError):
                attempts = 0

            if attempts >= OTP_MAX_ATTEMPTS:
                conn.execute("DELETE FROM app_kv WHERE namespace = %s AND key = %s", (_OTP_NS, kv_key))
                return False, "Too many incorrect attempts. Request a new verification code."

            expected_hash = str(data.get("codeHash") or "")
            actual_hash = hash_otp(norm_email, purpose, clean_code)
            if not expected_hash or not hmac.compare_digest(expected_hash, actual_hash):
                attempts += 1
                if attempts >= OTP_MAX_ATTEMPTS:
                    conn.execute("DELETE FROM app_kv WHERE namespace = %s AND key = %s", (_OTP_NS, kv_key))
                    return False, "Too many incorrect attempts. Request a new verification code."
                updated = {**data, "attempts": attempts}
                conn.execute(
                    "UPDATE app_kv SET data = %s::jsonb, updated_at = NOW() WHERE namespace = %s AND key = %s",
                    (json.dumps(updated), _OTP_NS, kv_key),
                )
                return False, "Invalid verification code."

            conn.execute("DELETE FROM app_kv WHERE namespace = %s AND key = %s", (_OTP_NS, kv_key))
            return True, None


def otp_email_content(name: str, code: str, purpose: str) -> tuple[str, str, str]:
    """Return `(subject, html, text)` for the OTP verification email."""
    who = (name or "").strip() or "there"
    ttl_minutes = OTP_TTL_SECONDS // 60
    action = "sign in to" if purpose == "login" else "verify your email for"
    subject = f"{code} is your HireRighttt verification code"
    safe_who = html.escape(who)
    safe_code = html.escape(code)
    body_html = f"""<div style="font-family:Nunito,Segoe UI,Arial,sans-serif;color:#141638;max-width:520px;margin:0 auto;padding:24px">
  <h1 style="font-size:20px;margin:0 0 12px">Your verification code</h1>
  <p style="color:#363b5c;line-height:1.6;margin:0 0 18px">Hi {safe_who}, use this 6-digit code to {action} HireRighttt. It expires in {ttl_minutes} minutes.</p>
  <div style="background:#faf9ff;border:1px solid #ece9ff;border-radius:12px;padding:16px 20px;text-align:center;margin:0 0 20px">
    <span style="font-size:28px;font-weight:700;letter-spacing:6px;color:#251e6d">{safe_code}</span>
  </div>
  <p style="color:#5f6686;font-size:13px;line-height:1.6;margin:0">If you did not request this code, you can ignore this email.</p>
</div>"""
    text = (
        f"Hi {who},\n\n"
        f"Your HireRighttt verification code is: {code}\n\n"
        f"Use it to {action} HireRighttt. It expires in {ttl_minutes} minutes.\n"
        "If you did not request this code, you can ignore this email.\n"
    )
    return subject, body_html, text
