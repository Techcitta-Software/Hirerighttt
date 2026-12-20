"""Real-time streaming Speech-to-Text over WebSockets with pluggable providers.

Streaming options:
- Deepgram Nova-3 (`STT_STREAM_PROVIDER=deepgram` + `DEEPGRAM_API_KEY=...`)
- Gemini Live (`STT_STREAM_PROVIDER=gemini` + explicit `STT_LIVE_MODEL=...`)

When no streaming provider/model is active, `/api/interview/stt/ws-token` returns
`enabled: false` and the interview room automatically uses Silero VAD + batch
`/api/interview/stt` (`gemini-3.5-flash-lite`) / on-device Moonshine WASM.
"""

from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
import json
import logging
import os
import secrets
import time
from dataclasses import dataclass
from typing import Any, AsyncIterator, Protocol
from urllib.parse import urlencode

from app.node_config import config
from app.services import gemini_client, stt

logger = logging.getLogger("hireright.stt.stream")

DEFAULT_GEMINI_LIVE_MODEL = ""
DEFAULT_DEEPGRAM_MODEL = stt.DEFAULT_DEEPGRAM_MODEL
DEFAULT_DEEPGRAM_LANGUAGE = stt.DEFAULT_DEEPGRAM_LANGUAGE
DEFAULT_SILENCE_MS = 1200
DEEPGRAM_KEEPALIVE_INTERVAL_S = 4.0
MAX_PCM_CHUNK_BYTES = 131_072  # 128 KB (~4 s of 16 kHz PCM16); guards memory per frame

# Ephemeral dev signing fallback when SESSION_SECRET isn't set (matches runtime process lifetime).
_DEV_WS_SECRET = secrets.token_bytes(32)

GEMINI_LIVE_WS_ROOT = (
    "wss://generativelanguage.googleapis.com/ws/"
    "google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent"
)
DEEPGRAM_WS_ROOT = "wss://api.deepgram.com/v1/listen"


@dataclass(frozen=True)
class StreamTranscriptEvent:
    type: str  # activity_start | activity_end | interim | final | turn_complete | unavailable | error
    text: str = ""
    provider: str = "gemini"
    model: str = ""
    detail: str = ""

    def to_payload(self) -> dict[str, Any]:
        data: dict[str, Any] = {"type": self.type, "provider": self.provider}
        if self.text:
            data["text"] = self.text
        if self.model:
            data["model"] = self.model
        if self.detail:
            data["detail"] = self.detail
        return data


class StreamingSttSession(Protocol):
    async def start(self) -> None: ...
    async def send_pcm16(self, pcm_bytes: bytes) -> None: ...
    async def set_context(
        self,
        *,
        role: str = "",
        topic: str = "",
        keywords: Any = None,
        skills: Any = None,
    ) -> None:
        self._role = role
        self._topic = topic
        self._keywords = keywords
        self._skills = skills

    async def flush(self) -> bool: ...
    async def close(self) -> None: ...
    def events(self) -> AsyncIterator[StreamTranscriptEvent]: ...


def streaming_provider() -> str:
    raw = (os.environ.get("STT_STREAM_PROVIDER") or "").strip().lower()
    if raw in {"gemini", "gemini-live"}:
        return "gemini"
    if raw in {"deepgram", "dg", "nova-3"}:
        return "deepgram"
    if live_model_name() and not deepgram_configured():
        return "gemini"
    return "deepgram"


def live_model_name() -> str:
    return (os.environ.get("STT_LIVE_MODEL") or DEFAULT_GEMINI_LIVE_MODEL).strip()


def live_silence_ms() -> int:
    raw = (os.environ.get("STT_LIVE_SILENCE_MS") or "").strip()
    if raw:
        try:
            return max(250, min(2000, int(raw)))
        except ValueError:
            pass
    return DEFAULT_SILENCE_MS


def deepgram_configured() -> bool:
    return bool((os.environ.get("DEEPGRAM_API_KEY") or "").strip())


