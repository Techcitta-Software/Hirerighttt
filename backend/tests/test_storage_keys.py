"""The v2 S3 key builder (HIRERIGHTTT_S3_DESIGN.md 4.1 / 4.4) and the dual-layout read/write guards."""

from __future__ import annotations

import pytest

from app.services.storage import keys
from app.services.storage.keys import InvalidKeyError
from app.services.storage.s3_key_layout import (
    assert_writable_object_key,
    build_new_layout_key,
    key_belongs_to_candidate,
)

CID = "0da8fb5444dce4a1"
IID = "039fb70e3a6fdbeeb4fb260c"
RID = "7f3c9a1e-2b4d-4e5f-8a9b-0c1d2e3f4a5b"


@pytest.fixture(autouse=True)
def _env(monkeypatch):
    monkeypatch.delenv("S3_KEY_ENV", raising=False)
    monkeypatch.delenv("S3_NEW_LAYOUT", raising=False)
    monkeypatch.delenv("S3_ALLOW_SHARED_BUCKET", raising=False)
    monkeypatch.setenv("ENVIRONMENT", "development")


def test_builders_exact_strings():
    assert keys.candidate_resume_key(CID, RID, "pdf") == f"dev/candidates/{CID}/resumes/{RID}/original.pdf"
    assert keys.candidate_resume_key(CID, "r_7f3c9a1e2b", ".DOCX") == f"dev/candidates/{CID}/resumes/r_7f3c9a1e2b/original.docx"
    assert keys.interview_recording_key(CID, IID) == f"dev/candidates/{CID}/interviews/{IID}/recording.webm"
    assert keys.interview_recording_key(CID, IID, "mp4") == f"dev/candidates/{CID}/interviews/{IID}/recording.mp4"
    assert keys.interview_transcript_key(CID, IID) == f"dev/candidates/{CID}/interviews/{IID}/transcript.json"
    assert keys.interview_report_key(CID, IID) == f"dev/candidates/{CID}/interviews/{IID}/report.pdf"
    assert keys.interview_report_key(CID, IID, 3) == f"dev/candidates/{CID}/interviews/{IID}/report.v3.pdf"
    assert keys.interview_proctoring_key(CID, IID) == f"dev/candidates/{CID}/interviews/{IID}/proctoring.json"
    assert keys.org_job_jd_key("org_4b1f", "job_92ac", "f_a81c", "docx") == "dev/organizations/org_4b1f/jobs/job_92ac/jd/f_a81c.docx"
    assert keys.tmp_upload_key("up_123") == "dev/tmp/uploads/up_123"


@pytest.mark.parametrize(
    "environment,expected", [("production", "prod"), ("staging", "staging"), ("development", "dev"), ("test", "test"),
                             ("weird", "dev")]
)
def test_env_prefix_from_environment(monkeypatch, environment, expected):
    monkeypatch.setenv("ENVIRONMENT", environment)
    assert keys.resolve_key_env() == expected
    assert keys.interview_transcript_key(CID, IID).startswith(f"{expected}/")


def test_s3_key_env_override_and_validation(monkeypatch):
    monkeypatch.setenv("S3_KEY_ENV", "test")
    assert keys.tmp_upload_key("abc") == "test/tmp/uploads/abc"
    monkeypatch.setenv("S3_KEY_ENV", "qa")
    with pytest.raises(InvalidKeyError):
        keys.resolve_key_env()
    assert keys.candidate_resume_key(CID, RID, "pdf", env="prod").startswith("prod/")
    with pytest.raises(InvalidKeyError):
        keys.candidate_resume_key(CID, RID, "pdf", env="Prod")


@pytest.mark.parametrize(
    "bad",
    ["a@b.com", "anita_at_example.com@x", "../etc", "a/b", "a\\b", "ABC123", "", "ab", "a" * 65, "-abc", "a b c",
     "abc.def", "abc\n"],
)
def test_ids_rejected(bad):
    with pytest.raises(InvalidKeyError):
        keys.candidate_resume_key(bad, RID, "pdf")
    with pytest.raises(InvalidKeyError):
        keys.interview_recording_key(CID, bad)


@pytest.mark.parametrize("ext", ["exe", "pdf.exe", "", "html", "svg", "../pdf"])
def test_resume_extension_allowlist(ext):
    with pytest.raises(InvalidKeyError):
        keys.candidate_resume_key(CID, RID, ext)


