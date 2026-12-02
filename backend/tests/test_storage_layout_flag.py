"""S3_NEW_LAYOUT (default off): writers keep the legacy users/ keys until the flag is switched on (decision D11);
readers accept both layouts (design 4.3)."""

from __future__ import annotations

import asyncio
import base64
import json

import pytest

from app.services.storage import (
    interview_artifact_storage as arts,
)
from app.services.storage import (
    interview_recording_storage as recs,
)
from app.services.storage import (
    keys,
    resume_storage,
)

CID = "8dc467cc8b81d941"
IID = "210c056d3e6b38b17eb3762b"
EMAIL = "cand@example.com"


@pytest.fixture
def uploads(monkeypatch):
    calls: list[dict] = []
    monkeypatch.setenv("S3_BUCKET", "hirerighttt-tesss")
    monkeypatch.setenv("AWS_REGION", "ap-south-2")
    monkeypatch.setenv("ENVIRONMENT", "development")
    monkeypatch.delenv("S3_KEY_ENV", raising=False)
    monkeypatch.delenv("S3_NEW_LAYOUT", raising=False)

    def _upload(**kw):
        from app.services.storage.s3_key_layout import assert_writable_object_key

        assert_writable_object_key(kw["key"])  # the same guard the real upload applies
        calls.append(kw)
        return {"bucket": "hirerighttt-tesss", "key": kw["key"]}

    for mod in (resume_storage, recs, arts):
        monkeypatch.setattr(mod, "upload_object", _upload)
    monkeypatch.setattr(recs, "upload_fileobj", _upload)
    monkeypatch.setattr(recs.rec_repo, "insert_interview_recording", lambda pool, row: "rec-1")
    monkeypatch.setattr(arts.art_repo, "upsert_interview_artifact", lambda pool, row: "art-1")
    return calls


def _resume(**extra):
    return asyncio.run(resume_storage.upload_resume_to_object_storage(
        candidateEmail=EMAIL, filename="CV Anita.pdf", buffer=b"%PDF-1.4 x", ownerUserId=CID, **extra))


def test_resume_default_writes_legacy_key(uploads):
    out = _resume()
    assert out["storagePath"] == f"users/{CID}/resume/resume.pdf"
    assert out["fileId"] is None


def test_resume_new_layout_when_flag_on(uploads, monkeypatch):
    monkeypatch.setenv("S3_NEW_LAYOUT", "true")
    out = _resume()
    info = keys.parse_key(out["storagePath"])
    assert (info.env, info.owner_id, info.kind, info.ext) == ("dev", CID, "resume", "pdf")
    assert out["fileId"] == info.resource_id
    assert "anita" not in out["storagePath"].lower()  # the original filename never reaches the key
    second = _resume()
    assert second["storagePath"] != out["storagePath"]  # immutable: a new upload gets a new resume_id


def test_resume_new_layout_without_account_id_falls_back_to_legacy(uploads, monkeypatch):
    monkeypatch.setenv("S3_NEW_LAYOUT", "true")
    out = asyncio.run(resume_storage.upload_resume_to_object_storage(
        candidateEmail=EMAIL, filename="cv.pdf", buffer=b"%PDF", ownerUserId=None))
    assert out["storagePath"].startswith("users/")


def _session_db():
    return {"interviewSessions": {IID: {"email": EMAIL, "userId": CID}}}


def _store_recording():
    return asyncio.run(recs.store_interview_recording_bytes(
        db=_session_db(), pool=None, requesterEmail=EMAIL, sessionId=IID, data=b"x" * 300,
        filename="rec.webm", contentType="video/webm", account={"id": CID}))


def test_recording_default_legacy_and_flag_on(uploads, monkeypatch):
    assert _store_recording()["objectKey"] == f"users/{CID}/video/{IID}.webm"
    assert uploads[-1]["tags"] == {"retention": "media-30d"}
    monkeypatch.setenv("S3_NEW_LAYOUT", "1")
    assert _store_recording()["objectKey"] == f"dev/candidates/{CID}/interviews/{IID}/recording.webm"


def _transcript():
    return asyncio.run(arts.persist_interview_transcript_to_s3(
        db=_session_db(), pool=None, requesterEmail=EMAIL, sessionId=IID, account={"id": CID}))


def test_transcript_default_legacy_and_flag_on_drops_email(uploads, monkeypatch):
    out = _transcript()
    assert out["objectKey"] == f"users/{CID}/transcript/{IID}.json"
    assert json.loads(uploads[-1]["body"])["candidateEmail"] == EMAIL  # default body unchanged
    monkeypatch.setenv("S3_NEW_LAYOUT", "true")
    out = _transcript()
    assert out["objectKey"] == f"dev/candidates/{CID}/interviews/{IID}/transcript.json"
    body = json.loads(uploads[-1]["body"])
    assert body["candidateId"] == CID and "candidateEmail" not in body
    assert "@" not in uploads[-1]["body"].decode()


def test_report_versions_never_overwrite_when_flag_on(uploads, monkeypatch):
    pdf = base64.b64encode(b"%PDF" + b"0" * 400).decode()
    prev: dict = {}
    monkeypatch.setattr(arts.art_repo, "get_interview_artifact", lambda pool, iid, t, b=None: prev or None)

    def _report():
        return asyncio.run(arts.persist_interview_report_pdf_to_s3(
            db=_session_db(), pool=object(), requesterEmail=EMAIL, sessionId=IID, fileBase64=pdf, account={"id": CID}))

    assert _report()["objectKey"] == f"users/{CID}/report/{IID}.pdf"
    monkeypatch.setenv("S3_NEW_LAYOUT", "true")
    first = _report()["objectKey"]
    assert first == f"dev/candidates/{CID}/interviews/{IID}/report.pdf"
    prev["s3_object_key"] = first
    second = _report()["objectKey"]
    assert second == f"dev/candidates/{CID}/interviews/{IID}/report.v2.pdf"
    prev["s3_object_key"] = second
    assert _report()["objectKey"].endswith("/report.v3.pdf")


@pytest.mark.parametrize(
    "key",
    [f"users/{CID}/resume/resume.pdf", f"dev/candidates/{CID}/resumes/r_1234567/original.pdf"],
)
def test_resume_download_reads_both_layouts(key, monkeypatch):
    monkeypatch.setenv("ENVIRONMENT", "development")
    monkeypatch.delenv("S3_KEY_ENV", raising=False)
    monkeypatch.setattr(resume_storage, "presign_download", lambda k, **kw: {"url": f"https://s3/{k}", "expiresInSeconds": 60})
    out = asyncio.run(resume_storage.resolve_resume_download_from_profile({"resumeStoragePath": key}, None, owner_user_id=CID))
    assert out["url"].endswith(key)
    assert out["filename"].endswith(".pdf")


@pytest.mark.parametrize(
    "key",
    ["dev/candidates/ffffffffffffffff/resumes/r_1234567/original.pdf",
     f"prod/candidates/{CID}/resumes/r_1234567/original.pdf",
     f"dev/candidates/{CID}/interviews/{IID}/recording.webm"],
)
def test_resume_download_refuses_foreign_new_layout_keys(key, monkeypatch):
    monkeypatch.setenv("ENVIRONMENT", "development")
    monkeypatch.delenv("S3_KEY_ENV", raising=False)
    monkeypatch.setattr(resume_storage, "presign_download", lambda k, **kw: {"url": k, "expiresInSeconds": 60})
    with pytest.raises(ValueError):
        asyncio.run(resume_storage.resolve_resume_download_from_profile({"resumeStoragePath": key}, None, owner_user_id=CID))
