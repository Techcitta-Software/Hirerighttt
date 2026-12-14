"""Password hashing compatible with Node authPasswords.mjs (scrypt + legacy sha256)."""

from __future__ import annotations

import asyncio
from concurrent.futures import ThreadPoolExecutor
import hashlib
import hmac
import os
import secrets
import threading
from typing import Any, Callable, TypeVar

T = TypeVar("T")

_SCRYPT_EXECUTOR: ThreadPoolExecutor | None = None
_EXECUTOR_LOCK = threading.Lock()


def _scrypt_max_workers() -> int:
    raw = (os.environ.get("AUTH_SCRYPT_WORKERS") or "").strip()
    if raw:
        try:
            return max(1, min(32, int(raw)))
        except ValueError:
            pass
    return max(2, min(8, os.cpu_count() or 4))


def scrypt_executor() -> ThreadPoolExecutor:
    """Return the bounded executor dedicated to scrypt password hashing/verification."""
    global _SCRYPT_EXECUTOR
    if _SCRYPT_EXECUTOR is None:
        with _EXECUTOR_LOCK:
            if _SCRYPT_EXECUTOR is None:
                _SCRYPT_EXECUTOR = ThreadPoolExecutor(
                    max_workers=_scrypt_max_workers(),
                    thread_name_prefix="auth-scrypt",
                )
    return _SCRYPT_EXECUTOR


async def run_in_scrypt_executor(fn: Callable[..., T], *args: Any) -> T:
    """Run a CPU-bound password operation on the dedicated scrypt executor."""
    loop = asyncio.get_running_loop()
    return await loop.run_in_executor(scrypt_executor(), fn, *args)


async def hash_password_async(password: str) -> str:
    """Hash `password` on the dedicated scrypt executor without starving default asyncio threads."""
    return await run_in_scrypt_executor(hash_password, password)


async def verify_password_async(password: str, stored: str) -> bool:
    """Verify `password` against `stored` on the dedicated scrypt executor."""
    return await run_in_scrypt_executor(verify_password, password, stored)


def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    key = hashlib.scrypt(password.encode("utf-8"), salt=bytes.fromhex(salt), n=2**14, r=8, p=1, dklen=64)
    return f"scrypt${salt}${key.hex()}"


def verify_password(password: str, stored: str) -> bool:
    if not isinstance(stored, str) or not isinstance(password, str) or len(password) > 1024:
        return False
    if stored.startswith("scrypt$"):
        parts = stored.split("$")
        if len(parts) != 3:
            return False
        _, salt, digest = parts
        if len(salt) != 32 or len(digest) != 128:
            return False
        if not all(c in "0123456789abcdef" for c in salt + digest):
            return False
        actual = hashlib.scrypt(
            password.encode("utf-8"),
            salt=bytes.fromhex(salt),
            n=2**14,
            r=8,
            p=1,
            dklen=64,
        )
        expected = bytes.fromhex(digest)
        return hmac.compare_digest(actual, expected)
    # Legacy salt$sha256
    salt, _, digest = stored.partition("$")
    if not salt or len(digest) != 64:
        return False
    actual = hashlib.sha256(f"{salt}:{password}".encode("utf-8")).digest()
    try:
        expected = bytes.fromhex(digest)
    except ValueError:
        return False
    return hmac.compare_digest(actual, expected)