def test_recording_extension_allowlist_and_report_version():
    with pytest.raises(InvalidKeyError):
        keys.interview_recording_key(CID, IID, "mkv")
    for v in (0, -1, True, "2", 10000):
        with pytest.raises(InvalidKeyError):
            keys.interview_report_key(CID, IID, v)


@pytest.mark.parametrize(
    "build",
    [
        lambda: keys.candidate_resume_key(CID, RID, "txt"),
        lambda: keys.interview_recording_key(CID, IID, "mp4"),
        lambda: keys.interview_transcript_key(CID, IID),
        lambda: keys.interview_report_key(CID, IID),
        lambda: keys.interview_report_key(CID, IID, 2),
        lambda: keys.interview_proctoring_key(CID, IID),
        lambda: keys.org_job_jd_key("org_1x", "job_1x", "file_1x", "pdf"),
        lambda: keys.tmp_upload_key("upl_1"),
    ],
)
def test_parse_key_round_trips(build):
    key = build()
    info = keys.parse_key(key)
    assert info.env == "dev"
    assert keys.is_new_layout_key(key) and not keys.is_legacy_key(key)
    assert keys.assert_writable_key(key) == key


def test_parse_key_fields():
    info = keys.parse_key(keys.interview_report_key(CID, IID, 4))
    assert (info.owner_kind, info.owner_id, info.kind, info.interview_id, info.version) == ("candidate", CID, "report", IID, 4)
    info = keys.parse_key(keys.candidate_resume_key(CID, RID, "pdf"))
    assert (info.kind, info.resource_id, info.ext) == ("resume", RID, "pdf")


@pytest.mark.parametrize(
    "key",
    [
        f"dev/candidates/{CID}/resumes/{RID}/original.exe",
        f"dev/candidates/{CID}//resumes/{RID}/original.pdf",
        f"dev/candidates/{CID}/../x/resumes/{RID}/original.pdf",
        f"dev\\candidates\\{CID}",
        f"dev/candidates/a@b.com/resumes/{RID}/original.pdf",
        f"qa/candidates/{CID}/interviews/{IID}/transcript.json",
        f"dev/candidates/{CID}/interviews/{IID}/report.v1.pdf",
        f"dev/candidates/{CID}/interviews/{IID}/report.v02.pdf",
        f"dev/candidates/{CID}/interviews/{IID}/notes.txt",
        f"/dev/candidates/{CID}/interviews/{IID}/transcript.json",
        f"dev/candidates/{CID}/interviews/{IID}/transcript.json/",
        "users/u1/resume/resume.pdf",
        "",
    ],
)
def test_parse_key_rejects(key):
    with pytest.raises(InvalidKeyError):
        keys.parse_key(key)


def test_is_legacy_key_recognises_all_three_layouts():
    for k in ("users/u1/resume/resume.pdf", "tenants/platform/videos/x/flags/flag_1_1.jpg",
              "candidates/c1/report/i1.pdf"):
        assert keys.is_legacy_key(k)
    assert not keys.is_legacy_key(keys.interview_transcript_key(CID, IID))


def test_assert_writable_key_refuses_other_env(monkeypatch):
    prod_key = keys.interview_transcript_key(CID, IID, env="prod")
    with pytest.raises(InvalidKeyError):
        keys.assert_writable_key(prod_key)
    monkeypatch.setenv("ENVIRONMENT", "production")
    assert keys.assert_writable_key(prod_key) == prod_key


def test_upload_guard_accepts_both_layouts_but_not_other_envs():
    assert assert_writable_object_key("users/u1/resume/resume.pdf") == "users/u1/resume/resume.pdf"
    key = keys.interview_recording_key(CID, IID)
    assert assert_writable_object_key(key) == key
    for bad in (keys.interview_recording_key(CID, IID, env="prod"), f"dev/candidates/{CID}/x.pdf",
                "tenants/platform/x.pdf", "other/u1/a.pdf", "users/../x"):
        with pytest.raises(ValueError):
            assert_writable_object_key(bad)


