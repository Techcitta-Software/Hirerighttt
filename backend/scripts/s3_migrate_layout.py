#!/usr/bin/env python
"""Move legacy S3 objects to the v2 key layout (HIRERIGHTTT_S3_DESIGN.md sections 3.1 and 3.2).

DRY RUN BY DEFAULT. A dry run only calls ListObjectsV2 (source bucket, and the destination env prefix to detect
objects that were already copied). It writes a JSON plan (one row per source object: old key -> new key, size,
content type, class, action) and prints a summary of COUNTS only (no keys, no metadata) unless --verbose.

    # plan (read-only)
    python scripts/s3_migrate_layout.py --source-bucket hirerighttt-tests --source-region us-east-1 \\
        --dest-bucket hirerighttt-tesss --dest-region ap-south-2 --env dev --plan ../../s3-plan.json

    # copy + verify the rows whose action is copy / keep-fixture (server-side CopyObject, also cross-region)
    python scripts/s3_migrate_layout.py ... --apply
    # ...and delete each source object only after its copy verified
    python scripts/s3_migrate_layout.py ... --apply --delete-source
    # delete owner-approved purge candidates (test data, duplicates, biometric) listed in approvals.json
    python scripts/s3_migrate_layout.py ... --apply --purge-approved approvals.json

Idempotent: the plan file keeps each row's state (planned -> copied -> verified -> source-deleted, or purged) and is
rewritten atomically after every row; a re-run skips finished rows, and a copy is skipped when the destination
already holds an object with the same size and ETag. Store the plan OUTSIDE the repo (it lists ids, not PII).

Verification: destination size == source size, and ETag equal (single-part objects: ETag is the MD5). For a
multipart source (ETag with '-'), the source sha256 is computed by a streamed GET and compared with the
destination ChecksumSHA256 (the copy is made with ChecksumAlgorithm=SHA256).

DB repointing (design 3.1 "db-update") is intentionally not here: it needs the hr.files table and runs after the
DB read switch (decision D11).
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
import re
import sys
import tempfile
import uuid
from collections import Counter, defaultdict
from dataclasses import asdict, dataclass, field
from datetime import UTC, datetime
from typing import Any

KEY_ENVS = ("prod", "staging", "dev", "test")
ID_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{2,63}$")
RESUME_EXTS = {"pdf", "docx", "doc", "txt"}
RECORDING_EXTS = {"webm", "mp4"}
CONTENT_TYPES = {
    "pdf": "application/pdf",
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "doc": "application/msword",
    "txt": "text/plain; charset=utf-8",
    "webm": "video/webm",
    "mp4": "video/mp4",
    "json": "application/json",
    "jpg": "image/jpeg",
    "jpeg": "image/jpeg",
}
RETENTION = {"recording": "media-30d", "resume": "doc-keep", "transcript": "doc-keep", "report": "doc-keep"}
QA_USER_FOLDERS = {"smoke-verification", "demo-user-candidate"}
FIXTURE_USER_FOLDERS = {"smoke-verification"}  # decision D4: kept under test/fixtures/
# Deterministic resume ids (uuid5 of bucket + old key): a re-run maps every object to the same new key.
RESUME_ID_NAMESPACE = uuid.UUID("6f1d3c2e-9a51-4b7e-8f0a-2c4d5e6f7a8b")
MUTATING_STATES_DONE = ("verified", "source-deleted", "purged")

# Class precedence (first match wins) and the default action per class.
CLASS_ACTIONS = {
    "already-migrated": "skip",
    "biometric": "purge-candidate",
    "referenced": "copy",
    "unmapped": "skip",
    "conflict": "skip",
    "duplicate": "purge-candidate",
    "qa": "purge-candidate",
    "orphan": "purge-candidate",
    "unknown": "copy",  # no DB refs given: possibly real candidate data (decision D1) -> never purged by default
}
PURGEABLE_CLASSES = {"biometric", "duplicate", "qa", "orphan"}


# ── mapping ──────────────────────────────────────────────────────────────────────────────────────────────────────


@dataclass
class Mapping:
    kind: str | None = None
    owner_id: str | None = None
    interview_id: str | None = None
    resource_id: str | None = None
    ext: str | None = None
    layout: str = "unknown"
    group: str = "other"
    flags: list[str] = field(default_factory=list)
    reason: str | None = None  # why there is no new key


def _ext(name: str) -> str:
    _, dot, ext = name.rpartition(".")
    return ext.lower() if dot else ""


def _valid(v: str | None) -> bool:
    return bool(v) and bool(ID_RE.fullmatch(v))


def _is_new_layout(key: str) -> bool:
    parts = key.split("/")
    return len(parts) >= 3 and parts[0] in KEY_ENVS and parts[1] in ("candidates", "organizations", "tmp", "fixtures")


_UUID_IN_NAME = re.compile(r"([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})")


def map_legacy_key(key: str, interview_owner: dict[str, str] | None = None) -> Mapping:
    """Classify one legacy key into (kind, owner, interview, ext). Never raises; unknown shapes get a reason."""
    owners = interview_owner or {}
    parts = key.split("/")
    if _is_new_layout(key):
        return Mapping(layout="new", group=f"{parts[0]}/{parts[1]}/", flags=["already-migrated"])
    if ".." in key or "//" in key or "\\" in key:
        return Mapping(reason="invalid-key")

    # users/<uid>/<folder>/<name>   and   candidates/<cid>/<folder>/<name>
    if parts[0] in ("users", "candidates") and len(parts) == 4:
        layout = parts[0]
        uid, folder, name = parts[1], parts[2], parts[3]
        ext = _ext(name)
        m = Mapping(layout=layout, group=f"{layout}/*/{folder}/", owner_id=uid)
        if "_at_" in uid or "@" in uid:
            m.flags.append("email-in-key")
            m.reason = "email-based-owner-id"
            return m
        if not _valid(uid):
            m.reason = "invalid-owner-id"
            return m
        if folder == "resume" and ext in RESUME_EXTS:
            m.kind, m.ext = "resume", ext
            return m
        stem = name.rsplit(".", 1)[0]
        if folder in ("video", "transcript", "report"):
            m.interview_id = stem
            if not _valid(stem):
                m.reason = "invalid-interview-id"
                return m
            if folder == "video" and ext in RECORDING_EXTS:
                m.kind, m.ext = "recording", ext
            elif folder == "transcript" and ext == "json":
                m.kind, m.ext = "transcript", "json"
            elif folder == "report" and ext == "pdf":
                m.kind, m.ext = "report", "pdf"
            else:
                m.reason = "unexpected-extension"
            return m
        m.reason = "unknown-folder"
        return m

    if parts[0] == "tenants" and len(parts) >= 4:
        sub = parts[2]
        m = Mapping(layout="tenants", group=f"tenants/*/{sub}/")
        name = parts[-1]
        ext = _ext(name)
        # tenants/<t>/videos/<iid>/flags/*.jpg : proctoring face snapshots (biometric-adjacent, never migrated)
        if sub == "videos" and len(parts) == 6 and parts[4] == "flags":
            m.group = "tenants/*/videos/*/flags/"
            m.flags.append("biometric")
            m.reason = "biometric"
            return m
        # tenants/<t>/resumes/<cid>/resume_vN_<uuid>.<ext>
        if sub == "resumes" and len(parts) == 5:
            m.owner_id = parts[3]
            u = _UUID_IN_NAME.search(name)
            m.kind, m.ext = "resume", ext
            m.resource_id = u.group(1).lower() if u else None
        # tenants/<t>/candidates/<cid>/resumes/<name>
        elif sub == "candidates" and len(parts) == 6 and parts[4] == "resumes":
            m.owner_id = parts[3]
            m.group = "tenants/*/candidates/*/resumes/"
            u = _UUID_IN_NAME.search(name)
            m.kind, m.ext = "resume", ext
            m.resource_id = u.group(1).lower() if u else None
        # tenants/<t>/interviews/<iid>/{recordings,reports,transcripts}/<name>
        elif sub == "interviews" and len(parts) == 6:
            m.interview_id = parts[3]
            m.group = f"tenants/*/interviews/*/{parts[4]}/"
            m.kind = {"recordings": "recording", "reports": "report", "transcripts": "transcript"}.get(parts[4])
            m.ext = ext
        # tenants/<t>/videos/<iid>/recording_*.webm
        elif sub == "videos" and len(parts) == 5:
            m.interview_id = parts[3]
            m.kind, m.ext = "recording", ext
        # tenants/<t>/{reports,transcripts}/<iid>/<name>
        elif sub in ("reports", "transcripts") and len(parts) == 5:
            m.interview_id = parts[3]
            m.kind = "report" if sub == "reports" else "transcript"
            m.ext = ext
        else:
            m.reason = "unknown-shape"
            return m
        if m.kind is None:
            m.reason = "unknown-shape"
            return m
        if m.kind == "resume" and ext not in RESUME_EXTS:
            m.reason = "unexpected-extension"
            return m
        if m.kind == "recording" and ext not in RECORDING_EXTS:
            m.reason = "unexpected-extension"
            return m
        if m.kind == "report" and ext != "pdf" or m.kind == "transcript" and ext != "json":
            m.reason = "unexpected-extension"
            return m
        if m.interview_id and not m.owner_id:
            m.owner_id = owners.get(m.interview_id)
            if not m.owner_id:
                m.reason = "interview-owner-unknown"  # needs interview_sessions -> users.id (none matched in 2026-11)
                return m
        if m.owner_id and ("_at_" in m.owner_id or "@" in m.owner_id):
            m.flags.append("email-in-key")
            m.reason = "email-based-owner-id"
            return m
        if not _valid(m.owner_id) or (m.interview_id and not _valid(m.interview_id)):
            m.reason = "invalid-id"
            return m
        return m

    return Mapping(group=(parts[0] + "/") if len(parts) > 1 else "(root)", reason="unknown-shape")


def new_key_for(m: Mapping, env: str, bucket: str, old_key: str) -> tuple[str | None, str | None]:
    """(new_key, file_id). file_id is the resume_id for resumes (deterministic), else None."""
    if m.reason or not m.kind:
        return None, None
    base = f"{env}/candidates/{m.owner_id}/"
    if m.kind == "resume":
        rid = m.resource_id or str(uuid.uuid5(RESUME_ID_NAMESPACE, f"{bucket}/{old_key}"))
        return f"{base}resumes/{rid}/original.{m.ext}", rid
    iv = f"{base}interviews/{m.interview_id}/"
    if m.kind == "recording":
        return f"{iv}recording.{m.ext}", None
    if m.kind == "transcript":
        return f"{iv}transcript.json", None
    if m.kind == "report":
        return f"{iv}report.pdf", None
    return None, None


def fixture_key_for(old_key: str) -> str:
    """users/smoke-verification/<kind>/<name> -> test/fixtures/smoke-verification/<kind>/<name> (decision D4)."""
    return "test/fixtures/" + old_key.split("/", 1)[1]


# ── plan ─────────────────────────────────────────────────────────────────────────────────────────────────────────


@dataclass
class Row:
    old_key: str
    new_key: str | None
    size: int
    etag: str
    last_modified: str
    content_type: str | None
    group: str
    kind: str | None
    cls: str
    action: str
    flags: list[str]
    retention: str | None = None
    file_id: str | None = None
    reason: str | None = None
    state: str = "planned"
    error: str | None = None


def build_plan(
    objects: list[dict[str, Any]],
    *,
    env: str,
    source_bucket: str,
    refs: dict[str, Any] | None = None,
    include_orphans: bool = False,
    dest_existing: dict[str, dict[str, Any]] | None = None,
) -> list[Row]:
    refs = refs or {}
    referenced = set(refs.get("referenced_keys") or [])
    user_ids = set(refs.get("user_ids") or [])
    have_refs = bool(refs)
    owners = refs.get("interview_owner") or {}

    maps = {o["Key"]: map_legacy_key(o["Key"], owners) for o in objects}

    # QA heuristic: users/<uid>/ folders that hold ONLY transcripts (automated e2e accounts).
    kinds_by_folder: dict[str, set[str]] = defaultdict(set)
    for o in objects:
        p = o["Key"].split("/")
        if p[0] == "users" and len(p) == 4:
            kinds_by_folder[p[1]].add(p[2])
    transcript_only = {u for u, ks in kinds_by_folder.items() if ks == {"transcript"}}

    # Duplicates by ETag (single-part only, ETag == MD5). Keeper: users/ over candidates/ over tenants/, newest first.
    rank = {"users": 0, "candidates": 1, "tenants": 2}
    by_etag: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for o in objects:
        et = str(o.get("ETag") or "").strip('"')
        if et and "-" not in et:
            by_etag[et].append(o)
    duplicates: set[str] = set()
    for group in by_etag.values():
        if len(group) < 2:
            continue
        group.sort(key=lambda o: (rank.get(o["Key"].split("/")[0], 9), -_ts(o.get("LastModified"))))
        duplicates.update(o["Key"] for o in group[1:])

    rows: list[Row] = []
    for o in sorted(objects, key=lambda x: x["Key"]):
        key = o["Key"]
        m = maps[key]
        p = key.split("/")
        flags = list(m.flags)
        if m.layout in ("tenants", "candidates"):
            flags.append("dead-layout")
        qa_folder = None
        if p[0] == "users" and len(p) >= 2 and p[1] in QA_USER_FOLDERS:
            qa_folder = p[1]
        if p[0] == "tenants" and len(p) >= 4 and p[3] in QA_USER_FOLDERS:
            qa_folder = p[3]
        if qa_folder:
            flags.append(f"qa:{qa_folder}")
        if p[0] == "users" and len(p) == 4 and p[1] in transcript_only:
            flags.append("qa:transcript-only")
        if key in duplicates:
            flags.append("duplicate")
        is_ref = key in referenced
        if is_ref:
            flags.append("referenced")
        if m.layout == "candidates" and have_refs and m.owner_id not in user_ids:
            flags.append("owner-not-in-db")

        if "already-migrated" in flags:
            cls = "already-migrated"
        elif "biometric" in flags:
            cls = "biometric"
        elif is_ref:
            cls = "referenced"
        elif m.reason:
            cls = "unmapped"
        elif "duplicate" in flags:
            cls = "duplicate"
        elif any(f.startswith("qa:") for f in flags):
            cls = "qa"
        elif "dead-layout" in flags or have_refs:
            cls = "orphan"  # unreachable by code (legacy layouts) or not referenced by the DB
        else:
            cls = "unknown"
        action = CLASS_ACTIONS[cls]

        new_key, file_id = new_key_for(m, env, source_bucket, key)
        if cls == "qa" and qa_folder in FIXTURE_USER_FOLDERS and p[0] == "users":
            action, new_key, file_id = "keep-fixture", fixture_key_for(key), None
        if cls == "orphan" and include_orphans and new_key:
            action = "copy"
        if cls == "referenced" and not new_key:
            action = "needs-mapping"
        if action == "copy" and not new_key:
            action = "skip"
        ext = m.ext or _ext(key)
        rows.append(
            Row(
                old_key=key,
                new_key=new_key,
                size=int(o.get("Size") or 0),
                etag=str(o.get("ETag") or "").strip('"'),
                last_modified=_iso(o.get("LastModified")),
                content_type=CONTENT_TYPES.get(ext),
                group=m.group,
                kind=m.kind,
                cls=cls,
                action=action,
                flags=sorted(set(flags)),
                retention="test" if action == "keep-fixture" else RETENTION.get(m.kind or ""),
                file_id=file_id,
                reason=m.reason,
            )
        )

    # Two sources must never land on the same destination key.
    seen: dict[str, str] = {}
    for r in rows:
        if r.action in ("copy", "keep-fixture") and r.new_key:
            if r.new_key in seen:
                r.cls, r.action, r.reason = "conflict", "skip", "destination-key-collision"
            else:
                seen[r.new_key] = r.old_key
    # Already present at the destination with the same size and ETag: nothing to copy.
    for r in rows:
        d = (dest_existing or {}).get(r.new_key or "")
        if d and r.action in ("copy", "keep-fixture") and int(d.get("Size") or -1) == r.size and \
                str(d.get("ETag") or "").strip('"') == r.etag:
            r.state = "verified"
    return rows


def _ts(v: Any) -> float:
    if isinstance(v, datetime):
        return v.timestamp()
    try:
        return datetime.fromisoformat(str(v).replace("Z", "+00:00")).timestamp()
    except ValueError:
        return 0.0


def _iso(v: Any) -> str:
    if isinstance(v, datetime):
        return v.astimezone(UTC).isoformat().replace("+00:00", "Z")
    return str(v or "")


def merge_previous_state(rows: list[Row], previous: dict[str, Any] | None) -> None:
    """Keep the progress of an earlier run (idempotent re-runs). A row whose new key changed starts over."""
    if not previous:
        return
    prev = {r["old_key"]: r for r in previous.get("rows") or []}
    for r in rows:
        p = prev.get(r.old_key)
        if p and p.get("new_key") == r.new_key and p.get("state") and p["state"] != "planned":
            if r.state == "planned" or p["state"] in MUTATING_STATES_DONE:
                r.state = p["state"]
                r.error = p.get("error")


def summarize(rows: list[Row]) -> dict[str, Any]:
    per_group: dict[str, dict[str, Any]] = {}
    for r in rows:
        g = per_group.setdefault(r.group, {"objects": 0, "bytes": 0, "moves": 0})
        g["objects"] += 1
        g["bytes"] += r.size
        if r.action in ("copy", "keep-fixture") and r.state not in MUTATING_STATES_DONE:
            g["moves"] += 1
    dup_groups = Counter(r.etag for r in rows if r.etag and "-" not in r.etag)
    return {
        "objects": len(rows),
        "bytes": sum(r.size for r in rows),
        "by_prefix": dict(sorted(per_group.items())),
        "by_class": dict(Counter(r.cls for r in rows)),
        "by_action": dict(Counter(r.action for r in rows)),
        "by_state": dict(Counter(r.state for r in rows)),
        "moves_pending": sum(1 for r in rows if r.action in ("copy", "keep-fixture") and r.state not in MUTATING_STATES_DONE),
        "moves_bytes": sum(r.size for r in rows if r.action in ("copy", "keep-fixture")),
        "orphans": sum(1 for r in rows if r.cls == "orphan"),
        "qa_test_objects": sum(1 for r in rows if any(f.startswith("qa:") for f in r.flags)),
        "duplicate_redundant_copies": sum(1 for r in rows if "duplicate" in r.flags),
        "duplicate_groups": sum(1 for c in dup_groups.values() if c > 1),
        "biometric": sum(1 for r in rows if r.cls == "biometric"),
        "email_in_key": sum(1 for r in rows if "email-in-key" in r.flags),
        "unmapped_reasons": dict(Counter(r.reason for r in rows if r.cls == "unmapped")),
        "purge_candidates": sum(1 for r in rows if r.action == "purge-candidate"),
    }


# ── S3 i/o ───────────────────────────────────────────────────────────────────────────────────────────────────────


def list_all(client, bucket: str, prefix: str = "") -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    kwargs: dict[str, Any] = {"Bucket": bucket, "Prefix": prefix}
    while True:
        resp = client.list_objects_v2(**kwargs)
        out.extend(resp.get("Contents") or [])
        if not resp.get("IsTruncated"):
            return out
        kwargs["ContinuationToken"] = resp["NextContinuationToken"]


def _err_code(err: BaseException) -> str:
    resp = getattr(err, "response", None) or {}
    return str((resp.get("Error") or {}).get("Code") or type(err).__name__)


def _is_access_denied(err: BaseException) -> bool:
    return _err_code(err) in ("AccessDenied", "AccessDeniedException") or "AccessDenied" in str(err)


def _head(client, bucket: str, key: str, checksum: bool = False) -> dict[str, Any] | None:
    try:
        kw: dict[str, Any] = {"Bucket": bucket, "Key": key}
        if checksum:
            kw["ChecksumMode"] = "ENABLED"
        return client.head_object(**kw)
    except Exception as err:
        if _err_code(err) in ("404", "NoSuchKey", "NotFound"):
            return None
        raise


def _source_sha256_b64(client, bucket: str, key: str) -> str:
    body = client.get_object(Bucket=bucket, Key=key)["Body"]
    h = hashlib.sha256()
    for chunk in iter(lambda: body.read(1 << 20), b""):
        h.update(chunk)
    return base64.b64encode(h.digest()).decode()


def copy_row(src, dst, row: Row, source_bucket: str, dest_bucket: str) -> None:
    meta = {"schema": "v2", "kind": row.kind or "fixture"}
    if row.file_id:
        meta["file-id"] = row.file_id
    params: dict[str, Any] = {
        "CopySource": {"Bucket": source_bucket, "Key": row.old_key},
        "Bucket": dest_bucket,
        "Key": row.new_key,
        "MetadataDirective": "REPLACE",  # drops legacy metadata (incl. the e-mail based `owner` value)
        "Metadata": meta,
        "ServerSideEncryption": "AES256",
        "ChecksumAlgorithm": "SHA256",
    }
    if row.content_type:
        params["ContentType"] = row.content_type
    if row.retention:
        params["TaggingDirective"] = "REPLACE"
        params["Tagging"] = f"retention={row.retention}"
    try:
        dst.copy_object(**params)
    except Exception as err:
        if "Tagging" not in params or not _is_access_denied(err):
            raise
        params.pop("Tagging")
        params.pop("TaggingDirective")
        dst.copy_object(**params)  # tagging is optional: s3:PutObjectTagging may be missing


def verify_row(src, dst, row: Row, source_bucket: str, dest_bucket: str) -> str | None:
    """None when the destination matches the source; else a short reason."""
    head = _head(dst, dest_bucket, row.new_key or "", checksum=True)
    if head is None:
        return "destination-missing"
    if int(head.get("ContentLength") or -1) != row.size:
        return "size-mismatch"
    dst_etag = str(head.get("ETag") or "").strip('"')
    if row.etag and "-" not in row.etag:
        if dst_etag == row.etag:
            return None
        if head.get("ChecksumSHA256"):
            return None if _source_sha256_b64(src, source_bucket, row.old_key) == head["ChecksumSHA256"] else \
                "checksum-mismatch"
        return "etag-mismatch"
    if not head.get("ChecksumSHA256"):
        return "no-destination-checksum"
    return None if _source_sha256_b64(src, source_bucket, row.old_key) == head["ChecksumSHA256"] else "checksum-mismatch"


def write_plan_atomic(path: str, doc: dict[str, Any]) -> None:
    d = os.path.dirname(os.path.abspath(path)) or "."
    fd, tmp = tempfile.mkstemp(prefix=".s3plan.", dir=d)
    with os.fdopen(fd, "w", encoding="utf-8") as fh:
        json.dump(doc, fh, indent=1)
    os.replace(tmp, path)


def append_log(path: str, event: dict[str, Any]) -> None:
    event = {"at": datetime.now(UTC).isoformat().replace("+00:00", "Z"), **event}
    with open(path, "a", encoding="utf-8") as fh:
        fh.write(json.dumps(event) + "\n")


def load_approvals(path: str | None) -> dict[str, set[str]]:
    if not path:
        return {"classes": set(), "keys": set()}
    with open(path, encoding="utf-8") as fh:
        doc = json.load(fh)
    classes = set(doc.get("classes") or []) & PURGEABLE_CLASSES  # never 'unknown' / 'referenced'
    return {"classes": classes, "keys": set(doc.get("keys") or [])}


def apply_plan(
    rows: list[Row],
    *,
    src,
    dst,
    source_bucket: str,
    dest_bucket: str,
    delete_source: bool,
    approvals: dict[str, set[str]],
    save,
    log,
    limit: int | None = None,
) -> None:
    done = 0
    for r in rows:
        if limit is not None and done >= limit:
            break
        if r.action in ("copy", "keep-fixture") and r.new_key:
            if r.state in ("planned", "copied", "error"):
                done += 1
                try:
                    if r.state != "copied":
                        existing = _head(dst, dest_bucket, r.new_key)
                        same = existing and int(existing.get("ContentLength") or -1) == r.size and \
                            str(existing.get("ETag") or "").strip('"') == r.etag
                        if not same:
                            copy_row(src, dst, r, source_bucket, dest_bucket)
                        r.state, r.error = "copied", None
                        log({"op": "copy", "old_key": r.old_key, "new_key": r.new_key, "skipped_existing": bool(same)})
                        save()
                    problem = verify_row(src, dst, r, source_bucket, dest_bucket)
                    if problem:
                        r.state, r.error = "error", problem
                    else:
                        r.state, r.error = "verified", None
                    log({"op": "verify", "old_key": r.old_key, "result": problem or "ok"})
                except Exception as err:  # keep going; the row is retried on the next run
                    r.state, r.error = "error", _err_code(err)
                    log({"op": "error", "old_key": r.old_key, "error": r.error})
                save()
            if delete_source and r.state == "verified":
                try:
                    src.delete_object(Bucket=source_bucket, Key=r.old_key)
                    r.state = "source-deleted"
                    log({"op": "delete-source", "old_key": r.old_key})
                except Exception as err:
                    r.error = _err_code(err)
                    log({"op": "error", "old_key": r.old_key, "error": r.error})
                save()
        elif r.action == "purge-candidate" and r.state == "planned":
            if r.cls in approvals["classes"] or r.old_key in approvals["keys"]:
                if r.cls not in PURGEABLE_CLASSES:
                    continue
                done += 1
                try:
                    src.delete_object(Bucket=source_bucket, Key=r.old_key)
                    r.state = "purged"
                    log({"op": "purge", "old_key": r.old_key, "class": r.cls})
                except Exception as err:
                    r.state, r.error = "error", _err_code(err)
                    log({"op": "error", "old_key": r.old_key, "error": r.error})
                save()


# ── CLI ──────────────────────────────────────────────────────────────────────────────────────────────────────────

_CRED_KEYS = ("AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN")


def load_credentials_from_env_file(path: str) -> bool:
    """Set AWS credential variables from a .env file (only those three; never printed). Existing env wins."""
    found = False
    with open(path, encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            k = k.strip().removeprefix("export ").strip()
            if k in _CRED_KEYS:
                v = v.strip().strip('"').strip("'")
                if v:
                    os.environ.setdefault(k, v)
                    found = True
    return found


def make_client(region: str):
    import boto3
    from botocore.config import Config

    suffix = "amazonaws.com.cn" if region.startswith("cn-") else "amazonaws.com"
    return boto3.session.Session().client(
        "s3",
        region_name=region,
        endpoint_url=f"https://s3.{region}.{suffix}",  # regional endpoint (opt-in regions such as ap-south-2)
        config=Config(signature_version="s3v4", s3={"addressing_style": "virtual"},
                      retries={"max_attempts": 3, "mode": "standard"}, connect_timeout=5, read_timeout=60),
    )


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--source-bucket", required=True)
    ap.add_argument("--source-region", required=True)
    ap.add_argument("--dest-bucket", help="defaults to --source-bucket (in-place re-key)")
    ap.add_argument("--dest-region", help="defaults to --source-region")
    ap.add_argument("--env", required=True, choices=KEY_ENVS, help="key env prefix for new keys")
    ap.add_argument("--prefix", default="", help="only list source keys under this prefix (e.g. users/)")
    ap.add_argument("--plan", default=None, help="JSON plan/state file (default: ./s3-migrate-<src>-to-<dst>.json)")
    ap.add_argument("--refs", help="JSON {referenced_keys:[], user_ids:[], interview_owner:{iid:cid}} from the DB")
    ap.add_argument("--include-orphans", action="store_true", help="also copy mappable orphans")
    ap.add_argument("--no-check-dest", action="store_true", help="skip listing the destination env prefix")
    ap.add_argument("--apply", action="store_true", help="copy + verify (otherwise DRY RUN: list only)")
    ap.add_argument("--delete-source", action="store_true", help="with --apply: delete sources whose copy verified")
    ap.add_argument("--purge-approved", help="with --apply: approvals.json {classes:[...], keys:[...]} to delete")
    ap.add_argument("--limit", type=int, default=None, help="with --apply: at most N rows this run")
    ap.add_argument("--env-file", help="read AWS credentials from this .env (never printed)")
    ap.add_argument("--verbose", action="store_true", help="print every row (keys contain ids)")
    args = ap.parse_args(argv)
    args.dest_bucket = args.dest_bucket or args.source_bucket
    args.dest_region = args.dest_region or args.source_region
    if (args.delete_source or args.purge_approved or args.limit) and not args.apply:
        ap.error("--delete-source / --purge-approved / --limit need --apply")
    if args.env == "prod" and "prod" not in args.dest_bucket:
        ap.error("--env prod requires a destination bucket whose name contains 'prod'")
    if args.env != "prod" and "prod" in args.dest_bucket:
        ap.error("a prod bucket only takes --env prod")
    if not args.plan:
        args.plan = f"s3-migrate-{args.source_bucket}-to-{args.dest_bucket}-{args.env}.json"
    return args


def run(args: argparse.Namespace, *, src=None, dst=None, out=None) -> dict[str, Any]:
    out = out or sys.stdout
    if args.env_file:
        load_credentials_from_env_file(args.env_file)
    src = src or make_client(args.source_region)
    if dst is None:
        dst = src if (args.dest_bucket, args.dest_region) == (args.source_bucket, args.source_region) else \
            make_client(args.dest_region)
    log_path = os.path.splitext(args.plan)[0] + ".log.jsonl"
    result: dict[str, Any] = {"mode": "apply" if args.apply else "dry-run", "source_bucket": args.source_bucket,
                              "dest_bucket": args.dest_bucket, "env": args.env}
    try:
        objects = list_all(src, args.source_bucket, args.prefix)
    except Exception as err:
        result["error"] = f"ListObjectsV2 on source failed: {_err_code(err)}"
        print(json.dumps(result, indent=1), file=out)
        return result
    dest_existing: dict[str, dict[str, Any]] = {}
    if not args.no_check_dest:
        try:
            dest_existing = {o["Key"]: o for o in list_all(dst, args.dest_bucket, f"{args.env}/")}
            if args.env != "test":  # fixtures (decision D4) live under test/fixtures/
                dest_existing.update({o["Key"]: o for o in list_all(dst, args.dest_bucket, "test/fixtures/")})
            result["dest_listing"] = {"ok": True, "objects_under_env_prefix": len(dest_existing)}
        except Exception as err:
            result["dest_listing"] = {"ok": False, "error": _err_code(err)}
    refs = None
    if args.refs:
        with open(args.refs, encoding="utf-8") as fh:
            refs = json.load(fh)
    rows = build_plan(objects, env=args.env, source_bucket=args.source_bucket, refs=refs,
                      include_orphans=args.include_orphans, dest_existing=dest_existing)
    previous = None
    if os.path.exists(args.plan):
        with open(args.plan, encoding="utf-8") as fh:
            previous = json.load(fh)
    merge_previous_state(rows, previous)

    def doc() -> dict[str, Any]:
        return {
            "generated_at": datetime.now(UTC).isoformat().replace("+00:00", "Z"),
            "source": {"bucket": args.source_bucket, "region": args.source_region, "prefix": args.prefix},
            "dest": {"bucket": args.dest_bucket, "region": args.dest_region, "env": args.env},
            "refs_provided": bool(refs),
            "summary": summarize(rows),
            "rows": [asdict(r) for r in rows],
        }

    def save() -> None:
        write_plan_atomic(args.plan, doc())

    save()
    append_log(log_path, {"op": "plan", "mode": result["mode"], "objects": len(rows)})
    if args.apply:
        apply_plan(rows, src=src, dst=dst, source_bucket=args.source_bucket, dest_bucket=args.dest_bucket,
                   delete_source=args.delete_source, approvals=load_approvals(args.purge_approved), save=save,
                   log=lambda e: append_log(log_path, e), limit=args.limit)
        save()
    result["summary"] = summarize(rows)
    result["plan_file"] = os.path.abspath(args.plan)
    if args.verbose:
        for r in rows:
            print(f"{r.action:15} {r.cls:16} {r.size:>11} {r.content_type or '-':30} {r.old_key} -> {r.new_key}",
                  file=out)
    print(json.dumps(result, indent=1), file=out)
    return result


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    res = run(args)
    return 1 if res.get("error") else 0


if __name__ == "__main__":
    raise SystemExit(main())