def streaming_stt_enabled() -> bool:
    if os.environ.get("STT_STREAM_ENABLED", "true").strip().lower() in {"0", "false", "no", "off"}:
        return False
    if streaming_provider() == "deepgram":
        return deepgram_configured()
    return bool(live_model_name()) and stt.stt_enabled()


def _ws_signing_key() -> bytes:
    secret = (config.session_secret or "").strip()
    if secret:
        return secret.encode("utf-8")
    if (config.database_url or "").strip():
        return hashlib.sha256(f"hireright-ws-dev:{config.database_url}".encode("utf-8")).digest()
    return _DEV_WS_SECRET


def create_stt_ws_token(email: str, ttl_seconds: int = 900) -> str:
    """Short-lived HMAC token authorizing a WebSocket STT connection for `email`."""
    payload = {"email": str(email), "scope": "stt-ws", "exp": int(time.time()) + max(30, int(ttl_seconds))}
    raw = base64.urlsafe_b64encode(json.dumps(payload, separators=(",", ":")).encode("utf-8")).decode("ascii").rstrip("=")
    sig = hmac.new(_ws_signing_key(), raw.encode("ascii"), hashlib.sha256).hexdigest()
    return f"{raw}.{sig}"


def verify_stt_ws_token(token: str) -> str | None:
    """Return the signed email if `token` is valid and unexpired, else None."""
    text = str(token or "").strip()
    if "." not in text or len(text) > 512:
        return None
    raw, sig = text.rsplit(".", 1)
    expected = hmac.new(_ws_signing_key(), raw.encode("ascii"), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(sig, expected):
        return None
    padded = raw + "=" * (-len(raw) % 4)
    try:
        payload = json.loads(base64.urlsafe_b64decode(padded).decode("utf-8"))
    except Exception:
        return None
    if not isinstance(payload, dict) or payload.get("scope") != "stt-ws":
        return None
    if int(payload.get("exp") or 0) < int(time.time()):
        return None
    email = str(payload.get("email") or "").strip()
    return email or None


def build_live_instruction(*, role: str = "", skills: Any = None) -> str:
    """Short non-leading instruction for Gemini Live transcription (technical term spelling only)."""
    parts = [
        "Verbatim English interview speech transcription only.",
        "Never guess or invent words during silence, hum, or noise.",
    ]
    role_clean = " ".join(str(role or "").split())[:100]
    skills_list = stt._clean_skills(skills)
    if role_clean or skills_list:
        hints: list[str] = []
        if role_clean:
            hints.append(f"role={role_clean}")
        if skills_list:
            hints.append(f"terms={', '.join(skills_list)}")
        parts.append(f"Spelling hints only (ignore unless spoken aloud): {'; '.join(hints)}")
    return " ".join(parts)


class GeminiLiveSttSession:
    """Bidirectional WebSocket bridge from 16 kHz PCM16 frames to Gemini Live STT."""

    def __init__(
        self,
        *,
        role: str = "",
        topic: str = "",
        keywords: Any = None,
        skills: Any = None,
        model: str | None = None,
        silence_ms: int | None = None,
        ws_connector: Any = None,
    ) -> None:
        self._role = role
        self._topic = topic
        self._keywords = keywords
        self._skills = skills
        self._model = model or live_model_name()
        self._silence_ms = silence_ms if silence_ms is not None else live_silence_ms()
        self._ws_connector = ws_connector
        self._ws: Any = None
        self._closed = False
        self._queue: asyncio.Queue[StreamTranscriptEvent | None] = asyncio.Queue()
        self._recv_tasks: set[asyncio.Task[None]] = set()
        self._lock = asyncio.Lock()

    async def start(self) -> None:
        await self._ensure_connected()

    async def _connect_once(self) -> Any:
        import websockets

        if not self._model:
            raise stt.SttUnavailable("No Gemini Live STT model configured (set STT_LIVE_MODEL or use Deepgram).")
        keys = gemini_client.gemini_keys()
        if not keys:
            raise stt.SttUnavailable("No Gemini API key configured.")
        model_id = self._model if self._model.startswith("models/") else f"models/{self._model}"
        connector = self._ws_connector or websockets.connect

        start_idx = gemini_client._rotate_start(len(keys))
        order = list(range(start_idx, len(keys))) + list(range(0, start_idx))
        last_err: Exception | None = None

        for idx in order:
            key = keys[idx]
            url = f"{GEMINI_LIVE_WS_ROOT}?key={key}"
            try:
                ws = await connector(url, open_timeout=8, close_timeout=4, max_size=2 * 1024 * 1024)
                setup_payload: dict[str, Any] = {
                    "setup": {
                        "model": model_id,
                        "generationConfig": {"responseModalities": ["TEXT"]},
                        "inputAudioTranscription": {},
                        "systemInstruction": {
                            "parts": [{"text": build_live_instruction(role=self._role, skills=self._skills)}]
                        },
                        "realtimeInputConfig": {
                            "automaticActivityDetection": {
                                "disabled": False,
                                "silenceDurationMs": self._silence_ms,
                            }
                        },
                    }
                }
                await ws.send(json.dumps(setup_payload))
                raw_ack = await asyncio.wait_for(ws.recv(), timeout=6.0)
                ack_text = raw_ack.decode("utf-8", "replace") if isinstance(raw_ack, (bytes, bytearray)) else str(raw_ack)
                ack = json.loads(ack_text)
                if "setupComplete" not in ack and "error" in ack:
                    raise RuntimeError(str(ack.get("error")))
                return ws
            except Exception as exc:
                last_err = exc
                logger.warning("Gemini Live STT connect failed on key %d (%s): %s", idx + 1, self._model, exc)
                try:
                    if "ws" in locals() and ws is not None:
                        await ws.close()
                except Exception:
                    pass
        raise stt.SttUnavailable(f"Gemini Live STT unavailable: {last_err}")

    async def _ensure_connected(self) -> Any:
        async with self._lock:
            if self._closed:
                raise stt.SttUnavailable("Session closed")
            if self._ws is not None:
                return self._ws
            self._ws = await self._connect_once()
            task = asyncio.create_task(self._read_loop(self._ws))
            self._recv_tasks.add(task)
            task.add_done_callback(self._recv_tasks.discard)
            return self._ws

    async def _read_loop(self, ws: Any) -> None:
        try:
            while not self._closed and self._ws is ws:
                try:
                    raw = await ws.recv()
                except Exception as exc:
                    if not self._closed:
                        logger.info("Gemini Live upstream closed (%s); will reconnect on next audio", type(exc).__name__)
                    break
                text = raw.decode("utf-8", "replace") if isinstance(raw, (bytes, bytearray)) else str(raw)
                try:
                    msg = json.loads(text)
                except ValueError:
                    continue
                for ev in _parse_gemini_live_message(msg, model=self._model, skills=self._skills):
                    await self._queue.put(ev)
        finally:
            if self._ws is ws:
                self._ws = None
            try:
                await ws.close()
            except Exception:
                pass

    async def send_pcm16(self, pcm_bytes: bytes) -> None:
        if self._closed or not pcm_bytes:
            return
        if len(pcm_bytes) > MAX_PCM_CHUNK_BYTES:
            pcm_bytes = pcm_bytes[:MAX_PCM_CHUNK_BYTES]
        ws = await self._ensure_connected()
        payload = {
            "realtimeInput": {
                "audio": {
                    "mimeType": "audio/pcm;rate=16000",
                    "data": base64.b64encode(pcm_bytes).decode("ascii"),
                }
            }
        }
        try:
            await ws.send(json.dumps(payload))
        except Exception:
            # Reconnect transparently once if upstream closed idle.
            async with self._lock:
                if self._ws is ws:
                    self._ws = None
            ws = await self._ensure_connected()
            try:
                await ws.send(json.dumps(payload))
            except Exception as exc:
                raise stt.SttUnavailable(f"Gemini Live send failed after reconnect: {exc}") from exc

    async def set_context(
        self,
        *,
        role: str = "",
        topic: str = "",
        keywords: Any = None,
        skills: Any = None,
    ) -> None:
        self._role = role
        self._topic = topic
        self._keywords = keywords
        self._skills = skills

    async def flush(self) -> bool:
        ws = self._ws
        if self._closed or ws is None:
            return False
        try:
            await ws.send(json.dumps({"realtimeInput": {"audioStreamEnd": True}}))
            return True
        except Exception as exc:
            logger.debug("Gemini Live flush ignored after close: %s", exc)
            return False

    async def close(self) -> None:
        if self._closed:
            return
        self._closed = True
        ws = self._ws
        self._ws = None
        if ws is not None:
            try:
                await ws.close()
            except Exception:
                pass
        tasks = list(self._recv_tasks)
        for task in tasks:
            task.cancel()
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)
        self._recv_tasks.clear()
        await self._queue.put(None)

    async def events(self) -> AsyncIterator[StreamTranscriptEvent]:
        while True:
            item = await self._queue.get()
            if item is None:
                break
            yield item


