"""scripts/s3_migrate_layout.py with a stub S3 client (moto is not installed). Design 3.1 / 3.2 / 4.4."""

from __future__ import annotations

import importlib.util
import json
import pathlib
import sys
from datetime import UTC, datetime

import pytest

_PATH = pathlib.Path(__file__).resolve().parents[1] / "scripts" / "s3_migrate_layout.py"
_spec = importlib.util.spec_from_file_location("s3_migrate_layout", _PATH)
mig = importlib.util.module_from_spec(_spec)
sys.modules.setdefault("s3_migrate_layout", mig)
_spec.loader.exec_module(mig)

U = "0da8fb5444dce4a1"
I = "039fb70e3a6fdbeeb4fb260c"
T0 = datetime(2026, 11, 1, tzinfo=UTC)
MUTATING = {"copy_object", "delete_object", "put_object", "delete_objects", "put_object_tagging"}


class StubS3:
    """In-memory bucket store; records every call. ETag = md5-like token derived from the body."""

    def __init__(self, buckets: dict[str, dict[str, bytes]] | None = None, *, deny_tagging=False, fail_copy_keys=()):
        self.buckets = {b: dict(objs) for b, objs in (buckets or {}).items()}
        self.meta: dict[tuple[str, str], dict] = {}
        self.calls: list[str] = []
        self.deny_tagging = deny_tagging
        self.fail_copy_keys = set(fail_copy_keys)

    @staticmethod
    def _etag(body: bytes) -> str:
        import hashlib

        return hashlib.md5(body).hexdigest()

    def list_objects_v2(self, Bucket, Prefix="", ContinuationToken=None):
        self.calls.append("list_objects_v2")
        keys = sorted(k for k in self.buckets.get(Bucket, {}) if k.startswith(Prefix))
        start = int(ContinuationToken or 0)
        page = keys[start:start + 2]  # tiny pages: exercises pagination
        out = {"Contents": [{"Key": k, "Size": len(self.buckets[Bucket][k]), "ETag": f'"{self._etag(self.buckets[Bucket][k])}"',
                             "LastModified": T0} for k in page], "IsTruncated": start + 2 < len(keys)}
        if out["IsTruncated"]:
            out["NextContinuationToken"] = str(start + 2)
        return out

    def head_object(self, Bucket, Key, ChecksumMode=None):
        self.calls.append("head_object")
        from botocore.exceptions import ClientError

        if Key not in self.buckets.get(Bucket, {}):
            raise ClientError({"Error": {"Code": "404"}}, "HeadObject")
        body = self.buckets[Bucket][Key]
        out = {"ContentLength": len(body), "ETag": f'"{self._etag(body)}"'}
        out.update(self.meta.get((Bucket, Key), {}))
        return out

    def copy_object(self, **p):
        self.calls.append("copy_object")
        from botocore.exceptions import ClientError

        if p["Key"] in self.fail_copy_keys:
            raise ClientError({"Error": {"Code": "InternalError"}}, "CopyObject")
        if self.deny_tagging and "Tagging" in p:
            raise ClientError({"Error": {"Code": "AccessDenied", "Message": "Access Denied"}}, "CopyObject")
        src = p["CopySource"]
        self.buckets.setdefault(p["Bucket"], {})[p["Key"]] = self.buckets[src["Bucket"]][src["Key"]]
        self.meta[(p["Bucket"], p["Key"])] = {k: p.get(k) for k in ("ContentType", "Metadata", "Tagging")}

    def delete_object(self, Bucket, Key):
        self.calls.append("delete_object")
        self.buckets[Bucket].pop(Key, None)

    def get_object(self, Bucket, Key):
        import io

        self.calls.append("get_object")
        return {"Body": io.BytesIO(self.buckets[Bucket][Key])}


def _objs(keys_bodies):
    return [{"Key": k, "Size": len(b), "ETag": f'"{StubS3._etag(b)}"', "LastModified": T0} for k, b in keys_bodies]


# ── mapper ───────────────────────────────────────────────────────────────────────────────────────────────────────


@pytest.mark.parametrize(
    "old,kind,new_suffix",
    [
        (f"users/{U}/video/{I}.webm", "recording", f"dev/candidates/{U}/interviews/{I}/recording.webm"),
        (f"users/{U}/transcript/{I}.json", "transcript", f"dev/candidates/{U}/interviews/{I}/transcript.json"),
        (f"users/{U}/report/{I}.pdf", "report", f"dev/candidates/{U}/interviews/{I}/report.pdf"),
        (f"candidates/{U}/report/{I}.pdf", "report", f"dev/candidates/{U}/interviews/{I}/report.pdf"),
    ],
)
def test_mapper_interview_shapes(old, kind, new_suffix):
    m = mig.map_legacy_key(old)
    assert m.kind == kind and m.reason is None
    assert mig.new_key_for(m, "dev", "b", old)[0] == new_suffix


