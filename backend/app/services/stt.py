"""Candidate speech-to-text: Deepgram Nova-3 primary with Gemini multimodal failover.

When `DEEPGRAM_API_KEY` is set (and `STT_STREAM_PROVIDER` is not forced to `gemini`), both streaming WebSocket
transcription (`streaming_stt.py`) and batch REST transcription (`/api/interview/stt`) use Deepgram Nova-3
(`model=nova-3`, `language=en-IN` default, `smart_format=true`, skill `keyterm` biasing, silence gate, and
confidence filtering for zero-hallucination verbatim capture).

Configure in the repo-root .env:

    STT_STREAM_PROVIDER=deepgram                 deepgram (default) | gemini
    DEEPGRAM_API_KEY=...                         Deepgram API key for Nova-3 STT
    DEEPGRAM_STT_MODEL=nova-3                    Deepgram model (default: nova-3)
    DEEPGRAM_LANGUAGE=en-IN                      language/dialect hint (default: en-IN)
    STT_MODEL=gemini-3.5-flash-lite              fallback Gemini REST STT model
    STT_FALLBACK_MODELS=gemini-flash-lite-latest fallback Gemini model(s)
    STT_ENABLED=false                            turn server-side STT off (falls back to on-device / browser STT)
"""

from __future__ import annotations

from array import array
import asyncio
import base64
import json
import logging
import math
import os
import re
import struct
import time
import weakref
from dataclasses import dataclass
from typing import Any
from urllib.parse import urlencode

from app.services import gemini_client

logger = logging.getLogger("hireright.stt")

MAX_AUDIO_BYTES = 7_500_000
DEFAULT_STT_TIMEOUT_S = 10.0
DEFAULT_STT_BUDGET_S = 18.0
DEFAULT_STT_MODEL = "gemini-3.5-flash-lite"
DEFAULT_STT_FALLBACK_MODELS = ("gemini-flash-lite-latest",)
DEFAULT_DEEPGRAM_MODEL = "nova-3"
DEFAULT_DEEPGRAM_LANGUAGE = "en-IN"
DEEPGRAM_REST_URL = "https://api.deepgram.com/v1/listen"
DEEPGRAM_MIN_CONFIDENCE = 0.30
DEEPGRAM_MAX_CONCURRENCY = 32
DEEPGRAM_COOLDOWN_SECONDS = 15.0
_OFFLOAD_THRESHOLD_BYTES = 64_000
_deepgram_gates: "weakref.WeakKeyDictionary[asyncio.AbstractEventLoop, asyncio.Semaphore]" = (
    weakref.WeakKeyDictionary()
)
_deepgram_down_until: float = 0.0
_SILENCE_MIN_SAMPLES = 800
_SILENCE_RMS_THRESHOLD = 0.0045
_SILENCE_PEAK_THRESHOLD = 0.015

_MIME_ALIASES = {
    "audio/x-wav": "audio/wav",
    "audio/wave": "audio/wav",
    "audio/vnd.wave": "audio/wav",
    "audio/mp3": "audio/mpeg",
    "audio/m4a": "audio/mp4",
    "audio/x-m4a": "audio/mp4",
}

ALLOWED_AUDIO_MIME_TYPES = frozenset(
    {
        "audio/wav",
        "audio/webm",
        "audio/ogg",
        "audio/mp4",
        "audio/mpeg",
        "audio/aac",
        "audio/flac",
    }
)

_SILENCE_PLACEHOLDER_RE = re.compile(
    r"^(?:"
    r"(?:\[|\()?\s*(?:silence|silent|inaudible|no\s+speech(?:\s+detected)?|background\s+noise|noise|music|applause|laughter|sigh|cough|breath(?:ing)?|static|buzzing|blank[_\s]+audio|unintelligible|none|n/?a)\s*(?:\]|\))?"
    r"|(?:\d{1,2}:)?\d{2}(?::\d{2})?(?:\.\d+)?"
    r")[.!…]*$",
    re.IGNORECASE,
)

