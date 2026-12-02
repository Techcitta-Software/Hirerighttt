"""The single S3 key builder (HIRERIGHTTT_S3_DESIGN.md sections 2.2 and 4.1).

New layout (owner-centric, env-prefixed, opaque ids only, immutable object names):

    <env>/candidates/<candidate_id>/resumes/<resume_id>/original.<pdf|docx|doc|txt>
    <env>/candidates/<candidate_id>/interviews/<interview_id>/recording.<webm|mp4>
    <env>/candidates/<candidate_id>/interviews/<interview_id>/transcript.json
    <env>/candidates/<candidate_id>/interviews/<interview_id>/report.pdf        (re-render N>=2: report.v<N>.pdf)
    <env>/candidates/<candidate_id>/interviews/<interview_id>/proctoring.json
    <env>/organizations/<org_id>/jobs/<job_id>/jd/<file_id>.<pdf|docx|doc|txt>
    <env>/tmp/uploads/<upload_id>

No other module should concatenate an object key. Legacy keys (users/, tenants/, candidates/ without an env
prefix) are still READ during the migration (design 4.3); writers switch to this layout when S3_NEW_LAYOUT=true.
"""

from __future__ import annotations

import logging
import os
import re
import threading
from dataclasses import dataclass

logger = logging.getLogger("hireright.storage")

KEY_ENVS = ("prod", "staging", "dev", "test")
ID_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{2,63}$")

RESUME_EXTS = frozenset({"pdf", "docx", "doc", "txt"})
RECORDING_EXTS = frozenset({"webm", "mp4"})
JD_EXTS = frozenset({"pdf", "docx", "doc", "txt"})

KINDS = ("resume", "recording", "transcript", "report", "proctoring", "jd", "tmp")
# Legacy users/<id>/<folder>/ names for each kind.
LEGACY_KIND_FOLDERS = {"resume": "resume", "recording": "video", "transcript": "transcript", "report": "report"}
_LEGACY_FOLDER_TO_KIND = {v: k for k, v in LEGACY_KIND_FOLDERS.items()}
LEGACY_TOP_LEVEL = ("users/", "tenants/", "candidates/")

_ENVIRONMENT_TO_KEY_ENV = {
    "production": "prod",
    "prod": "prod",
    "staging": "staging",
    "development": "dev",
    "dev": "dev",
    "test": "test",
    "testing": "test",
}


class InvalidKeyError(ValueError):
    """A key, id, extension or env that the layout does not allow."""


# ── env ──────────────────────────────────────────────────────────────────────────────────────────────────────────


def _environment() -> str:
    return (os.environ.get("ENVIRONMENT") or os.environ.get("NODE_ENV") or "development").strip().lower()


def derived_key_env() -> str:
    """The key env implied by ENVIRONMENT (production->prod, staging->staging, test->test, anything else->dev)."""
    return _ENVIRONMENT_TO_KEY_ENV.get(_environment(), "dev")


def resolve_key_env() -> str:
    """S3_KEY_ENV when set (validated), else derived from ENVIRONMENT. Read at call time so tests can override it."""
    raw = (os.environ.get("S3_KEY_ENV") or "").strip().lower()
    if raw:
        return validate_env(raw)
    return derived_key_env()


def validate_env(env: str) -> str:
    e = str(env or "").strip()
    if e not in KEY_ENVS:
        raise InvalidKeyError(f"S3 key env must be one of {', '.join(KEY_ENVS)}.")
    return e


def new_layout_enabled() -> bool:
    """Writers use the new layout only when S3_NEW_LAYOUT is true (default OFF; decision D11: switch on after the
    DB read path uses hr UUIDs)."""
    return (os.environ.get("S3_NEW_LAYOUT") or "").strip().lower() in ("1", "true", "yes", "on")


def storage_env_problems(bucket: str | None = None) -> list[str]:
    """Configuration mismatches between the key env and the bucket (design 2.3). Empty list = consistent."""
    problems: list[str] = []
    raw = (os.environ.get("S3_KEY_ENV") or "").strip().lower()
    if raw and raw not in KEY_ENVS:
        return [f"S3_KEY_ENV must be one of {', '.join(KEY_ENVS)}."]
    env = raw or derived_key_env()
    if raw and raw != derived_key_env():
        problems.append(f"S3_KEY_ENV={raw} does not match ENVIRONMENT (expects {derived_key_env()}).")
    b = (bucket if bucket is not None else os.environ.get("S3_BUCKET") or "").strip()
    # S3_ALLOW_SHARED_BUCKET=true: one bucket holds several env prefixes (owner decision: hirerighttt-tesss serves
    # Render production and local dev); the env prefix in every key still separates them.
    shared = (os.environ.get("S3_ALLOW_SHARED_BUCKET") or "").strip().lower() in ("1", "true", "yes", "on")
    if b and not shared:
        if env == "prod" and "prod" not in b:
            problems.append("S3 key env is prod but the bucket name does not contain 'prod'.")
        if env != "prod" and "prod" in b:
            problems.append(f"S3 key env is {env} but the bucket name contains 'prod'.")
    return problems


