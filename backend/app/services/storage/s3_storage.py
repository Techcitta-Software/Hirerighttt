from __future__ import annotations

import hashlib
import os
import threading
from typing import Any

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError


def s3_storage_configured() -> bool:
    """A bucket and a region. Credentials come from the standard AWS chain: the ECS task role on AWS (no stored
    keys), or AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY locally."""
    return bool(os.environ.get("S3_BUCKET") and (os.environ.get("AWS_REGION") or os.environ.get("AWS_DEFAULT_REGION")))


def object_storage_configured() -> bool:
    return s3_storage_configured()


# One S3 client per process. Building a client resolves credentials and opens a new TLS connection (0.5-1 s per call
# measured); boto3 clients are thread-safe, so the request handlers (which call these helpers via asyncio.to_thread)
# share it. Timeouts are explicit: botocore's defaults (60 s connect + 60 s read, legacy retries) could hold a request
# for minutes on a stuck connection.
_client_lock = threading.Lock()
_client_cache: dict[str, Any] = {"key": None, "client": None}


def _client_config() -> Config:
    return Config(
        signature_version="s3v4",
        connect_timeout=float(os.environ.get("S3_CONNECT_TIMEOUT_SECONDS") or 3),
        read_timeout=float(os.environ.get("S3_READ_TIMEOUT_SECONDS") or 30),
        retries={"max_attempts": int(os.environ.get("S3_MAX_ATTEMPTS") or 3), "mode": "adaptive"},
        max_pool_connections=int(os.environ.get("S3_MAX_POOL_CONNECTIONS") or 32),
        # Virtual-hosted style on the bucket's REGIONAL endpoint: required for opt-in regions such as ap-south-2
        # (the global endpoint does not serve them, and SigV4 presigned URLs are bound to the region).
        s3={"addressing_style": "virtual"},
    )


def s3_endpoint_url(region: str | None) -> str | None:
    """S3_ENDPOINT_URL when set, else the regional endpoint https://s3.<region>.amazonaws.com (None if no region)."""
    override = (os.environ.get("S3_ENDPOINT_URL") or "").strip()
    if override:
        return override
    r = (region or "").strip()
    if not r:
        return None
    suffix = "amazonaws.com.cn" if r.startswith("cn-") else "amazonaws.com"
    return f"https://s3.{r}.{suffix}"


def _client():
    region = os.environ.get("AWS_REGION") or os.environ.get("AWS_DEFAULT_REGION")
    key_id = os.environ.get("AWS_ACCESS_KEY_ID") or None
    secret = os.environ.get("AWS_SECRET_ACCESS_KEY") or None
    # Rebuild only when the settings change (tests / local .env reloads); credentials are hashed, not stored.
    cache_key = (region, key_id, hashlib.sha256((secret or "").encode()).hexdigest())
    cached = _client_cache["client"]
    if cached is not None and _client_cache["key"] == cache_key:
        return cached
    with _client_lock:
        if _client_cache["client"] is None or _client_cache["key"] != cache_key:
            _client_cache["client"] = boto3.session.Session().client(
                "s3",
                region_name=region,
                endpoint_url=s3_endpoint_url(region),
                aws_access_key_id=key_id,
                aws_secret_access_key=secret,
                config=_client_config(),
            )
            _client_cache["key"] = cache_key
        return _client_cache["client"]


def reset_client_cache() -> None:
    with _client_lock:
        _client_cache["client"] = None
        _client_cache["key"] = None


def s3_env() -> dict[str, Any]:
    region = (os.environ.get("AWS_REGION") or os.environ.get("AWS_DEFAULT_REGION") or "").strip()
    bucket = (os.environ.get("S3_BUCKET") or "").strip()
    presign = int(os.environ.get("S3_PRESIGN_EXPIRES_SECONDS") or 900)
    return {
        "region": region,
        "bucket": bucket,
        "presignSeconds": presign if presign > 0 else 900,
    }