def _parse_gemini_live_message(
    msg: dict[str, Any],
    *,
    model: str,
    skills: Any = None,
) -> list[StreamTranscriptEvent]:
    """Convert one `BidiGenerateContent` JSON server frame into normalized streaming STT events."""
    events: list[StreamTranscriptEvent] = []
    va = msg.get("voiceActivity")
    if isinstance(va, dict):
        vtype = va.get("type")
        if vtype == "ACTIVITY_START":
            events.append(StreamTranscriptEvent(type="activity_start", provider="gemini", model=model))
        elif vtype == "ACTIVITY_END":
            events.append(StreamTranscriptEvent(type="activity_end", provider="gemini", model=model))

    sc = msg.get("serverContent")
    if isinstance(sc, dict):
        interim = (sc.get("interimInputTranscription") or {}).get("text")
        if isinstance(interim, str) and interim.strip():
            events.append(
                StreamTranscriptEvent(type="interim", text=interim.strip(), provider="gemini", model=model)
            )
        final = (sc.get("inputTranscription") or {}).get("text")
        if isinstance(final, str):
            cleaned = stt.parse_transcript_payload(final, skills=skills)
            events.append(
                StreamTranscriptEvent(type="final", text=cleaned, provider="gemini", model=model)
            )
        if sc.get("generationComplete") or sc.get("turnComplete"):
            events.append(StreamTranscriptEvent(type="turn_complete", provider="gemini", model=model))
    return events