_NOISE_HALLUCINATION_RE = re.compile(
    r"^(?:"
    r"thanks?\s+for\s+watching"
    r"|please\s+subscribe(?:\s+to\s+my\s+channel)?"
    r"|subtitles?\s+by\s+.*"
    r"|captions?\s+by\s+.*"
    r"|amara\.org"
    r"|transcribed\s+by\s+.*"
    r"|you+"
    r"|uh+|um+|hmm+|hm+|mhm+"
    r")[.!…,\s]*$",
    re.IGNORECASE,
)

_SYSTEM_PROMPT = (
    "You are a strict verbatim speech-to-text transcription engine for a live job interview. "
    "Transcribe ONLY clear audible spoken English words in the audio with natural punctuation. "
    "Never copy, infer, or invent words from noise, breathing, room hum, or spelling hints unless those exact words are clearly spoken aloud. "
    "Never answer a question, explain, summarize, add timestamps like 00:00, or add speaker labels. "
    'Return ONLY valid JSON of the form {"text": "..."}. '
    'If the audio contains only silence, breathing, hum, indistinct murmur, or non-speech noise, return {"text": ""}.'
)


class SttUnavailable(Exception):
    """Raised when Gemini STT is disabled or every key/model failed; client falls back to local/browser STT."""


@dataclass(frozen=True)
class SttResult:
    text: str
    model: str
    latency_ms: int
    provider: str = "gemini"


def deepgram_configured() -> bool:
    return bool((os.environ.get("DEEPGRAM_API_KEY") or "").strip())


def deepgram_model_name() -> str:
    return (os.environ.get("DEEPGRAM_STT_MODEL") or DEFAULT_DEEPGRAM_MODEL).strip() or DEFAULT_DEEPGRAM_MODEL


def deepgram_language() -> str:
    return (os.environ.get("DEEPGRAM_LANGUAGE") or DEFAULT_DEEPGRAM_LANGUAGE).strip() or DEFAULT_DEEPGRAM_LANGUAGE


def deepgram_active() -> bool:
    """True when Deepgram is configured and not explicitly disabled via `STT_STREAM_PROVIDER=gemini`."""
    if not deepgram_configured():
        return False
    provider = (os.environ.get("STT_STREAM_PROVIDER") or "").strip().lower()
    return provider not in {"gemini", "gemini-live"}


def active_stt_provider() -> str:
    return "deepgram" if deepgram_active() else "gemini"


def stt_enabled() -> bool:
    if os.environ.get("STT_ENABLED", "true").strip().lower() in {"0", "false", "no", "off"}:
        return False
    return deepgram_active() or gemini_client.gemini_configured()


def stt_models() -> list[str]:
    """Ordered STT model chain: `gemini-3.5-flash-lite` primary, `gemini-flash-lite-latest` fallback."""
    primary = (os.environ.get("STT_MODEL") or DEFAULT_STT_MODEL).strip()
    raw_fallbacks = os.environ.get("STT_FALLBACK_MODELS")
    fallbacks = (
        [m.strip() for m in re.split(r"[,\s]+", raw_fallbacks or "") if m.strip()]
        if raw_fallbacks is not None
        else list(DEFAULT_STT_FALLBACK_MODELS)
    )
    out: list[str] = []
    for m in (primary, *fallbacks):
        if m and m not in out:
            out.append(m)
    return out