# ── validation ───────────────────────────────────────────────────────────────────────────────────────────────────


def validate_id(value: str, what: str = "id") -> str:
    """Opaque server ids only: lowercase, digits, '_' and '-'; 3-64 chars. Rejects emails, paths, uppercase."""
    v = str(value or "")
    if not ID_RE.fullmatch(v):
        raise InvalidKeyError(f"Invalid {what} for an S3 key.")
    return v


def normalize_ext(ext: str, allowed: frozenset[str], what: str = "file") -> str:
    e = str(ext or "").strip().lower().lstrip(".")
    if e not in allowed:
        raise InvalidKeyError(f"Extension not allowed for {what}.")
    return e


def _env(env: str | None) -> str:
    return validate_env(env) if env is not None else resolve_key_env()


# ── builders ─────────────────────────────────────────────────────────────────────────────────────────────────────


def candidate_resume_key(candidate_id: str, resume_id: str, ext: str, *, env: str | None = None) -> str:
    c = validate_id(candidate_id, "candidate id")
    r = validate_id(resume_id, "resume id")
    e = normalize_ext(ext, RESUME_EXTS, "resume")
    return f"{_env(env)}/candidates/{c}/resumes/{r}/original.{e}"


def _interview_prefix(candidate_id: str, interview_id: str, env: str | None) -> str:
    c = validate_id(candidate_id, "candidate id")
    i = validate_id(interview_id, "interview id")
    return f"{_env(env)}/candidates/{c}/interviews/{i}/"


def interview_recording_key(candidate_id: str, interview_id: str, ext: str = "webm", *, env: str | None = None) -> str:
    e = normalize_ext(ext, RECORDING_EXTS, "recording")
    return f"{_interview_prefix(candidate_id, interview_id, env)}recording.{e}"


def interview_transcript_key(candidate_id: str, interview_id: str, *, env: str | None = None) -> str:
    return f"{_interview_prefix(candidate_id, interview_id, env)}transcript.json"


def interview_report_key(candidate_id: str, interview_id: str, version: int = 1, *, env: str | None = None) -> str:
    if isinstance(version, bool) or not isinstance(version, int) or version < 1 or version > 9999:
        raise InvalidKeyError("Report version must be an integer from 1.")
    name = "report.pdf" if version == 1 else f"report.v{version}.pdf"
    return f"{_interview_prefix(candidate_id, interview_id, env)}{name}"


def interview_proctoring_key(candidate_id: str, interview_id: str, *, env: str | None = None) -> str:
    return f"{_interview_prefix(candidate_id, interview_id, env)}proctoring.json"


def org_job_jd_key(org_id: str, job_id: str, file_id: str, ext: str, *, env: str | None = None) -> str:
    o = validate_id(org_id, "organization id")
    j = validate_id(job_id, "job id")
    f = validate_id(file_id, "file id")
    e = normalize_ext(ext, JD_EXTS, "job description")
    return f"{_env(env)}/organizations/{o}/jobs/{j}/jd/{f}.{e}"


def tmp_upload_key(upload_id: str, *, env: str | None = None) -> str:
    u = validate_id(upload_id, "upload id")
    return f"{_env(env)}/tmp/uploads/{u}"


# ── parsing ──────────────────────────────────────────────────────────────────────────────────────────────────────


@dataclass(frozen=True)
class KeyInfo:
    env: str
    owner_kind: str  # candidate | organization | tmp
    owner_id: str
    kind: str  # resume | recording | transcript | report | proctoring | jd | tmp
    interview_id: str | None = None
    resource_id: str | None = None  # resume_id / file_id / upload_id
    job_id: str | None = None
    ext: str | None = None
    version: int | None = None


_REPORT_RE = re.compile(r"^report(?:\.v([0-9]{1,4}))?\.pdf$")


def _basic_key_checks(key: str) -> str:
    k = str(key or "")
    if not k or k != k.strip():
        raise InvalidKeyError("Empty or padded S3 key.")
    if "\\" in k or "//" in k or k.startswith("/") or k.endswith("/") or ".." in k or "@" in k:
        raise InvalidKeyError("S3 key contains an invalid path segment.")
    if any(ord(ch) < 0x20 or ord(ch) == 0x7F for ch in k):
        raise InvalidKeyError("S3 key contains control characters.")
    return k


