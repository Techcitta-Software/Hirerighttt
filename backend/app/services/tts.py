"""Interviewer voice: neural text-to-speech from Gemini, streamed so the first words play in about a second.

Output is raw 16-bit little-endian PCM, mono, 24 kHz, sent as it is generated. The browser plays it as it arrives
and falls back to the device's own voice if this is unavailable (no key, quota used up, network error).

Configure in the repo-root .env (all optional):

    TTS_MODEL=gemini-3.8-flash-lite-tts      primary speech model
    TTS_FALLBACK_MODELS=gemini-3.8-flash-tts  tried when the primary fails
    TTS_VOICE=Erinome                         one of ALLOWED_VOICES ("Clear")
    TTS_ENABLED=false                         turn the neural voice off entirely

No style instruction is added in front of the text: the speech models read such an instruction aloud.
Keys come from the same list as every other Gemini call (see gemini_client.gemini_keys).
"""

from __future__ import annotations

import asyncio
import base64
import hashlib
import json
import logging
import os
import tempfile
import threading
import time
import weakref
from pathlib import Path
from typing import Any, AsyncIterator

from app.services.gemini_client import (
    API_ROOT,
    _health as _gemini_health,
    gemini_keys,
    shared_http_client,
)

logger = logging.getLogger("hireright.tts")

SAMPLE_RATE = 24_000
MAX_CHARS = 700
DEFAULT_MODEL = "gemini-3.8-flash-lite-tts"
DEFAULT_FALLBACK_MODELS = ("gemini-3.8-flash-tts",)
DEFAULT_VOICE = "Erinome"

# Gemini prebuilt voices. Erinome is the clear, even one; Sulafat and Achird are warmer alternatives.
ALLOWED_VOICES = frozenset(
    {
        "Erinome", "Sulafat", "Achird", "Kore", "Charon", "Zephyr", "Vindemiatrix", "Achernar", "Algieba",
        "Despina", "Leda", "Aoede", "Callirrhoe", "Puck", "Fenrir", "Orus", "Umbriel", "Gacrux", "Pulcherrima",
    }
)

KEY_COOLDOWN_SECONDS = 60
_cache_lock = threading.RLock()
_key_until: dict[int, float] = {}
_model_until: dict[str, float] = {}
_inflight_synthesis: "weakref.WeakKeyDictionary[asyncio.AbstractEventLoop, dict[tuple[str, str], asyncio.Future[bytes]]]" = (
    weakref.WeakKeyDictionary()
)


_tts_gates: dict[int, asyncio.Semaphore] = {}


def _tts_gate() -> asyncio.Semaphore:
    loop_id = id(asyncio.get_running_loop())
    gate = _tts_gates.get(loop_id)
    if gate is None:
        gate = _tts_gates[loop_id] = asyncio.Semaphore(min(64, 8 * max(1, len(gemini_keys()))))
    return gate


def _loop_inflight() -> dict[tuple[str, str], asyncio.Future[bytes]]:
    """Return the per-event-loop single-flight synthesis map."""
    loop = asyncio.get_running_loop()
    bucket = _inflight_synthesis.get(loop)
    if bucket is None:
        bucket = _inflight_synthesis[loop] = {}
    return bucket


class TtsUnavailable(Exception):
    """Raised when no key/model could start speaking; the caller answers 503 and the browser uses its own voice."""


# ---------------------------------------------------------------------------------------------------------------
# Shared cache for short lines. The acknowledgements ("Got it.", "Okay, let's move on."), the no-answer warning and
# other fixed lines are the same for every candidate: they are generated once per voice instead of once per interview
# (about 5 of the ~15 voice requests an interview makes). Bounded by entries and bytes; least recently used goes first.
# ---------------------------------------------------------------------------------------------------------------
from collections import OrderedDict  # noqa: E402

CACHEABLE_MAX_CHARS = 320
_CACHE_MAX_ENTRIES = 512
_CACHE_MAX_BYTES = 64 * 1024 * 1024
_speech_cache: "OrderedDict[tuple[str, str], bytes]" = OrderedDict()
_speech_cache_bytes = 0

TTS_CACHE_DIR = os.path.join(tempfile.gettempdir(), "hireright_tts_cache")

STATIC_WARM_LINES = (
    "Thank you.",
    "Got it.",
    "Okay, thanks.",
    "Okay, let’s move on.",
)


def cacheable(text: str) -> bool:
    return 0 < len(text) <= CACHEABLE_MAX_CHARS


def _shared_cache_enabled() -> bool:
    return os.environ.get("TTS_SHARED_CACHE", "true").strip().lower() not in {"0", "false", "no", "off"}