def _wav_is_silent(audio_bytes: bytes, mime_type: str) -> bool:
    """Return True when a RIFF/WAVE 16-bit PCM clip has >=50 ms audio and pure silence/hum below speech floor."""
    if mime_type != "audio/wav" or len(audio_bytes) < 44:
        return False
    if audio_bytes[:4] != b"RIFF" or audio_bytes[8:12] != b"WAVE":
        return False
    offset = 12
    audio_format = 0
    bits_per_sample = 0
    data_chunk: bytes | None = None
    limit = len(audio_bytes)
    while offset + 8 <= limit:
        chunk_id = audio_bytes[offset : offset + 4]
        chunk_size = struct.unpack_from("<I", audio_bytes, offset + 4)[0]
        body_start = offset + 8
        body_end = min(limit, body_start + chunk_size)
        if chunk_id == b"fmt " and body_end - body_start >= 16:
            audio_format = struct.unpack_from("<H", audio_bytes, body_start)[0]
            bits_per_sample = struct.unpack_from("<H", audio_bytes, body_start + 14)[0]
        elif chunk_id == b"data":
            data_chunk = audio_bytes[body_start:body_end]
            break
        step = chunk_size + (chunk_size & 1)
        next_offset = body_start + step
        if next_offset <= offset:
            break
        offset = next_offset
    if audio_format != 1 or bits_per_sample != 16 or not data_chunk:
        return False
    even_len = len(data_chunk) & ~1
    sample_count = even_len // 2
    if sample_count < _SILENCE_MIN_SAMPLES:
        return False
    samples = array("h")
    samples.frombytes(data_chunk[:even_len])
    sum_sq = 0
    peak = 0
    for s in samples:
        a = -s if s < 0 else s
        if a > peak:
            peak = a
        sum_sq += s * s
    rms = math.sqrt(sum_sq / sample_count) / 32768.0
    return (peak / 32768.0) < _SILENCE_PEAK_THRESHOLD or rms < _SILENCE_RMS_THRESHOLD


def normalize_mime_type(raw: Any) -> str:
    base = str(raw or "").split(";", 1)[0].strip().lower()
    base = _MIME_ALIASES.get(base, base)
    return base


def _clean_skills(raw_skills: Any) -> list[str]:
    if not raw_skills:
        return []
    if isinstance(raw_skills, str):
        try:
            parsed = json.loads(raw_skills)
            items = parsed if isinstance(parsed, list) else raw_skills.split(",")
        except ValueError:
            items = raw_skills.split(",")
    elif isinstance(raw_skills, (list, tuple)):
        items = list(raw_skills)
    else:
        return []
    out: list[str] = []
    seen: set[str] = set()
    for item in items:
        s = " ".join(str(item or "").split())[:60]
        if s and s.lower() not in seen:
            seen.add(s.lower())
            out.append(s)
        if len(out) >= 20:
            break
    return out


def build_stt_context_prompt(*, role: str = "", question: str = "", skills: Any = None) -> str:
    """Build a short non-leading prompt that improves technical term spelling without tempting the LLM to answer."""
    lines = [
        'Transcribe ONLY audible spoken English words in this audio as JSON {"text": "..."}.',
        'If there is silence, breathing, or no clear speech, return {"text": ""}. Never output timestamps like 00:00.',
    ]
    role_clean = " ".join(str(role or "").split())[:120]
    skills_list = _clean_skills(skills)
    if role_clean or skills_list:
        hints: list[str] = []
        if role_clean:
            hints.append(f"role={role_clean}")
        if skills_list:
            hints.append(f"terms={', '.join(skills_list)}")
        lines.append(f"Spelling reference only (ignore unless spoken aloud): {'; '.join(hints)}")
    return "\n".join(lines)


def _is_prompt_echo(candidate: str, skills: Any = None) -> bool:
    skills_list = _clean_skills(skills)
    if len(skills_list) < 2:
        return False
    cand_norm = re.sub(r"[^a-z0-9]+", " ", candidate.lower()).strip()
    skills_norm = re.sub(r"[^a-z0-9]+", " ", " ".join(skills_list).lower()).strip()
    return bool(cand_norm and cand_norm == skills_norm)


def parse_transcript_payload(raw_text: str, *, skills: Any = None) -> str:
    """Extract clean transcript text from Gemini JSON (or fallback text) and filter silence/echo artifacts."""
    text = str(raw_text or "").strip()
    if not text:
        return ""
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text, flags=re.IGNORECASE | re.DOTALL).strip()
    extracted: str | None = None
    try:
        parsed = json.loads(text)
        if isinstance(parsed, dict):
            val = parsed.get("text")
            if val is None:
                val = parsed.get("transcript")
            if isinstance(val, str):
                extracted = val
        elif isinstance(parsed, str):
            extracted = parsed
    except ValueError:
        match = re.search(r"\{[\s\S]*\}", text)
        if match:
            try:
                parsed = json.loads(match.group(0))
                if isinstance(parsed, dict) and isinstance(parsed.get("text"), str):
                    extracted = parsed["text"]
            except ValueError:
                extracted = None
    candidate = " ".join((extracted if extracted is not None else text).split()).strip()
    if not candidate or _SILENCE_PLACEHOLDER_RE.match(candidate) or _NOISE_HALLUCINATION_RE.match(candidate):
        return ""
    if set(candidate) <= {".", "…", ",", "!", "?", "-", ":", " "}:
        return ""
    if _is_prompt_echo(candidate, skills):
        return ""
    return candidate