def test_mapper_resume_ids_are_deterministic_uuids():
    old = f"users/{U}/resume/resume.docx"
    m = mig.map_legacy_key(old)
    k1, rid = mig.new_key_for(m, "dev", "b", old)
    k2, _ = mig.new_key_for(m, "dev", "b", old)
    assert k1 == k2 and k1 == f"dev/candidates/{U}/resumes/{rid}/original.docx" and len(rid) == 36


def test_mapper_tenant_shapes():
    uid = "7f3c9a1e-2b4d-4e5f-8a9b-0c1d2e3f4a5b"
    m = mig.map_legacy_key(f"tenants/platform/resumes/{U}/resume_v2_{uid.upper()}.pdf")
    assert mig.new_key_for(m, "dev", "b", "x")[0] == f"dev/candidates/{U}/resumes/{uid}/original.pdf"
    m = mig.map_legacy_key(f"tenants/platform/videos/{I}/flags/flag_1_2.jpg")
    assert m.reason == "biometric" and "biometric" in m.flags
    m = mig.map_legacy_key(f"tenants/platform/interviews/{I}/recordings/rec.webm")
    assert m.reason == "interview-owner-unknown"
    m = mig.map_legacy_key(f"tenants/platform/interviews/{I}/recordings/rec.webm", {I: U})
    assert mig.new_key_for(m, "dev", "b", "x")[0] == f"dev/candidates/{U}/interviews/{I}/recording.webm"
    m = mig.map_legacy_key(f"tenants/platform/transcripts/{I}/transcript.json", {I: U})
    assert m.kind == "transcript" and m.reason is None


@pytest.mark.parametrize(
    "old,reason",
    [
        ("users/anita_at_example.com/resume/resume.pdf", "email-based-owner-id"),
        ("users/u1/resume/resume.pdf", "invalid-owner-id"),
        (f"users/{U}/video/{I}.mkv", "unexpected-extension"),
        (f"users/{U}/notes/x.txt", "unknown-folder"),
        ("random/file.bin", "unknown-shape"),
        ("tenants/platform/odd/x/y/z", "unknown-shape"),
    ],
)
def test_mapper_unmapped(old, reason):
    assert mig.map_legacy_key(old).reason == reason


# ── plan / classification ────────────────────────────────────────────────────────────────────────────────────────


def _fixture_bucket():
    return {
        f"users/{U}/resume/resume.pdf": b"%PDF-same",
        f"users/{U}/video/{I}.webm": b"video-bytes",
        f"users/{U}/report/{I}.pdf": b"%PDF-report",
        "users/aaaaaaaaaaaaaaaa/resume/resume.pdf": b"%PDF-same",  # duplicate of the first resume
        "users/bbbbbbbbbbbbbbbb/transcript/cccccccccccccccccccccccc.json": b"{}",  # transcript-only folder (e2e)
        "users/smoke-verification/report/smoke-session-demo.pdf": b"%PDF-smoke",
        f"tenants/platform/videos/{I}/flags/flag_1_1.jpg": b"jpeg",
        f"tenants/platform/resumes/{U}/resume_v1_7f3c9a1e-2b4d-4e5f-8a9b-0c1d2e3f4a5b.pdf": b"%PDF-tenant",
        "users/anita_at_example.com/resume/resume.pdf": b"%PDF-email",
    }


def _plan(refs=None, **kw):
    objs = _objs(sorted(_fixture_bucket().items()))
    return {r.old_key: r for r in mig.build_plan(objs, env="dev", source_bucket="src", refs=refs, **kw)}


def test_plan_classes_and_actions():
    rows = _plan()
    assert rows[f"users/{U}/video/{I}.webm"].cls == "unknown"
    assert rows[f"users/{U}/video/{I}.webm"].action == "copy"
    assert rows[f"users/{U}/video/{I}.webm"].retention == "media-30d"
    assert rows[f"users/{U}/video/{I}.webm"].content_type == "video/webm"
    assert rows["users/aaaaaaaaaaaaaaaa/resume/resume.pdf"].cls == "duplicate"
    assert rows[f"users/{U}/resume/resume.pdf"].cls == "unknown"  # the keeper of the duplicate group
    assert rows["users/bbbbbbbbbbbbbbbb/transcript/cccccccccccccccccccccccc.json"].cls == "qa"
    smoke = rows["users/smoke-verification/report/smoke-session-demo.pdf"]
    assert smoke.action == "keep-fixture" and smoke.new_key == "test/fixtures/smoke-verification/report/smoke-session-demo.pdf"
    assert rows[f"tenants/platform/videos/{I}/flags/flag_1_1.jpg"].cls == "biometric"
    assert rows[f"tenants/platform/videos/{I}/flags/flag_1_1.jpg"].new_key is None
    tenant = rows[f"tenants/platform/resumes/{U}/resume_v1_7f3c9a1e-2b4d-4e5f-8a9b-0c1d2e3f4a5b.pdf"]
    assert tenant.cls == "orphan" and tenant.action == "purge-candidate" and tenant.new_key
    email = rows["users/anita_at_example.com/resume/resume.pdf"]
    assert email.cls == "unmapped" and "email-in-key" in email.flags and email.new_key is None