def _shared_cache_dir() -> Path | None:
    if not _shared_cache_enabled():
        return None
    configured = (os.environ.get("TTS_CACHE_DIR") or "").strip()
    return Path(configured) if configured else Path(TTS_CACHE_DIR)


def _shared_cache_digest(voice: str, text: str) -> str:
    return hashlib.sha256(f"{voice}\n{text}".encode("utf-8")).hexdigest()


def _remember_memory(voice: str, text: str, audio: bytes) -> None:
    global _speech_cache_bytes
    if not audio or not cacheable(text) or len(audio) > _CACHE_MAX_BYTES // 8:
        return
    key = (voice, text)
    with _cache_lock:
        old = _speech_cache.pop(key, None)
        if old is not None:
            _speech_cache_bytes -= len(old)
        _speech_cache[key] = audio
        _speech_cache_bytes += len(audio)
        while _speech_cache and (len(_speech_cache) > _CACHE_MAX_ENTRIES or _speech_cache_bytes > _CACHE_MAX_BYTES):
            _, dropped = _speech_cache.popitem(last=False)
            _speech_cache_bytes -= len(dropped)


def cached_speech(voice: str, text: str) -> bytes | None:
    key = (voice, text)
    with _cache_lock:
        audio = _speech_cache.get(key)
        if audio is not None:
            _speech_cache.move_to_end(key)
            return audio
    if not cacheable(text):
        return None
    cache_dir = _shared_cache_dir()
    if cache_dir is None:
        return None
    target = cache_dir / f"{_shared_cache_digest(voice, text)}.wav"
    try:
        disk_audio = target.read_bytes()
    except OSError:
        return None
    if not disk_audio:
        return None
    _remember_memory(voice, text, disk_audio)
    return disk_audio


def remember_speech(voice: str, text: str, audio: bytes) -> None:
    if not audio or not cacheable(text) or len(audio) > _CACHE_MAX_BYTES // 8:
        return
    _remember_memory(voice, text, audio)
    cache_dir = _shared_cache_dir()
    if cache_dir is None:
        return
    digest = _shared_cache_digest(voice, text)
    target = cache_dir / f"{digest}.wav"
    tmp = cache_dir / f"{digest}.wav.tmp.{os.getpid()}"
    try:
        cache_dir.mkdir(parents=True, exist_ok=True)
        tmp.write_bytes(audio)
        os.replace(tmp, target)
    except OSError:
        try:
            tmp.unlink(missing_ok=True)
        except OSError:
            pass


def clear_speech_cache(*, clear_memory_only: bool = False) -> None:
    global _speech_cache_bytes
    with _cache_lock:
        _speech_cache.clear()
        _speech_cache_bytes = 0
    if clear_memory_only or not _shared_cache_enabled():
        return
    cache_dir = _shared_cache_dir()
    if not os.path.isdir(cache_dir):
        return
    try:
        for name in os.listdir(cache_dir):
            if name.endswith(".wav"):
                os.unlink(os.path.join(cache_dir, name))
    except OSError:
        pass


def tts_enabled() -> bool:
    return os.environ.get("TTS_ENABLED", "true").strip().lower() not in {"0", "false", "no", "off"} and bool(gemini_keys())


def clean_text(text: Any) -> str:
    t = " ".join(str(text or "").split())
    return t[:MAX_CHARS].rstrip()


def resolve_voice(requested: Any = None) -> str:
    for candidate in (requested, os.environ.get("TTS_VOICE")):
        v = str(candidate or "").strip()
        if v in ALLOWED_VOICES:
            return v
    return DEFAULT_VOICE


def _models() -> list[str]:
    primary = (os.environ.get("TTS_MODEL") or DEFAULT_MODEL).strip()
    extra = [m.strip() for m in (os.environ.get("TTS_FALLBACK_MODELS") or "").split(",") if m.strip()] or list(DEFAULT_FALLBACK_MODELS)
    out: list[str] = []
    for m in [primary, *extra]:
        if m and m not in out:
            out.append(m)
    return out


def _pcm_from_event(line: str) -> bytes:
    """One SSE `data:` line -> the PCM bytes it carries (empty when it carries none)."""
    if not line.startswith("data:"):
        return b""
    try:
        payload = json.loads(line[5:].strip())
    except ValueError:
        return b""
    out = b""
    for cand in payload.get("candidates") or []:
        for part in (cand.get("content") or {}).get("parts") or []:
            data = (part.get("inlineData") or {}).get("data")
            if data:
                out += base64.b64decode(data)
    return out