def active_s3_bucket_name() -> str | None:
    bucket = s3_env()["bucket"]
    return bucket or None


def presign_download(
    key: str,
    *,
    disposition: str | None = None,
    content_type: str | None = None,
    expires: int | None = None,
) -> dict[str, Any]:
    bucket = os.environ["S3_BUCKET"]
    exp = s3_env()["presignSeconds"] if expires is None else expires
    params: dict[str, Any] = {"Bucket": bucket, "Key": key}
    if disposition:
        params["ResponseContentDisposition"] = disposition
    if content_type:
        params["ResponseContentType"] = content_type
    url = _client().generate_presigned_url("get_object", Params=params, ExpiresIn=exp)
    return {"url": url, "expiresInSeconds": exp}


def presign_upload(*, key: str, content_type: str, content_length: int | None = None) -> dict[str, Any]:
    """Presigned PUT bound to one exact size (V-09).

    Content-Length is part of the signature, so the browser can only upload exactly the number of bytes the server
    approved (already checked against the size limit). Without it a presigned URL accepted objects of any size."""
    if not content_length or int(content_length) <= 0:
        raise ValueError("content_length is required for a presigned upload")
    bucket = os.environ["S3_BUCKET"]
    exp = min(s3_env()["presignSeconds"], 900)
    url = _client().generate_presigned_url(
        "put_object",
        Params={"Bucket": bucket, "Key": key, "ContentType": content_type, "ContentLength": int(content_length)},
        ExpiresIn=exp,
    )
    return {
        "url": url,
        "expiresInSeconds": exp,
        "method": "PUT",
        "key": key,
        "headers": {"Content-Type": content_type, "Content-Length": str(int(content_length))},
    }


def head_object(key: str) -> dict[str, Any] | None:
    bucket = os.environ.get("S3_BUCKET")
    if not bucket:
        return None
    try:
        return _client().head_object(Bucket=bucket, Key=key)
    except ClientError as err:
        code = err.response.get("Error", {}).get("Code", "")
        if code in ("404", "NoSuchKey", "NotFound"):
            return None
        raise


def delete_object(key: str) -> None:
    bucket = os.environ.get("S3_BUCKET")
    if bucket and key:
        _client().delete_object(Bucket=bucket, Key=key)


_tagging_disabled = {"value": False}


def _is_access_denied(err: BaseException) -> bool:
    code = ""
    if isinstance(err, ClientError):
        code = str(err.response.get("Error", {}).get("Code", ""))
    return code in ("AccessDenied", "AccessDeniedException") or "AccessDenied" in str(err)


def is_tagging_access_denied(err: BaseException) -> bool:
    """True when S3 refused an upload only because the principal may not tag objects (s3:PutObjectTagging).

    boto3's managed transfer wraps the ClientError in S3UploadFailedError, so the message is checked as well."""
    return _is_access_denied(err) and "tagging" in str(err).lower()


def _note_tagging_denied() -> None:
    """Remember for this process that tagging is not allowed (no extra failing request per upload). Logged once, as
    an ERROR on production-like deployments (the lifecycle safety net depends on the tag; design 2.4)."""
    if not _tagging_disabled["value"]:
        _tagging_disabled["value"] = True
        import logging

        env = (os.environ.get("ENVIRONMENT") or os.environ.get("NODE_ENV") or "").strip().lower()
        level = logging.ERROR if env in ("production", "staging") else logging.WARNING
        logging.getLogger("hireright.storage").log(
            level,
            "S3 denied s3:PutObjectTagging; uploads continue without object tags. Grant s3:PutObjectTagging to the "
            "app principal so the retention lifecycle rule can apply.",
        )