def deepgram_keyterms(skills: Any, *, limit: int = 20) -> list[str]:
    """Sanitize candidate/role skill keywords for Deepgram Nova-3 plain-string `keyterm` biasing."""
    return build_deepgram_keyterms(skills=skills, limit=limit)


def _iter_keyterm_candidates(raw: Any) -> list[str]:
    if not raw:
        return []
    if isinstance(raw, str):
        try:
            parsed = json.loads(raw)
            if isinstance(parsed, list):
                return [str(x or "") for x in parsed]
        except ValueError:
            pass
        return raw.split(",")
    if isinstance(raw, (list, tuple)):
        return [str(x or "") for x in raw]
    return []


def build_deepgram_keyterms(
    *,
    role: str = "",
    topic: str = "",
    keywords: Any = None,
    skills: Any = None,
    limit: int = 20,
) -> list[str]:
    """Build sanitized, deduplicated Deepgram Nova-3 keyterms with priority: keywords -> topic -> skills -> role."""
    if limit <= 0:
        return []
    out: list[str] = []
    seen: set[str] = set()
    candidates = (
        *_iter_keyterm_candidates(keywords),
        *_iter_keyterm_candidates(topic),
        *_iter_keyterm_candidates(skills),
        *_iter_keyterm_candidates(role),
    )
    for item in candidates:
        cleaned = " ".join(re.sub(r"[\r\n,;]+", " ", item).split())[:60].strip()
        if cleaned and cleaned.lower() not in seen:
            seen.add(cleaned.lower())
            out.append(cleaned)
        if len(out) >= limit:
            break
    return out


def deepgram_listen_params(
    *,
    model: str,
    language: str,
    role: str = "",
    topic: str = "",
    keywords: Any = None,
    skills: Any = None,
    streaming: bool = False,
    silence_ms: int = 1200,
) -> list[tuple[str, str]]:
    """Build consistent Deepgram Nova-3 query parameters for both streaming WebSocket and batch REST."""
    params: list[tuple[str, str]] = [
        ("model", model),
        ("language", language),
        ("smart_format", "true"),
        ("numerals", "true"),
        ("filler_words", "false"),
    ]
    if streaming:
        params.extend(
            [
                ("encoding", "linear16"),
                ("sample_rate", "16000"),
                ("channels", "1"),
                ("interim_results", "true"),
                ("vad_events", "true"),
                ("no_delay", "true"),
                ("endpointing", str(silence_ms)),
                ("utterance_end_ms", str(max(1200, silence_ms + 300))),
            ]
        )
    for term in build_deepgram_keyterms(role=role, topic=topic, keywords=keywords, skills=skills):
        params.append(("keyterm", term))
    return params


_LOW_CONF_FILLER_WORDS = frozenset(
    {
        "ok",
        "okay",
        "yes",
        "no",
        "yeah",
        "yep",
        "nope",
        "uh",
        "um",
        "hmm",
        "hm",
        "mhm",
        "ah",
        "oh",
        "hi",
        "hey",
        "bye",
    }
)


