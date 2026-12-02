"""Startup S3 diagnostics (design 1.1 drift) and the regional endpoint for opt-in regions (ap-south-2)."""

from __future__ import annotations

import logging

import pytest
from botocore.exceptions import ClientError

from app.services.storage import s3_storage

SECRET = "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY"


@pytest.fixture
def s3_env(monkeypatch):
    monkeypatch.setenv("S3_BUCKET", "hirerighttt-tesss")
    monkeypatch.setenv("AWS_REGION", "ap-south-2")
    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "AKIAEXAMPLEEXAMPLE12")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", SECRET)
    monkeypatch.delenv("S3_KEY_ENV", raising=False)
    monkeypatch.delenv("S3_NEW_LAYOUT", raising=False)
    monkeypatch.delenv("S3_ENDPOINT_URL", raising=False)
    monkeypatch.delenv("S3_ALLOW_SHARED_BUCKET", raising=False)
    monkeypatch.setenv("ENVIRONMENT", "development")
    s3_storage.reset_client_cache()
    yield
    s3_storage.reset_client_cache()


class _HeadBucket:
    def __init__(self, status: int, code: str, region: str | None = None):
        self.status, self.code, self.region = status, code, region

    def head_bucket(self, Bucket):
        headers = {"x-amz-bucket-region": self.region} if self.region else {}
        raise ClientError(
            {"Error": {"Code": self.code, "Message": "Forbidden"},
             "ResponseMetadata": {"HTTPStatusCode": self.status, "HTTPHeaders": headers}},
            "HeadBucket",
        )


def test_headbucket_403_logs_a_warning_without_secrets(s3_env, caplog):
    with caplog.at_level(logging.INFO, logger="hireright.storage"):
        out = s3_storage.log_storage_startup_check(client=_HeadBucket(403, "403", "ap-south-2"))
    assert out["ok"] is False and out["status"] == 403
    text = "\n".join(r.getMessage() for r in caplog.records)
    assert "HeadBucket failed" in text and "hirerighttt-tesss" in text and "ap-south-2" in text
    assert SECRET not in text and "AKIAEXAMPLE" not in text


def test_headbucket_403_but_scoped_listing_ok_is_healthy(s3_env):
    class _Scoped(_HeadBucket):
        def __init__(self):
            super().__init__(403, "403", "ap-south-2")
            self.prefixes = []

        def list_objects_v2(self, Bucket, Prefix, MaxKeys):
            self.prefixes.append(Prefix)
            return {"KeyCount": 0}

    c = _Scoped()
    out = s3_storage.check_bucket_access(client=c)
    assert out["ok"] is True and out["code"] == "HeadBucketDeniedScopedListOk" and c.prefixes == ["users/"]


def test_headbucket_region_mismatch_hint(s3_env, monkeypatch, caplog):
    monkeypatch.setenv("AWS_REGION", "us-east-1")
    with caplog.at_level(logging.WARNING, logger="hireright.storage"):
        s3_storage.log_storage_startup_check(client=_HeadBucket(301, "301", "ap-south-2"))
    assert any("set AWS_REGION=ap-south-2" in r.getMessage() for r in caplog.records)


def test_headbucket_ok(s3_env):
    class _Ok:
        def head_bucket(self, Bucket):
            return {"ResponseMetadata": {"HTTPHeaders": {"x-amz-bucket-region": "ap-south-2"}}}

    assert s3_storage.log_storage_startup_check(client=_Ok())["ok"] is True


def test_derived_env_mismatch_only_warns_but_explicit_key_env_refuses(s3_env, monkeypatch, caplog):
    monkeypatch.setenv("ENVIRONMENT", "production")  # derived key env prod, bucket without "prod": warn only
    with caplog.at_level(logging.WARNING, logger="hireright.storage"):
        s3_storage.log_storage_startup_check(check_bucket=False)
    assert any("does not contain 'prod'" in r.getMessage() for r in caplog.records)
    monkeypatch.setenv("S3_KEY_ENV", "prod")
    with pytest.raises(SystemExit):
        s3_storage.log_storage_startup_check(check_bucket=False)


def test_not_configured_is_silent(monkeypatch):
    monkeypatch.setenv("S3_BUCKET", "")
    assert s3_storage.log_storage_startup_check()["code"] == "NotConfigured"


def test_client_uses_regional_sigv4_endpoint_for_opt_in_region(s3_env):
    client = s3_storage._client()
    assert client.meta.endpoint_url == "https://s3.ap-south-2.amazonaws.com"
    url = s3_storage.presign_download("users/u1/resume/resume.pdf")["url"]
    assert url.startswith("https://hirerighttt-tesss.s3.ap-south-2.amazonaws.com/")
    assert "X-Amz-Algorithm=AWS4-HMAC-SHA256" in url and "ap-south-2%2Fs3%2Faws4_request" in url


def test_endpoint_override(monkeypatch):
    monkeypatch.setenv("S3_ENDPOINT_URL", "http://localhost:9000")
    assert s3_storage.s3_endpoint_url("ap-south-2") == "http://localhost:9000"
    monkeypatch.delenv("S3_ENDPOINT_URL")
    assert s3_storage.s3_endpoint_url("") is None
