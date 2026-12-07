"""Fixes from the development-gap audit that can be checked without a database."""

from __future__ import annotations

import hashlib
import hmac

from app.services import retake_payments as rp
from app.services.storage.resume_storage import resume_bytes_match_extension


def test_resume_content_must_match_extension():
    assert resume_bytes_match_extension("cv.pdf", b"%PDF-1.7\n...")
    assert resume_bytes_match_extension("cv.pdf", b"\n  %PDF-1.4")
    assert not resume_bytes_match_extension("cv.pdf", b"MZ\x90\x00 exe")
    assert not resume_bytes_match_extension("cv.pdf", b"<html><script>")
    assert resume_bytes_match_extension("cv.docx", b"PK\x03\x04rest")
    assert not resume_bytes_match_extension("cv.docx", b"%PDF")
    assert resume_bytes_match_extension("cv.doc", bytes.fromhex("D0CF11E0A1B11AE1") + b"x")
    assert resume_bytes_match_extension("cv.txt", b"Plain resume text")
    assert not resume_bytes_match_extension("cv.txt", b"bin\x00ary")


def test_razorpay_webhook_signature():
    body = b'{"event":"payment.captured"}'
    sig = hmac.new(b"whsec", body, hashlib.sha256).hexdigest()
    assert rp.valid_webhook_signature(body, sig, secret="whsec")
    assert not rp.valid_webhook_signature(body, sig, secret="other")
    assert not rp.valid_webhook_signature(body, "nope", secret="whsec")
    assert not rp.valid_webhook_signature(body, sig, secret="")


def test_email_verification_only_enforced_when_mail_can_be_sent(monkeypatch):
    from app.services import email_verification as ev

    monkeypatch.setattr("app.services.mail_service.smtp_configured", lambda: False)
    monkeypatch.delenv("RESEND_API_KEY", raising=False)
    assert not ev.verification_enforced()
    monkeypatch.setattr("app.services.mail_service.smtp_configured", lambda: True)
    assert ev.verification_enforced()
    monkeypatch.setenv("EMAIL_VERIFICATION", "off")
    assert not ev.verification_enforced()


def test_verification_email_has_the_link():
    from app.services.email_verification import verification_email

    subject, html, text = verification_email("Asha", "https://example.test/verify-email?token=abc")
    assert "Confirm" in subject and "token=abc" in html and "token=abc" in text


def test_session_writer_sends_only_changed_fields():
    """A save that changed only reviewEvents must not rewrite history (and vice versa)."""
    from app.db.uow import _upsert_sessions

    calls: list[tuple[str, tuple]] = []

    class Cur:
        rowcount = 1

    class Conn:
        def execute(self, sql, params=()):
            calls.append((sql, params))
            return Cur()

    previous = {"email": "a@x.com", "history": [{"answer": "one"}], "reviewEvents": []}
    current = {"email": "a@x.com", "history": [{"answer": "one"}], "reviewEvents": [{"id": "e1"}]}
    _upsert_sessions(Conn(), [("s1", current, previous)])
    assert len(calls) == 1
    sql, params = calls[0]
    assert "data || " in sql
    import json

    assert json.loads(params[0]) == {"reviewEvents": [{"id": "e1"}]}
    assert params[1] == []