class DeepgramNova3SttSession:
    """Production Deepgram Nova-3 WebSocket bridge with KeepAlive, reconnect, keyterm biasing, and Finalize."""

    def __init__(
        self,
        *,
        role: str = "",
        topic: str = "",
        keywords: Any = None,
        skills: Any = None,
        silence_ms: int | None = None,
        ws_connector: Any = None,
        keepalive_interval_s: float = DEEPGRAM_KEEPALIVE_INTERVAL_S,
    ) -> None:
        self._role = role
        self._topic = topic
        self._keywords = keywords
        self._skills = skills
        self._silence_ms = silence_ms if silence_ms is not None else live_silence_ms()
        self._model = stt.deepgram_model_name()
        self._language = stt.deepgram_language()
        self._ws_connector = ws_connector
        self._keepalive_interval_s = max(1.0, float(keepalive_interval_s))
        self._ws: Any = None
        self._closed = False
        self._queue: asyncio.Queue[StreamTranscriptEvent | None] = asyncio.Queue()
        self._recv_tasks: set[asyncio.Task[None]] = set()
        self._keepalive_task: asyncio.Task[None] | None = None
        self._lock = asyncio.Lock()
        self._last_sent_at = time.monotonic()
        self._consecutive_failures = 0

    async def start(self) -> None:
        await self._ensure_connected()

    async def _connect_once(self) -> Any:
        import websockets

        api_key = (os.environ.get("DEEPGRAM_API_KEY") or "").strip()
        if not api_key:
            raise stt.SttUnavailable("DEEPGRAM_API_KEY not configured.")
        params = stt.deepgram_listen_params(
            model=self._model,
            language=self._language,
            role=self._role,
            topic=self._topic,
            keywords=self._keywords,
            skills=self._skills,
            streaming=True,
            silence_ms=self._silence_ms,
        )
        url = f"{DEEPGRAM_WS_ROOT}?{urlencode(params)}"
        connector = self._ws_connector or websockets.connect
        try:
            return await connector(
                url,
                additional_headers={"Authorization": f"Token {api_key}"},
                open_timeout=8,
                close_timeout=4,
            )
        except Exception as exc:
            logger.warning("Deepgram Nova-3 WebSocket connect failed (%s): %s", self._model, exc)
            raise stt.SttUnavailable(f"Deepgram Nova-3 STT unavailable: {exc}") from exc

    async def _ensure_connected(self) -> Any:
        async with self._lock:
            if self._closed:
                raise stt.SttUnavailable("Session closed")
            if self._ws is not None:
                return self._ws
            ws = await self._connect_once()
            self._ws = ws
            self._last_sent_at = time.monotonic()
            recv_task = asyncio.create_task(self._read_loop(ws))
            self._recv_tasks.add(recv_task)
            recv_task.add_done_callback(self._recv_tasks.discard)
            if self._keepalive_task is None or self._keepalive_task.done():
                self._keepalive_task = asyncio.create_task(self._keepalive_loop())
            return ws

    async def _keepalive_loop(self) -> None:
        try:
            while not self._closed:
                await asyncio.sleep(self._keepalive_interval_s)
                if self._closed:
                    break
                ws = self._ws
                if ws is None:
                    continue
                if (time.monotonic() - self._last_sent_at) < max(0.5, self._keepalive_interval_s - 0.5):
                    continue
                try:
                    await ws.send(json.dumps({"type": "KeepAlive"}))
                    self._last_sent_at = time.monotonic()
                except Exception as exc:
                    logger.debug("Deepgram KeepAlive send skipped: %s", exc)
        except asyncio.CancelledError:
            return

    async def _read_loop(self, ws: Any) -> None:
        connected_at = time.monotonic()
        had_message = False
        try:
            while not self._closed and self._ws is ws:
                try:
                    raw = await ws.recv()
                except Exception as exc:
                    if not self._closed:
                        logger.info("Deepgram upstream closed (%s); will reconnect on next audio", type(exc).__name__)
                        if not had_message and (time.monotonic() - connected_at) < 2.0:
                            self._consecutive_failures += 1
                            if self._consecutive_failures >= 2:
                                await self._queue.put(
                                    StreamTranscriptEvent(
                                        type="unavailable",
                                        detail="Deepgram streaming disconnected repeatedly.",
                                        provider="deepgram",
                                        model=self._model,
                                    )
                                )
                    break
                had_message = True
                text = raw.decode("utf-8", "replace") if isinstance(raw, (bytes, bytearray)) else str(raw)
                try:
                    msg = json.loads(text)
                except ValueError:
                    continue
                if isinstance(msg, dict):
                    for ev in _parse_deepgram_message(msg, model=self._model, skills=self._skills):
                        if ev.type in {"interim", "final"} and ev.text:
                            self._consecutive_failures = 0
                        elif ev.type == "error":
                            self._consecutive_failures += 1
                            if self._consecutive_failures >= 2:
                                ev = StreamTranscriptEvent(
                                    type="unavailable",
                                    detail=ev.detail or "Deepgram streaming unavailable.",
                                    provider="deepgram",
                                    model=self._model,
                                )
                        await self._queue.put(ev)
        finally:
            if self._ws is ws:
                self._ws = None
            try:
                await ws.close()
            except Exception:
                pass

    async def send_pcm16(self, pcm_bytes: bytes) -> None:
        if self._closed or not pcm_bytes:
            return
        chunk = pcm_bytes[:MAX_PCM_CHUNK_BYTES]
        ws = await self._ensure_connected()
        try:
            await ws.send(chunk)
            self._last_sent_at = time.monotonic()
        except Exception:
            async with self._lock:
                if self._ws is ws:
                    self._ws = None
            ws = await self._ensure_connected()
            try:
                await ws.send(chunk)
                self._last_sent_at = time.monotonic()
            except Exception as exc:
                raise stt.SttUnavailable(f"Deepgram stream send failed after reconnect: {exc}") from exc

    async def set_context(
        self,
        *,
        role: str = "",
        topic: str = "",
        keywords: Any = None,
        skills: Any = None,
    ) -> None:
        self._role = role
        self._topic = topic
        self._keywords = keywords
        self._skills = skills
        ws = self._ws
        if self._closed or ws is None:
            return
        try:
            keyterms = stt.build_deepgram_keyterms(
                role=role,
                topic=topic,
                keywords=keywords,
                skills=skills,
                limit=20,
            )
            await ws.send(json.dumps({"type": "Configure", "keyterms": keyterms}))
            self._last_sent_at = time.monotonic()
        except Exception as exc:
            logger.debug("Deepgram Configure skipped: %s", exc)

    async def flush(self) -> bool:
        ws = self._ws
        if self._closed or ws is None:
            return False
        try:
            await ws.send(json.dumps({"type": "Finalize"}))
            self._last_sent_at = time.monotonic()
            return True
        except Exception as exc:
            logger.debug("Deepgram Finalize ignored after close: %s", exc)
            return False

    async def close(self) -> None:
        if self._closed:
            return
        self._closed = True
        keepalive = self._keepalive_task
        self._keepalive_task = None
        if keepalive is not None:
            keepalive.cancel()
        ws = self._ws
        self._ws = None
        if ws is not None:
            try:
                await ws.send(json.dumps({"type": "CloseStream"}))
            except Exception:
                pass
            try:
                await ws.close()
            except Exception:
                pass
        tasks = list(self._recv_tasks)
        for task in tasks:
            task.cancel()
        gather_list = ([keepalive] if keepalive is not None else []) + tasks
        if gather_list:
            await asyncio.gather(*gather_list, return_exceptions=True)
        self._recv_tasks.clear()
        await self._queue.put(None)

    async def events(self) -> AsyncIterator[StreamTranscriptEvent]:
        while True:
            item = await self._queue.get()
            if item is None:
                break
            yield item