def clean_deepgram_transcript(
    transcript: str,
    *,
    confidence: float | None = None,
    skills: Any = None,
) -> str:
    """Filter empty noise glitches, ultra-low-confidence non-speech, and prompt echoes from Deepgram transcripts."""
    if confidence is not None and confidence < DEEPGRAM_MIN_CONFIDENCE:
        return ""
    candidate = " ".join(str(transcript or "").split()).strip()
    if not candidate or _SILENCE_PLACEHOLDER_RE.match(candidate) or _NOISE_HALLUCINATION_RE.match(candidate):
        return ""
    if confidence is not None and confidence < 0.72 and len(candidate.split()) <= 1:
        norm = re.sub(r"[^a-z0-9+#.]+", "", candidate.lower())
        skill_norms = {re.sub(r"[^a-z0-9+#.]+", "", s.lower()) for s in _clean_skills(skills)}
        if norm in _LOW_CONF_FILLER_WORDS and norm not in skill_norms:
            return ""
    if set(candidate) <= {".", "…", ",", "!", "?", "-", ":", " "}:
        return ""
    if _is_prompt_echo(candidate, skills):
        return ""
    return candidate


def _deepgram_concurrency_limit() -> int:
    raw = (os.environ.get("DEEPGRAM_MAX_CONCURRENCY") or "").strip()
    if raw:
        try:
            return max(1, int(raw))
        except ValueError:
            pass
    return DEEPGRAM_MAX_CONCURRENCY


def _deepgram_gate() -> asyncio.Semaphore:
    loop = asyncio.get_running_loop()
    gate = _deepgram_gates.get(loop)
    if gate is None:
        gate = _deepgram_gates[loop] = asyncio.Semaphore(_deepgram_concurrency_limit())
    return gate


async def transcribe_audio_deepgram(
    audio_bytes: bytes,
    mime_type: str = "audio/wav",
    *,
    role: str = "",
    topic: str = "",
    keywords: Any = None,
    skills: Any = None,
    client: Any = None,
) -> SttResult:
    """Transcribe pre-recorded audio bytes using Deepgram Nova-3 REST `/v1/listen` (with 1 transient retry)."""
    global _deepgram_down_until
    api_key = (os.environ.get("DEEPGRAM_API_KEY") or "").strip()
    if not api_key:
        raise SttUnavailable("DEEPGRAM_API_KEY is not configured.")
    if _deepgram_down_until > time.time():
        raise SttUnavailable("Deepgram REST STT in cooldown")
    model = deepgram_model_name()
    language = deepgram_language()
    params = deepgram_listen_params(
        model=model,
        language=language,
        role=role,
        topic=topic,
        keywords=keywords,
        skills=skills,
        streaming=False,
    )
    url = f"{DEEPGRAM_REST_URL}?{urlencode(params)}"
    http = client or gemini_client.shared_http_client()
    t0 = time.perf_counter()

    res = None
    last_exc: Exception | None = None
    last_status: int | None = None
    async with _deepgram_gate():
        if _deepgram_down_until > time.time():
            raise SttUnavailable("Deepgram REST STT in cooldown")
        for attempt in range(2):
            try:
                res = await http.post(
                    url,
                    headers={
                        "Authorization": f"Token {api_key}",
                        "Content-Type": mime_type,
                    },
                    content=audio_bytes,
                    timeout=6.0,
                )
                status = getattr(res, "status_code", 500)
                if getattr(res, "is_success", 200 <= status < 300):
                    last_status = status
                    break
                # Fail fast on auth/payment/bad-input errors instead of wasting a 2nd Deepgram attempt.
                if status in {400, 401, 402, 403, 404}:
                    if status in {401, 402, 403}:
                        _deepgram_down_until = time.time() + DEEPGRAM_COOLDOWN_SECONDS
                    raise SttUnavailable(f"Deepgram REST STT rejected request (HTTP {status})")
                last_status = status
                last_exc = SttUnavailable(f"Deepgram REST STT failed (HTTP {status})")
            except SttUnavailable:
                raise
            except Exception as exc:
                last_status = None
                last_exc = SttUnavailable(f"Deepgram REST STT network error: {type(exc).__name__}")
            if attempt == 0:
                logger.info("Deepgram REST STT attempt 1 failed (%s); retrying once", last_exc)

    if res is None or not getattr(res, "is_success", 200 <= getattr(res, "status_code", 500) < 300):
        if last_status is None or last_status == 429 or last_status >= 500:
            _deepgram_down_until = time.time() + DEEPGRAM_COOLDOWN_SECONDS
        raise last_exc or SttUnavailable("Deepgram REST STT unavailable")

    try:
        body = res.json()
    except Exception as exc:
        raise SttUnavailable("Invalid Deepgram REST STT response") from exc

    channels = ((body.get("results") or {}).get("channels") or []) if isinstance(body, dict) else []
    alts = ((channels[0] if channels and isinstance(channels[0], dict) else {}).get("alternatives") or [])
    alt = alts[0] if alts and isinstance(alts[0], dict) else {}
    raw_text = str(alt.get("transcript") or "")
    conf_raw = alt.get("confidence")
    confidence = float(conf_raw) if isinstance(conf_raw, (int, float)) else None
    text = clean_deepgram_transcript(raw_text, confidence=confidence, skills=skills)
    latency_ms = max(0, round((time.perf_counter() - t0) * 1000))
    return SttResult(text=text, model=model, latency_ms=latency_ms, provider="deepgram")