def _put_with_optional_tags(send, extra: dict[str, Any], rewind=None) -> None:
    """Send once with tags; on ANY AccessDenied while tags were attached, retry once untagged.

    S3 often answers a missing s3:PutObjectTagging with a bare "Access Denied" (no mention of tagging), so the retry
    is not limited to messages that name tagging. If the untagged retry succeeds, tagging was the cause and is
    disabled for the process; if it fails too, that (real) error is raised. Tagging can never break an upload."""
    try:
        send(extra)
        return
    except Exception as err:
        if "Tagging" not in extra or not _is_access_denied(err):
            raise
    untagged = {k: v for k, v in extra.items() if k != "Tagging"}
    if rewind is not None:
        rewind()
    send(untagged)
    _note_tagging_denied()


def _guard_bucket_and_key(key: str) -> tuple[str, str]:
    from app.services.storage.s3_key_layout import assert_writable_object_key

    bucket = os.environ["S3_BUCKET"]
    expected = (os.environ.get("S3_EXPECTED_BUCKET") or "").strip()
    if expected and expected != bucket:
        raise RuntimeError(f'S3_BUCKET="{bucket}" does not match S3_EXPECTED_BUCKET="{expected}". Fix repo-root .env.')
    return bucket, assert_writable_object_key(key)


class _NoCloseFileProxy:
    """Prevents s3transfer/urllib3 from closing a SpooledTemporaryFile before _put_with_optional_tags retries."""

    def __init__(self, inner: Any) -> None:
        self._inner = inner

    def close(self) -> None:
        return None

    def __getattr__(self, name: str) -> Any:
        return getattr(self._inner, name)


def upload_fileobj(*, key: str, fileobj: Any, content_type: str, tags: dict[str, str] | None = None) -> dict[str, str]:
    """Stream a (spooled) file to S3 without reading it into memory first (multipart for large files)."""
    bucket, safe_key = _guard_bucket_and_key(key)
    extra: dict[str, Any] = {"ContentType": content_type, "ServerSideEncryption": "AES256"}
    if tags and not _tagging_disabled["value"]:
        extra["Tagging"] = "&".join(f"{k}={v}" for k, v in tags.items())
    start_pos = fileobj.tell() if hasattr(fileobj, "tell") else None
    proxy = _NoCloseFileProxy(fileobj)

    def _rewind() -> None:
        if start_pos is not None and hasattr(fileobj, "seek"):
            fileobj.seek(start_pos)

    _put_with_optional_tags(
        lambda args: _client().upload_fileobj(proxy, bucket, safe_key, ExtraArgs=args), extra, rewind=_rewind
    )
    return {"bucket": bucket, "key": safe_key}


def upload_object(*, key: str, body: bytes, content_type: str, tags: dict[str, str] | None = None) -> dict[str, str]:
    bucket, safe_key = _guard_bucket_and_key(key)
    params: dict[str, Any] = {
        "Bucket": bucket,
        "Key": safe_key,
        "Body": body,
        "ContentType": content_type,
        "ServerSideEncryption": "AES256",
    }
    if tags and not _tagging_disabled["value"]:
        params["Tagging"] = "&".join(f"{k}={v}" for k, v in tags.items())
    _put_with_optional_tags(lambda args: _client().put_object(**args), params)
    return {"bucket": bucket, "key": safe_key}