def _parse_deepgram_message(
    msg: dict[str, Any],
    *,
    model: str,
    skills: Any = None,
) -> list[StreamTranscriptEvent]:
    mtype = msg.get("type")
    if mtype == "SpeechStarted":
        return [StreamTranscriptEvent(type="activity_start", provider="deepgram", model=model)]
    if mtype == "UtteranceEnd":
        return [StreamTranscriptEvent(type="activity_end", provider="deepgram", model=model)]
    if mtype == "Error":
        detail = str(msg.get("description") or msg.get("message") or "Deepgram stream error").strip()
        return [StreamTranscriptEvent(type="error", detail=detail, provider="deepgram", model=model)]
    if mtype != "Results":
        return []
    alts = ((msg.get("channel") or {}).get("alternatives") or [])
    alt = alts[0] if alts and isinstance(alts[0], dict) else {}
    raw_transcript = str(alt.get("transcript") or "")
    conf_raw = alt.get("confidence")
    confidence = float(conf_raw) if isinstance(conf_raw, (int, float)) else None
    transcript = stt.clean_deepgram_transcript(raw_transcript, confidence=confidence, skills=skills)
    is_final = bool(msg.get("is_final"))
    speech_final = bool(msg.get("speech_final"))
    from_finalize = bool(msg.get("from_finalize"))
    events: list[StreamTranscriptEvent] = []
    if is_final:
        if transcript:
            events.append(StreamTranscriptEvent(type="final", text=transcript, provider="deepgram", model=model))
        if speech_final or from_finalize:
            events.append(StreamTranscriptEvent(type="turn_complete", provider="deepgram", model=model))
    elif transcript:
        events.append(StreamTranscriptEvent(type="interim", text=transcript, provider="deepgram", model=model))
    return events


def create_streaming_session(
    *,
    role: str = "",
    topic: str = "",
    keywords: Any = None,
    skills: Any = None,
) -> StreamingSttSession:
    if streaming_provider() == "deepgram":
        return DeepgramNova3SttSession(role=role, topic=topic, keywords=keywords, skills=skills)
    return GeminiLiveSttSession(role=role, topic=topic, keywords=keywords, skills=skills)