def parse_key(key: str) -> KeyInfo:
    """Parse a NEW-layout key; raise InvalidKeyError for anything else (including legacy keys)."""
    k = _basic_key_checks(key)
    parts = k.split("/")
    env = validate_env(parts[0]) if parts and parts[0] in KEY_ENVS else None
    if env is None:
        raise InvalidKeyError("S3 key has no env prefix.")
    rest = parts[1:]
    if len(rest) == 3 and rest[0] == "tmp" and rest[1] == "uploads":
        uid = validate_id(rest[2], "upload id")
        return KeyInfo(env, "tmp", uid, "tmp", resource_id=uid)
    if len(rest) >= 2 and rest[0] == "candidates":
        cid = validate_id(rest[1], "candidate id")
        if len(rest) == 5 and rest[2] == "resumes" and rest[4].startswith("original."):
            rid = validate_id(rest[3], "resume id")
            ext = normalize_ext(rest[4][len("original."):], RESUME_EXTS, "resume")
            return KeyInfo(env, "candidate", cid, "resume", resource_id=rid, ext=ext)
        if len(rest) == 5 and rest[2] == "interviews":
            iid = validate_id(rest[3], "interview id")
            name = rest[4]
            if name.startswith("recording."):
                ext = normalize_ext(name[len("recording."):], RECORDING_EXTS, "recording")
                return KeyInfo(env, "candidate", cid, "recording", interview_id=iid, ext=ext)
            if name == "transcript.json":
                return KeyInfo(env, "candidate", cid, "transcript", interview_id=iid, ext="json")
            if name == "proctoring.json":
                return KeyInfo(env, "candidate", cid, "proctoring", interview_id=iid, ext="json")
            m = _REPORT_RE.match(name)
            if m:
                ver = int(m.group(1)) if m.group(1) else 1
                if m.group(1) and (ver < 2 or m.group(1).startswith("0")):
                    raise InvalidKeyError("Report versions in keys start at v2.")
                return KeyInfo(env, "candidate", cid, "report", interview_id=iid, ext="pdf", version=ver)
    if len(rest) == 6 and rest[0] == "organizations" and rest[2] == "jobs" and rest[4] == "jd":
        oid = validate_id(rest[1], "organization id")
        jid = validate_id(rest[3], "job id")
        stem, dot, ext = rest[5].rpartition(".")
        if not dot:
            raise InvalidKeyError("JD key has no extension.")
        fid = validate_id(stem, "file id")
        e = normalize_ext(ext, JD_EXTS, "job description")
        return KeyInfo(env, "organization", oid, "jd", resource_id=fid, job_id=jid, ext=e)
    raise InvalidKeyError("S3 key does not match the storage layout.")


def try_parse_key(key: str) -> KeyInfo | None:
    try:
        return parse_key(key)
    except InvalidKeyError:
        return None


def is_legacy_key(key: str) -> bool:
    """users/..., tenants/..., candidates/... (the three pre-v2 layouts, no env prefix)."""
    k = str(key or "")
    return k.startswith(LEGACY_TOP_LEVEL)


def is_new_layout_key(key: str) -> bool:
    return try_parse_key(key) is not None


def assert_writable_key(key: str, *, env: str | None = None) -> str:
    """A new-layout key that parses AND belongs to this process's env (a dev process never writes prod/)."""
    info = parse_key(key)
    want = _env(env)
    if info.env != want:
        raise InvalidKeyError(f"S3 key env {info.env} does not match this process ({want}).")
    return str(key)


def key_belongs_to(
    key: str,
    owner_kind: str,
    owner_id: str,
    kind: str | None = None,
    *,
    env: str | None = None,
    allow_legacy: bool = True,
) -> bool:
    """Ownership check for read / delete. New layout: exact owner (and kind) in this env.

    Legacy (only during migration, candidates only): the users/<owner_id>/[<legacy folder>/] shape."""
    info = try_parse_key(key)
    if info is not None:
        if info.env != _env(env) or info.owner_kind != owner_kind or info.owner_id != str(owner_id or ""):
            return False
        return kind is None or info.kind == kind
    if not allow_legacy or owner_kind != "candidate":
        return False
    k = str(key or "")
    try:
        _basic_key_checks(k)
    except InvalidKeyError:
        return False
    if not owner_id or not k.startswith("users/"):
        return False
    prefix = f"users/{owner_id}/"
    if kind is not None:
        folder = LEGACY_KIND_FOLDERS.get(kind)
        if not folder:
            return False
        prefix += f"{folder}/"
    return k.startswith(prefix) and len(k) > len(prefix)


def legacy_folder_to_kind(folder: str) -> str | None:
    return _LEGACY_FOLDER_TO_KIND.get(folder)


def key_log_prefix(key: str) -> str:
    """Safe to log: '<env>/candidates/<id>/' for new keys, 'users/<id>/' for legacy keys; never a file name."""
    parts = [p for p in str(key or "").split("/") if p]
    if not parts:
        return ""
    n = 3 if parts[0] in KEY_ENVS else 2
    return "/".join(parts[:n]) + "/"


# ── legacy-read counter (design 4.3: remove the legacy branch once it stays 0 for 14 days) ──────────────────────────

_legacy_reads_lock = threading.Lock()
_legacy_reads: dict[str, int] = {}


def note_legacy_read(kind: str) -> None:
    with _legacy_reads_lock:
        _legacy_reads[kind] = _legacy_reads.get(kind, 0) + 1
    logger.info("storage.legacy_read kind=%s", kind)


def legacy_read_counts() -> dict[str, int]:
    with _legacy_reads_lock:
        return dict(_legacy_reads)