async def transcribe_audio(
    audio_bytes: bytes,
    mime_type: str = "audio/wav",
    *,
    role: str = "",
    question: str = "",
    topic: str = "",
    keywords: Any = None,
    skills: Any = None,
    client: Any = None,
) -> SttResult:
    """Transcribe raw audio bytes via Deepgram Nova-3 (when active) or Gemini multimodal failover."""
    if not stt_enabled():
        raise SttUnavailable("Voice transcription is disabled or not configured")
    if not audio_bytes:
        return SttResult(text="", model="none", latency_ms=0, provider=active_stt_provider())
    if len(audio_bytes) > MAX_AUDIO_BYTES:
        raise ValueError(f"Audio clip exceeds maximum size ({MAX_AUDIO_BYTES} bytes).")
    normalized_mime = normalize_mime_type(mime_type)
    if normalized_mime not in ALLOWED_AUDIO_MIME_TYPES:
        raise ValueError(f"Unsupported audio format: {mime_type or 'unknown'}")
    is_silent = (
        await asyncio.to_thread(_wav_is_silent, audio_bytes, normalized_mime)
        if len(audio_bytes) > _OFFLOAD_THRESHOLD_BYTES
        else _wav_is_silent(audio_bytes, normalized_mime)
    )
    if is_silent:
        return SttResult(text="", model="silence-gate", latency_ms=0, provider=active_stt_provider())

    if deepgram_active():
        try:
            return await transcribe_audio_deepgram(
                audio_bytes,
                normalized_mime,
                role=role,
                topic=topic,
                keywords=keywords,
                skills=skills,
                client=client,
            )
        except SttUnavailable as exc:
            logger.warning("Deepgram REST STT failed (%s); falling back to Gemini if configured", exc)
            if not gemini_client.gemini_configured():
                raise

    t0 = time.perf_counter()
    encoded_bytes = (
        await asyncio.to_thread(base64.b64encode, audio_bytes)
        if len(audio_bytes) > _OFFLOAD_THRESHOLD_BYTES
        else base64.b64encode(audio_bytes)
    )
    encoded = encoded_bytes.decode("ascii")
    prompt = build_stt_context_prompt(role=role, question=question, skills=skills)
    models = stt_models()

    result = await gemini_client.generate_content(
        system=_SYSTEM_PROMPT,
        user="",
        user_parts=[
            {"inlineData": {"mimeType": normalized_mime, "data": encoded}},
            {"text": prompt},
        ],
        temperature=0.0,
        max_tokens=512,
        json_mode=True,
        models=models,
        timeout=DEFAULT_STT_TIMEOUT_S,
        total_budget=DEFAULT_STT_BUDGET_S,
        client=client,
        thinking="minimal",
    )
    if result is None:
        logger.warning("Gemini STT unavailable (%s)", gemini_client.status_snapshot().get("lastError"))
        raise SttUnavailable("Gemini STT unavailable")

    text = parse_transcript_payload(result.text, skills=skills)
    latency_ms = max(0, round((time.perf_counter() - t0) * 1000))
    return SttResult(text=text, model=result.model, latency_ms=latency_ms, provider="gemini")
