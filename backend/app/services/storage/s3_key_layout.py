"""Legacy key layout (users/<id>/<kind>/...). New code uses app.services.storage.keys (design 4.1).

Writers still produce these legacy keys unless S3_NEW_LAYOUT=true; readers accept both layouts (design 4.3)."""

from __future__ import annotations

import os
import re

from app.services.storage import keys as _keys

PLATFORM_TENANT_ID = (os.environ.get("S3_DEFAULT_TENANT_ID") or "platform").strip() or "platform"
USERS_PREFIX = "users"


def assert_writable_user_object_key(key: str) -> str:
    k = str(key or "").strip()
    if not k:
        raise ValueError("S3 object key is required.")
    if not k.startswith(f"{USERS_PREFIX}/"):
        raise ValueError("S3 object key must live under users/ (production layout).")
    if ".." in k or "//" in k:
        raise ValueError("S3 object key contains invalid path segments.")
    return k


def assert_writable_object_key(key: str) -> str:
    """Upload guard for both layouts: a new-layout key must parse and match this process's env; anything else must
    be a well-formed legacy users/ key (the default writer until S3_NEW_LAYOUT is switched on)."""
    k = str(key or "").strip()
    if _keys.is_new_layout_key(k):
        return _keys.assert_writable_key(k)
    if k and k.split("/", 1)[0] in _keys.KEY_ENVS:
        _keys.parse_key(k)  # raises with the precise reason (bad id / extension / shape)
    return assert_writable_user_object_key(k)


def sanitize_path_segment(segment: str) -> str:
    out = re.sub(r"[^a-zA-Z0-9._-]+", "_", str(segment or "unknown").strip())
    out = re.sub(r"^_+|_+$", "", out)[:128]
    return out or "unknown"


def extension_from_filename(filename: str) -> str:
    base = re.sub(r"[^a-zA-Z0-9._-]", "_", str(filename or "file"))
    m = re.search(r"(\.[a-z0-9]{1,8})$", base, re.I)
    return m.group(1).lower() if m else ""


def resolve_tenant_id(*, user: dict | None = None, session_organization_id: str | None = None) -> str:
    if session_organization_id and str(session_organization_id).strip():
        return sanitize_path_segment(session_organization_id)
    org = (user or {}).get("primaryOrganizationId")
    if org and str(org).strip():
        return sanitize_path_segment(str(org))
    return sanitize_path_segment(PLATFORM_TENANT_ID)


def resolve_candidate_storage_id(*, account: dict | None = None, session: dict | None = None, email: str = "") -> str:
    if account and account.get("id"):
        return sanitize_path_segment(str(account["id"]))
    if session and session.get("userId"):
        return sanitize_path_segment(str(session["userId"]))
    safe = str(email or "").lower().replace("@", "_at_")
    return sanitize_path_segment(safe or "candidate")


def _user_folder(user_id: str) -> str:
    return f"{USERS_PREFIX}/{sanitize_path_segment(user_id or 'unknown')}"


def candidate_storage_prefixes(*, user_id: str | None = None, email: str = "") -> list[str]:
    """Every users/<id>/ folder the server may have used for this candidate (account id, or the e-mail based id used
    before an account id was known)."""
    out: list[str] = []
    if user_id:
        out.append(f"{_user_folder(str(user_id))}/")
    if email:
        out.append(f"{_user_folder(resolve_candidate_storage_id(email=email))}/")
    return out


def key_belongs_to_candidate(key: str, *, user_id: str | None = None, email: str = "", kind: str | None = None) -> bool:
    """True only for a well-formed key inside one of this candidate's own folders (optionally users/<id>/<kind>/).

    Every download / replace / delete of a stored object checks this first (V-02 / V-03): a key that came from the
    client, or from a profile poisoned before the fix, can never reach another user's files.

    New-layout keys (<env>/candidates/<id>/...) are accepted too, for the account id only (no e-mail based id).
    `kind` uses the legacy folder names (resume, video, report, transcript)."""
    k = str(key or "").strip()
    if _keys.is_new_layout_key(k):
        new_kind = None
        if kind:
            new_kind = _keys.legacy_folder_to_kind(kind)
            if new_kind is None:
                return False
        return bool(user_id) and _keys.key_belongs_to(k, "candidate", str(user_id), new_kind, allow_legacy=False)
    if not k or ".." in k or "//" in k or "\\" in k or not k.startswith(f"{USERS_PREFIX}/"):
        return False
    for prefix in candidate_storage_prefixes(user_id=user_id, email=email):
        wanted = f"{prefix}{kind}/" if kind else prefix
        if k.startswith(wanted):
            return True
    return False


def build_candidate_resume_object_key(*, candidate_id: str, filename: str, version_number: int = 1) -> str:
    ext = extension_from_filename(filename) or ".pdf"
    ver = f"_v{version_number}" if version_number and version_number > 1 else ""
    return f"{_user_folder(candidate_id)}/resume/resume{ver}{ext}"


def build_interview_recording_object_key(
    *,
    tenant_id: str = "",
    interview_id: str,
    candidate_id: str = "",
    original_filename: str = "",
    content_type: str = "",
) -> str:
    del tenant_id
    iid = sanitize_path_segment(interview_id)
    ext = extension_from_filename(original_filename)
    if not ext:
        ct = str(content_type or "").lower()
        ext = ".mp4" if "mp4" in ct else ".webm"
    return f"{_user_folder(candidate_id)}/video/{iid}{ext}"


def build_interview_report_object_key(*, tenant_id: str = "", interview_id: str, candidate_id: str = "") -> str:
    del tenant_id
    iid = sanitize_path_segment(interview_id)
    return f"{_user_folder(candidate_id)}/report/{iid}.pdf"


def build_interview_transcript_object_key(*, tenant_id: str = "", interview_id: str, candidate_id: str = "") -> str:
    del tenant_id
    iid = sanitize_path_segment(interview_id)
    return f"{_user_folder(candidate_id)}/transcript/{iid}.json"


# ── S3_NEW_LAYOUT writer switch (design 4.2, decision D11) ──────────────────────────────────────────────────────────


def new_layout_owner_id(*, account: dict | None = None, session: dict | None = None) -> str | None:
    """The account id used as <candidate_id> in new-layout keys. Never an e-mail based id."""
    for raw in ((account or {}).get("id"), (session or {}).get("userId")):
        if raw and _keys.ID_RE.fullmatch(str(raw)):
            return str(raw)
    return None


def build_new_layout_key(builder, *, account: dict | None = None, session: dict | None = None, what: str = "object"):
    """When S3_NEW_LAYOUT is on, return builder(<candidate_id>) as a new-layout key; else None (caller writes the
    legacy key). If no valid account id is known (or an id fails validation), log without PII and return None so
    the upload still succeeds on the legacy layout during the transition."""
    if not _keys.new_layout_enabled():
        return None
    cid = new_layout_owner_id(account=account, session=session)
    if cid is None:
        _keys.logger.warning("S3_NEW_LAYOUT: no valid account id for %s upload; writing the legacy key", what)
        return None
    try:
        return builder(cid)
    except _keys.InvalidKeyError as err:
        _keys.logger.warning("S3_NEW_LAYOUT: %s key rejected (%s); writing the legacy key", what, err)
        return None