def check_bucket_access(timeout_seconds: float = 5.0, client: Any = None) -> dict[str, Any]:
    """HeadBucket the configured bucket. The result holds no secrets:
    {"ok", "bucket", "region", "status", "code", "bucketRegion"}. Never raises."""
    region = (os.environ.get("AWS_REGION") or os.environ.get("AWS_DEFAULT_REGION") or "").strip()
    bucket = (os.environ.get("S3_BUCKET") or "").strip()
    out: dict[str, Any] = {
        "ok": False, "bucket": bucket, "region": region, "status": None, "code": None, "bucketRegion": None,
    }
    if not bucket or not region:
        out["code"] = "NotConfigured"
        return out
    try:
        if client is None:
            client = boto3.session.Session().client(
                "s3",
                region_name=region,
                endpoint_url=s3_endpoint_url(region),
                aws_access_key_id=os.environ.get("AWS_ACCESS_KEY_ID") or None,
                aws_secret_access_key=os.environ.get("AWS_SECRET_ACCESS_KEY") or None,
                config=Config(
                    signature_version="s3v4",
                    connect_timeout=timeout_seconds,
                    read_timeout=timeout_seconds,
                    retries={"max_attempts": 1},
                    s3={"addressing_style": "virtual"},
                ),
            )
        resp = client.head_bucket(Bucket=bucket)
        headers = (resp.get("ResponseMetadata") or {}).get("HTTPHeaders") or {}
        out.update(ok=True, status=200, bucketRegion=headers.get("x-amz-bucket-region") or resp.get("BucketRegion"))
    except ClientError as err:
        meta = err.response.get("ResponseMetadata") or {}
        headers = meta.get("HTTPHeaders") or {}
        out.update(
            status=meta.get("HTTPStatusCode"),
            code=str(err.response.get("Error", {}).get("Code") or ""),
            bucketRegion=headers.get("x-amz-bucket-region"),
        )
    except Exception as err:  # network / credentials: the exception type only, never its text
        out["code"] = type(err).__name__
    if not out["ok"] and out["status"] == 403 and client is not None:
        # The least-privilege policy (infra-s3/policy-*.json) scopes s3:ListBucket to the env prefix, which makes a
        # bare HeadBucket 403. A one-key listing of this process's own prefix tells "scoped" from "no access".
        from app.services.storage.keys import new_layout_enabled, resolve_key_env

        try:
            prefix = f"{resolve_key_env()}/" if new_layout_enabled() else "users/"
            client.list_objects_v2(Bucket=bucket, Prefix=prefix, MaxKeys=1)
            out.update(ok=True, code="HeadBucketDeniedScopedListOk")
        except Exception:
            pass
    return out


def log_storage_startup_check(client: Any = None, *, check_env: bool = True, check_bucket: bool = True) -> dict[str, Any]:
    """Startup diagnostics (design 1.1 / 2.3). HeadBucket the configured bucket and validate S3_KEY_ENV against it.

    A failure is logged as a WARNING with the bucket name, region, HTTP status / error code and, when S3 reveals it,
    the bucket's real region; never credentials. Raises SystemExit only when S3_KEY_ENV is set explicitly (or
    S3_NEW_LAYOUT is on) and the key env contradicts the bucket name; otherwise the app starts as before."""
    import logging

    from app.services.storage import keys

    log = logging.getLogger("hireright.storage")
    problems = keys.storage_env_problems() if check_env else []
    if problems:
        for p in problems:
            log.warning("S3 env check: %s", p)
        enforce = bool((os.environ.get("S3_KEY_ENV") or "").strip()) or keys.new_layout_enabled()
        if enforce and s3_storage_configured():
            raise SystemExit("S3 configuration error: " + " ".join(problems))
    if not s3_storage_configured():
        return {"ok": False, "code": "NotConfigured"}
    if not check_bucket:
        return {"ok": True, "code": "Skipped"}
    result = check_bucket_access(client=client)
    if not result["ok"]:
        hint = ""
        if result.get("bucketRegion") and result["bucketRegion"] != result["region"]:
            hint = f" The bucket is in {result['bucketRegion']}: set AWS_REGION={result['bucketRegion']}."
        elif result.get("status") == 403:
            hint = (
                " These credentials may not access this bucket (grant s3:ListBucket on it, plus object access; see "
                "infra-s3 policy)."
            )
        elif result.get("status") == 404:
            hint = " The bucket does not exist."
        log.warning(
            "S3 HeadBucket failed for bucket=%s region=%s status=%s code=%s.%s Uploads and downloads may fail.",
            result["bucket"], result["region"], result.get("status"), result.get("code"), hint,
        )
    else:
        log.info("S3 bucket reachable: bucket=%s region=%s", result["bucket"], result["region"])
    return result