def test_key_belongs_to_new_and_legacy():
    key = keys.candidate_resume_key(CID, RID, "pdf")
    assert keys.key_belongs_to(key, "candidate", CID)
    assert keys.key_belongs_to(key, "candidate", CID, "resume")
    assert not keys.key_belongs_to(key, "candidate", CID, "recording")
    assert not keys.key_belongs_to(key, "candidate", "ffffffffffffffff")
    assert not keys.key_belongs_to(key, "organization", CID)
    assert not keys.key_belongs_to(keys.candidate_resume_key(CID, RID, "pdf", env="prod"), "candidate", CID)
    # legacy users/<id>/ during the migration (read / delete only)
    assert keys.key_belongs_to("users/u-cand/video/s1.webm", "candidate", "u-cand", "recording")
    assert not keys.key_belongs_to("users/u-cand/video/s1.webm", "candidate", "u-cand", "resume")
    assert not keys.key_belongs_to("users/u-cand/video/s1.webm", "candidate", "u-cand", allow_legacy=False)
    assert not keys.key_belongs_to("users/u-cand/../victim/video/s1.webm", "candidate", "u-cand")
    assert not keys.key_belongs_to("users/u-candidate2/video/s1.webm", "candidate", "u-cand")


def test_key_belongs_to_candidate_accepts_new_layout_for_account_id_only():
    key = keys.candidate_resume_key(CID, RID, "pdf")
    assert key_belongs_to_candidate(key, user_id=CID, kind="resume")
    assert key_belongs_to_candidate(key, user_id=CID)
    assert not key_belongs_to_candidate(key, user_id=CID, kind="video")
    assert not key_belongs_to_candidate(key, user_id="ffffffffffffffff", kind="resume")
    assert not key_belongs_to_candidate(key, user_id=None, email="a@b.com", kind="resume")
    rec = keys.interview_recording_key(CID, IID)
    assert key_belongs_to_candidate(rec, user_id=CID, kind="video")
    # legacy behaviour unchanged
    assert key_belongs_to_candidate("users/u-cand/resume/resume.pdf", user_id="u-cand", kind="resume")


def test_no_email_ever_reaches_a_key():
    for builder in (lambda v: keys.candidate_resume_key(v, RID, "pdf"), lambda v: keys.interview_transcript_key(CID, v),
                    lambda v: keys.org_job_jd_key(v, "job_1x", "file_1x", "pdf")):
        for v in ("anita@example.com", "anita_at_example.com".upper()):
            with pytest.raises(InvalidKeyError):
                builder(v)


def test_key_log_prefix():
    assert keys.key_log_prefix(keys.candidate_resume_key(CID, RID, "pdf")) == f"dev/candidates/{CID}/"
    assert keys.key_log_prefix("users/u1/resume/resume.pdf") == "users/u1/"
    assert keys.key_log_prefix("") == ""


def test_storage_env_problems(monkeypatch):
    monkeypatch.setenv("ENVIRONMENT", "production")
    assert keys.storage_env_problems("hirerighttt-prod-files-1")== []
    assert keys.storage_env_problems("hirerighttt-tesss")  # prod env, non-prod bucket
    monkeypatch.setenv("ENVIRONMENT", "development")
    assert keys.storage_env_problems("hirerighttt-tesss") == []
    assert keys.storage_env_problems("hirerighttt-prod-files-1")
    monkeypatch.setenv("S3_KEY_ENV", "test")
    assert any("does not match ENVIRONMENT" in p for p in keys.storage_env_problems("hirerighttt-tesss"))
    monkeypatch.delenv("S3_KEY_ENV")
    monkeypatch.setenv("ENVIRONMENT", "production")
    monkeypatch.setenv("S3_ALLOW_SHARED_BUCKET", "true")  # one bucket, env prefixes (owner decision)
    assert keys.storage_env_problems("hirerighttt-tesss") == []


def test_new_layout_flag_default_off(monkeypatch):
    assert keys.new_layout_enabled() is False
    assert build_new_layout_key(lambda cid: keys.interview_transcript_key(cid, IID), account={"id": CID}) is None
    monkeypatch.setenv("S3_NEW_LAYOUT", "true")
    assert keys.new_layout_enabled() is True
    assert build_new_layout_key(lambda cid: keys.interview_transcript_key(cid, IID), account={"id": CID}) == \
        f"dev/candidates/{CID}/interviews/{IID}/transcript.json"
    # no account id (would have been the e-mail based folder): falls back to the legacy writer
    assert build_new_layout_key(lambda cid: keys.interview_transcript_key(cid, IID), account=None) is None
    assert build_new_layout_key(lambda cid: keys.interview_transcript_key(cid, "BAD ID"), account={"id": CID}) is None
    assert build_new_layout_key(lambda cid: keys.interview_transcript_key(cid, IID), session={"userId": CID}) == \
        f"dev/candidates/{CID}/interviews/{IID}/transcript.json"


def test_legacy_read_counter():
    before = keys.legacy_read_counts().get("resume", 0)
    keys.note_legacy_read("resume")
    assert keys.legacy_read_counts()["resume"] == before + 1