def test_plan_with_db_refs_and_include_orphans():
    ref = f"users/{U}/report/{I}.pdf"
    rows = _plan(refs={"referenced_keys": [ref], "user_ids": [U]})
    assert rows[ref].cls == "referenced" and rows[ref].action == "copy"
    assert rows[f"users/{U}/video/{I}.webm"].cls == "orphan"
    rows = _plan(refs={"referenced_keys": [ref]}, include_orphans=True)
    assert rows[f"users/{U}/video/{I}.webm"].action == "copy"


def test_summary_counts_only():
    s = mig.summarize(list(_plan().values()))
    assert s["objects"] == 9
    assert s["duplicate_groups"] == 1 and s["duplicate_redundant_copies"] == 1
    assert s["biometric"] == 1 and s["email_in_key"] == 1
    assert s["moves_pending"] == 4  # resume keeper, video, report, smoke fixture
    assert "users/*/video/" in s["by_prefix"]
    assert "@" not in json.dumps(s)


# ── run: dry run, apply, verify, idempotence, deletes ───────────────────────────────────────────────────────────


def _args(tmp_path, *extra):
    return mig.parse_args(["--source-bucket", "src", "--source-region", "us-east-1", "--dest-bucket", "dst",
                           "--dest-region", "ap-south-2", "--env", "dev", "--plan", str(tmp_path / "plan.json"), *extra])


def test_dry_run_makes_no_mutating_calls(tmp_path, capsys):
    s3 = StubS3({"src": _fixture_bucket(), "dst": {}})
    res = mig.run(_args(tmp_path), src=s3, dst=s3)
    assert res["mode"] == "dry-run"
    assert not (set(s3.calls) & MUTATING) and set(s3.calls) == {"list_objects_v2"}
    plan = json.loads((tmp_path / "plan.json").read_text())
    assert len(plan["rows"]) == 9 and all(r["state"] == "planned" for r in plan["rows"])
    out = capsys.readouterr().out
    assert "users/" in out and U not in out  # counts by prefix only, no ids unless --verbose
    assert (tmp_path / "plan.log.jsonl").exists()


def test_apply_copies_verifies_and_keeps_sources(tmp_path):
    s3 = StubS3({"src": _fixture_bucket(), "dst": {}})
    mig.run(_args(tmp_path, "--apply"), src=s3, dst=s3)
    plan = json.loads((tmp_path / "plan.json").read_text())
    copied = [r for r in plan["rows"] if r["action"] in ("copy", "keep-fixture")]
    assert copied and all(r["state"] == "verified" for r in copied)
    for r in copied:
        assert s3.buckets["dst"][r["new_key"]] == s3.buckets["src"][r["old_key"]]
        assert s3.meta[("dst", r["new_key"])]["Metadata"]["schema"] == "v2"
        assert "@" not in json.dumps(s3.meta[("dst", r["new_key"])])
    assert len(s3.buckets["src"]) == 9  # nothing deleted without --delete-source
    assert "delete_object" not in s3.calls
    # re-run: idempotent, no new copies
    n = s3.calls.count("copy_object")
    mig.run(_args(tmp_path, "--apply"), src=s3, dst=s3)
    assert s3.calls.count("copy_object") == n


def test_apply_survives_tagging_denied(tmp_path):
    s3 = StubS3({"src": {f"users/{U}/video/{I}.webm": b"v" * 10}, "dst": {}}, deny_tagging=True)
    mig.run(_args(tmp_path, "--apply"), src=s3, dst=s3)
    row = json.loads((tmp_path / "plan.json").read_text())["rows"][0]
    assert row["state"] == "verified"


def test_resume_after_failure_skips_completed_rows(tmp_path):
    bucket = _fixture_bucket()
    failing_new = f"dev/candidates/{U}/interviews/{I}/recording.webm"
    s3 = StubS3({"src": bucket, "dst": {}}, fail_copy_keys={failing_new})
    mig.run(_args(tmp_path, "--apply"), src=s3, dst=s3)
    rows = {r["old_key"]: r for r in json.loads((tmp_path / "plan.json").read_text())["rows"]}
    assert rows[f"users/{U}/video/{I}.webm"]["state"] == "error"
    assert rows[f"users/{U}/report/{I}.pdf"]["state"] == "verified"
    s3.fail_copy_keys.clear()
    before = s3.calls.count("copy_object")
    mig.run(_args(tmp_path, "--apply"), src=s3, dst=s3)
    assert s3.calls.count("copy_object") == before + 1  # only the failed row is copied again
    rows = {r["old_key"]: r for r in json.loads((tmp_path / "plan.json").read_text())["rows"]}
    assert rows[f"users/{U}/video/{I}.webm"]["state"] == "verified"