async def open_speech(text: str, voice: str | None = None, *, client: Any = None) -> tuple[bytes, AsyncIterator[bytes], Any]:
    """Start speaking `text`. Returns (first_audio, rest_of_audio, closer).

    Tries each (model, key) that is not cooling down until one produces audio. Raises TtsUnavailable otherwise.
    Call `await closer()` when finished (the response stream is held open until then).
    """
    import httpx

    prepared = clean_text(text)
    if not prepared:
        raise TtsUnavailable("empty text")
    keys = gemini_keys()
    if not keys:
        raise TtsUnavailable("no key")
    chosen = resolve_voice(voice)
    body = {
        "contents": [{"parts": [{"text": prepared}]}],
        "generationConfig": {
            "responseModalities": ["AUDIO"],
            "speechConfig": {"voiceConfig": {"prebuiltVoiceConfig": {"voiceName": chosen}}},
        },
    }
    now = time.time()
    combos = [(m, i) for m in _models() for i in range(len(keys))]
    with _cache_lock:
        ready = [
            (m, i)
            for (m, i) in combos
            if _key_until.get(i, 0) <= now
            and _model_until.get(m, 0) <= now
            and _gemini_health.key_until.get(i, 0) <= now
            and _gemini_health.rate_until.get((i, m), 0) <= now
            and _gemini_health.model_until.get(m, 0) <= now
        ]
    order = ready or combos

    http = client or shared_http_client()  # keep-alive: no new TLS handshake per sentence
    timeout = httpx.Timeout(20.0, connect=5.0)
    last_error = "no attempt"
    for model, idx in order:
        response = None
        try:
            request = http.build_request(
                "POST",
                f"{API_ROOT}/{model}:streamGenerateContent",
                params={"alt": "sse"},
                headers={"x-goog-api-key": keys[idx]},
                json=body,
                **({"timeout": timeout} if client is None else {}),
            )
            async with _tts_gate():
                response = await http.send(request, stream=True)
                if response.status_code != 200:
                    stamp = time.time()
                    if response.status_code == 429:
                        with _cache_lock:
                            _key_until[idx] = stamp + KEY_COOLDOWN_SECONDS
                        _gemini_health.rate_until[(idx, model)] = stamp + KEY_COOLDOWN_SECONDS
                    elif response.status_code in (401, 403):
                        with _cache_lock:
                            _key_until[idx] = stamp + 15 * 60
                    elif response.status_code == 404:
                        with _cache_lock:
                            _model_until[model] = stamp + 30 * 60
                    last_error = f"{model}: HTTP {response.status_code}"
                    await response.aclose()
                    continue

                lines = response.aiter_lines()
                first = b""
                async for line in lines:
                    first = _pcm_from_event(line)
                    if first:
                        break
            if not first:
                last_error = f"{model}: no audio"
                await response.aclose()
                continue

            async def rest(lines=lines) -> AsyncIterator[bytes]:
                async for line in lines:
                    chunk = _pcm_from_event(line)
                    if chunk:
                        yield chunk

            async def closer(response=response) -> None:
                await response.aclose()  # returns the connection to the shared pool

            return first, rest(), closer
        except Exception as exc:  # network error, timeout, bad JSON: try the next combination
            last_error = f"{model}: {type(exc).__name__}"
            if response is not None:
                try:
                    await response.aclose()
                except Exception:
                    pass
    logger.warning("Neural voice unavailable (%s)", last_error)
    raise TtsUnavailable(last_error)


async def synthesize_speech(text: str, voice: str | None = None, *, client: Any = None) -> bytes:
    """Buffer and cache a full TTS clip, deduplicating concurrent cold-cache requests per (voice, text)."""
    prepared = clean_text(text)
    if not prepared:
        raise TtsUnavailable("empty text")
    chosen = resolve_voice(voice)
    if cacheable(prepared):
        hit = await asyncio.to_thread(cached_speech, chosen, prepared)
        if hit is not None:
            return hit
        bucket = _loop_inflight()
        key = (chosen, prepared)
        pending = bucket.get(key)
        if pending is not None:
            return await pending
        fut = asyncio.get_running_loop().create_future()
        bucket[key] = fut
        try:
            first, rest, close = await open_speech(prepared, chosen, client=client)
            buf = [first]
            try:
                async for chunk in rest:
                    buf.append(chunk)
            finally:
                await close()
            joined = b"".join(buf)
            await asyncio.to_thread(remember_speech, chosen, prepared, joined)
            if not fut.done():
                fut.set_result(joined)
            return joined
        except Exception as exc:
            if not fut.done():
                fut.set_exception(exc)
                fut.exception()
            raise
        finally:
            if bucket.get(key) is fut:
                bucket.pop(key, None)

    first, rest, close = await open_speech(prepared, chosen, client=client)
    buf = [first]
    try:
        async for chunk in rest:
            buf.append(chunk)
    finally:
        await close()
    return b"".join(buf)