def test_delete_source_only_after_verify(tmp_path):
    s3 = StubS3({"src": _fixture_bucket(), "dst": {}})
    mig.run(_args(tmp_path, "--apply", "--delete-source"), src=s3, dst=s3)
    rows = json.loads((tmp_path / "plan.json").read_text())["rows"]
    deleted = {r["old_key"] for r in rows if r["state"] == "source-deleted"}
    assert deleted == {r["old_key"] for r in rows if r["action"] in ("copy", "keep-fixture")}
    # purge candidates, unmapped and biometric rows are untouched without an approvals file
    assert f"tenants/platform/videos/{I}/flags/flag_1_1.jpg" in s3.buckets["src"]
    assert "users/anita_at_example.com/resume/resume.pdf" in s3.buckets["src"]


def test_delete_old_refuses_unverified_rows(tmp_path):
    s3 = StubS3({"src": {f"users/{U}/video/{I}.webm": b"v" * 10}, "dst": {}},
                fail_copy_keys={f"dev/candidates/{U}/interviews/{I}/recording.webm"})
    mig.run(_args(tmp_path, "--apply", "--delete-source"), src=s3, dst=s3)
    assert f"users/{U}/video/{I}.webm" in s3.buckets["src"]
    assert "delete_object" not in s3.calls


def test_verify_detects_size_mismatch(tmp_path):
    s3 = StubS3({"src": {f"users/{U}/video/{I}.webm": b"v" * 10},
                 "dst": {f"dev/candidates/{U}/interviews/{I}/recording.webm": b"x"}})
    row = mig.build_plan(_objs([(f"users/{U}/video/{I}.webm", b"v" * 10)]), env="dev", source_bucket="src")[0]
    assert mig.verify_row(s3, s3, row, "src", "dst") == "size-mismatch"


def test_purge_requires_approval_and_never_touches_unknown(tmp_path):
    approvals = tmp_path / "approvals.json"
    approvals.write_text(json.dumps({"classes": ["biometric", "duplicate", "unknown", "referenced"]}))
    s3 = StubS3({"src": _fixture_bucket(), "dst": {}})
    mig.run(_args(tmp_path, "--apply", "--purge-approved", str(approvals)), src=s3, dst=s3)
    assert f"tenants/platform/videos/{I}/flags/flag_1_1.jpg" not in s3.buckets["src"]
    assert "users/aaaaaaaaaaaaaaaa/resume/resume.pdf" not in s3.buckets["src"]
    assert f"users/{U}/video/{I}.webm" in s3.buckets["src"]  # 'unknown' can never be approved for purge
    assert "users/bbbbbbbbbbbbbbbb/transcript/cccccccccccccccccccccccc.json" in s3.buckets["src"]  # qa not approved


def test_cli_guards():
    with pytest.raises(SystemExit):
        mig.parse_args(["--source-bucket", "a", "--source-region", "r", "--env", "dev", "--delete-source"])
    with pytest.raises(SystemExit):
        mig.parse_args(["--source-bucket", "a", "--source-region", "r", "--env", "prod"])
    with pytest.raises(SystemExit):
        mig.parse_args(["--source-bucket", "a", "--source-region", "r", "--dest-bucket", "x-prod", "--env", "dev"])


def test_list_denied_is_reported(tmp_path):
    from botocore.exceptions import ClientError

    class _Denied(StubS3):
        def list_objects_v2(self, **kw):
            raise ClientError({"Error": {"Code": "AccessDenied"}}, "ListObjectsV2")

    res = mig.run(_args(tmp_path), src=_Denied(), dst=_Denied())
    assert res["error"].endswith("AccessDenied")


def test_env_file_credentials_never_printed(tmp_path, monkeypatch, capsys):
    for k in ("AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN"):
        monkeypatch.delenv(k, raising=False)
    f = tmp_path / ".env"
    f.write_text("AWS_ACCESS_KEY_ID=AKIAZZZ\nAWS_SECRET_ACCESS_KEY='sekrit'\nDATABASE_URL=postgres://x\n")
    assert mig.load_credentials_from_env_file(str(f))
    import os

    assert os.environ["AWS_SECRET_ACCESS_KEY"] == "sekrit"
    assert os.environ.get("DATABASE_URL") != "postgres://x"  # only the AWS credential variables are read
    assert "sekrit" not in capsys.readouterr().out
