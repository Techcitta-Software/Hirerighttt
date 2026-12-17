from __future__ import annotations

import asyncio
import base64
import binascii
import json
import logging
import os
import re

from fastapi import APIRouter, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse, StreamingResponse

from app.node_config import config, is_prod_like
from app.server import runtime
from app.server.session_cookie import COOKIE_NAME
from app.services import interviewer_persona as persona_mod
from app.services import streaming_stt, stt, tts

logger = logging.getLogger("hireright.tts")
router = APIRouter()


async def session_voice(session_id: object, email: str) -> str:
    """The voice for this interview session's persona. Decided on the server: a client cannot choose the voice.

    No / unknown session (or someone else's): the default voice (TTS_VOICE, else Erinome = the default persona)."""
    sid = str(session_id or "").strip()[:64]
    if not sid:
        return tts.resolve_voice()
    pid = persona_mod.cached_session_persona(sid, email)
    if pid is None:

        def _lookup() -> str | None:
            session = (runtime.load_db().get("interviewSessions") or {}).get(sid)
            if not isinstance(session, dict) or session.get("email") != email:
                return None
            return persona_mod.session_persona(session)["id"]

        try:
            pid = await asyncio.to_thread(_lookup)
        except Exception:
            pid = None
        if pid is None:
            return tts.resolve_voice()
        persona_mod.remember_session_persona(sid, email, pid)
    return tts.resolve_voice(persona_mod.get_persona(pid)["voice"])


STATIC_WARM_STARTED = False
_INFLIGHT_CACHEABLE: dict[tuple[str, str], asyncio.Future[bytes]] = {}


async def _warm_static_lines() -> None:
    if not tts.tts_enabled():
        return
    voice = tts.resolve_voice()
    for raw in tts.STATIC_WARM_LINES:
        text = tts.clean_text(raw)
        if not text:
            continue
        try:
            await tts.synthesize_speech(text, voice)
        except Exception:
            break


@router.get("/interview/tts/status")
async def tts_status(request: Request) -> dict:
    global STATIC_WARM_STARTED
    await runtime.require_auth_email(request)
    if tts.tts_enabled() and not STATIC_WARM_STARTED:
        STATIC_WARM_STARTED = True
        asyncio.create_task(_warm_static_lines())
    return {"enabled": tts.tts_enabled(), "voice": tts.resolve_voice(), "sampleRate": tts.SAMPLE_RATE}


@router.post("/interview/tts")
async def speak(request: Request):
    """Stream the interviewer's voice for `text` as raw 16-bit PCM (mono, 24 kHz)."""
    email = await runtime.require_auth_email(request)
    if not runtime.rate_limit(f"tts:{email}", 180, 60_000):
        return JSONResponse(status_code=429, content={"error": "Too many voice requests. Try again shortly."})
    if not tts.tts_enabled():
        return JSONResponse(status_code=503, content={"error": "Neural voice is not available."})
    try:
        body = await request.json()
    except Exception:
        raise HTTPException(status_code=400, detail="Send JSON with a text field.") from None
    if not isinstance(body, dict):  # a JSON list / string here was an AttributeError -> 500
        raise HTTPException(status_code=400, detail="Send JSON with a text field.")
    text = tts.clean_text(body.get("text"))
    if not text:
        raise HTTPException(status_code=400, detail="Nothing to say.")
    is_cacheable = tts.cacheable(text)
    cache_hdr = "private, max-age=86400" if is_cacheable else "no-store"
    headers = {"X-Audio-Format": "pcm_s16le", "X-Sample-Rate": str(tts.SAMPLE_RATE), "Cache-Control": cache_hdr}
    # The voice comes from the session's interviewer persona; a "voice" field in the body is ignored.
    voice = await session_voice(body.get("sessionId"), email)
    hit = await asyncio.to_thread(tts.cached_speech, voice, text) if is_cacheable else None
    if hit is not None:
        return StreamingResponse(iter([hit]), media_type="application/octet-stream", headers=headers)

    bucket: dict[tuple[str, str], asyncio.Future[bytes]] | None = None
    key = (voice, text)
    inflight_fut: asyncio.Future[bytes] | None = None
    if is_cacheable:
        bucket = tts._loop_inflight()
        pending = bucket.get(key)
        if pending is not None:
            try:
                shared_audio = await pending
                return StreamingResponse(iter([shared_audio]), media_type="application/octet-stream", headers=headers)
            except tts.TtsUnavailable:
                return JSONResponse(status_code=503, content={"error": "Neural voice is not available."})
        inflight_fut = asyncio.get_running_loop().create_future()
        bucket[key] = inflight_fut

    try:
        first, rest, close = await tts.open_speech(text, voice)
    except tts.TtsUnavailable as exc:
        if bucket is not None and inflight_fut is not None:
            if bucket.get(key) is inflight_fut:
                bucket.pop(key, None)
            if not inflight_fut.done():
                inflight_fut.set_exception(exc)
                inflight_fut.exception()
        # The browser reads this status and switches to the device voice immediately.
        return JSONResponse(status_code=503, content={"error": "Neural voice is not available."})
    except Exception:
        if bucket is not None and inflight_fut is not None:
            if bucket.get(key) is inflight_fut:
                bucket.pop(key, None)
            if not inflight_fut.done():
                inflight_fut.set_exception(tts.TtsUnavailable("stream aborted"))
                inflight_fut.exception()
        raise

    async def audio():
        kept: list[bytes] | None = [first] if is_cacheable else None
        complete = False
        try:
            yield first
            async for chunk in rest:
                if kept is not None:
                    kept.append(chunk)
                yield chunk
            complete = True
        finally:
            try:
                await close()
                if complete and kept is not None:
                    joined = b"".join(kept)
                    await asyncio.to_thread(tts.remember_speech, voice, text, joined)
                    if inflight_fut is not None and not inflight_fut.done():
                        inflight_fut.set_result(joined)
            finally:
                if inflight_fut is not None and not inflight_fut.done():
                    inflight_fut.set_exception(tts.TtsUnavailable("stream aborted"))
                    inflight_fut.exception()
                if bucket is not None and inflight_fut is not None and bucket.get(key) is inflight_fut:
                    bucket.pop(key, None)

    return StreamingResponse(audio(), media_type="application/octet-stream", headers=headers)


@router.get("/interview/stt/status")
async def stt_status(request: Request) -> dict:
    await runtime.require_auth_email(request)
    return {"enabled": stt.stt_enabled(), "provider": stt.active_stt_provider()}


def _ws_endpoint_url() -> str | None:
    raw = (os.environ.get("PUBLIC_API_URL") or os.environ.get("RENDER_EXTERNAL_URL") or "").strip().rstrip("/")
    if not raw:
        return None
    if raw.startswith("https://"):
        return "wss://" + raw[len("https://") :] + "/api/interview/stt/stream"
    if raw.startswith("http://"):
        return "ws://" + raw[len("http://") :] + "/api/interview/stt/stream"
    return None


async def _is_active_user(email: str) -> bool:
    from app.db.finders import find_user

    return await asyncio.to_thread(lambda: find_user(runtime.load_db(), email=email, active_only=True) is not None)


async def _resolve_active_session_email(token: str) -> str | None:
    resolved = await asyncio.to_thread(runtime.resolve_session_email, config.database_url, token)
    if not resolved:
        return None
    return resolved if await _is_active_user(resolved) else None


async def _authenticate_stt_websocket(websocket: WebSocket) -> str | None:
    query_token = (websocket.query_params.get("token") or "").strip()
    if query_token:
        signed_email = streaming_stt.verify_stt_ws_token(query_token)
        if signed_email:
            return signed_email if await _is_active_user(signed_email) else None
        if len(query_token) <= 256:
            resolved = await _resolve_active_session_email(query_token)
            if resolved:
                return resolved

    auth_header = (websocket.headers.get("authorization") or "").strip()
    bearer = re.sub(r"^Bearer\s+", "", auth_header, flags=re.I).strip()
    if bearer and len(bearer) <= 256:
        resolved = await _resolve_active_session_email(bearer)
        if resolved:
            return resolved

    cookie_token = (websocket.cookies.get(COOKIE_NAME) or "").strip()
    if cookie_token and len(cookie_token) <= 256:
        origin = (websocket.headers.get("origin") or "").rstrip("/")
        if origin:
            allowed = {o.rstrip("/") for o in config.cors_origins if o and o != "*"}
            if not is_prod_like:
                allowed.update(
                    {
                        "http://localhost:5173",
                        "http://127.0.0.1:5173",
                        "http://localhost:4173",
                        "http://127.0.0.1:4173",
                    }
                )
            if origin not in allowed:
                return None
        resolved = await _resolve_active_session_email(cookie_token)
        if resolved:
            return resolved
    return None


@router.get("/interview/stt/ws-token")
async def stt_ws_token(request: Request) -> dict:
    email = await runtime.require_auth_email(request)
    if not runtime.rate_limit(f"stt-ws-token:{email}:{runtime.client_ip(request)}", 30, 60_000):
        raise HTTPException(status_code=429, detail="Too many token requests. Try again shortly.")
    enabled = streaming_stt.streaming_stt_enabled()
    return {
        "enabled": enabled,
        "provider": streaming_stt.streaming_provider(),
        "streamPath": "/api/interview/stt/stream",
        "wsUrl": _ws_endpoint_url(),
        "token": streaming_stt.create_stt_ws_token(email) if enabled else None,
    }


@router.websocket("/interview/stt/stream")
async def stream_speech(websocket: WebSocket) -> None:
    """Real-time bidirectional PCM16 WebSocket bridge -> configured streaming provider (Deepgram Nova-3 or Gemini Live)."""
    email = await _authenticate_stt_websocket(websocket)
    if not email:
        await websocket.close(code=4401)
        return
    if not runtime.rate_limit(f"stt-stream:{email}", 60, 60_000):
        await websocket.close(code=4429)
        return

    await websocket.accept()
    if not streaming_stt.streaming_stt_enabled():
        await websocket.send_json({"type": "unavailable", "detail": "Streaming transcription is unavailable."})
        await websocket.close(code=1000)
        return

    role = (websocket.query_params.get("role") or "")[:120]
    topic = (websocket.query_params.get("topic") or "")[:120]
    keywords = websocket.query_params.get("keywords")
    skills = websocket.query_params.get("skills")
    session = None
    try:
        session = streaming_stt.create_streaming_session(
            role=role,
            topic=topic,
            keywords=keywords,
            skills=skills,
        )
        await session.start()
    except stt.SttUnavailable as exc:
        logger.warning("Streaming STT unavailable on start: %s", exc)
        await websocket.send_json({"type": "unavailable", "detail": "Live transcription is temporarily unavailable."})
        if session is not None:
            await session.close()
        await websocket.close(code=1000)
        return
    except Exception:
        logger.exception("Streaming STT session failed to start")
        await websocket.send_json({"type": "error", "detail": "Live transcription encountered an error."})
        if session is not None:
            await session.close()
        await websocket.close(code=1011)
        return

    await websocket.send_json({"type": "ready", "provider": streaming_stt.streaming_provider()})

    turn_complete_event = asyncio.Event()
    close_requested = False

    async def forward_events() -> None:
        try:
            async for ev in session.events():
                if ev.type == "turn_complete":
                    turn_complete_event.set()
                await websocket.send_json(ev.to_payload())
        except Exception:
            logger.debug("WebSocket send stopped during STT event forward", exc_info=True)

    async def read_client() -> None:
        nonlocal close_requested
        while True:
            msg = await websocket.receive()
            if msg.get("type") == "websocket.disconnect":
                break
            chunk = msg.get("bytes")
            if chunk:
                try:
                    await session.send_pcm16(chunk)
                except stt.SttUnavailable as exc:
                    logger.warning("Streaming STT unavailable during audio send: %s", exc)
                    await websocket.send_json({"type": "unavailable", "detail": "Live transcription is temporarily unavailable."})
                    break
                continue
            raw_text = msg.get("text")
            if not raw_text:
                continue
            try:
                ctrl = json.loads(raw_text)
            except ValueError:
                continue
            if not isinstance(ctrl, dict):
                continue
            ctype = ctrl.get("type")
            if ctype == "flush":
                turn_complete_event.clear()
                flushed = await session.flush()
                if not flushed:
                    await websocket.send_json(
                        {"type": "turn_complete", "provider": streaming_stt.streaming_provider()}
                    )
            elif ctype == "ping":
                await websocket.send_json({"type": "pong"})
            elif ctype == "context":
                setter = getattr(session, "set_context", None)
                if callable(setter):
                    await setter(
                        role=str(ctrl.get("role") or "")[:120],
                        topic=str(ctrl.get("topic") or "")[:120],
                        keywords=ctrl.get("keywords"),
                        skills=ctrl.get("skills"),
                    )
            elif ctype == "close":
                turn_complete_event.clear()
                close_requested = await session.flush()
                break

    ev_task = asyncio.create_task(forward_events())
    try:
        await read_client()
        if close_requested and not turn_complete_event.is_set():
            try:
                await asyncio.wait_for(turn_complete_event.wait(), timeout=0.65)
            except TimeoutError:
                pass
    except WebSocketDisconnect:
        pass
    finally:
        ev_task.cancel()
        await asyncio.gather(ev_task, return_exceptions=True)
        await session.close()
        try:
            await websocket.close()
        except Exception:
            pass


@router.post("/interview/stt")
async def transcribe_speech(request: Request):
    """Transcribe a candidate's spoken answer segment using Gemini multimodal audio in the same environment as TTS."""
    email = await runtime.require_auth_email(request)
    if not runtime.rate_limit(f"stt:{email}", 120, 60_000):
        return JSONResponse(status_code=429, content={"error": "Too many transcription requests. Try again shortly."})
    if not stt.stt_enabled():
        return JSONResponse(status_code=503, content={"error": "Gemini voice transcription is not available."})

    content_type = (request.headers.get("content-type") or "").lower()
    role = ""
    question = ""
    topic = ""
    keywords: object = None
    skills: object = None
    mime_type = "audio/wav"
    audio_bytes = b""

    if "multipart/form-data" in content_type:
        try:
            form = await request.form()
        except Exception:
            raise HTTPException(status_code=400, detail="Invalid multipart form data.") from None
        upload = form.get("audio") or form.get("file")
        if upload is None or not hasattr(upload, "read"):
            raise HTTPException(status_code=400, detail="Send an audio file in the 'audio' field.")
        audio_bytes = await upload.read()
        mime_type = str(form.get("mimeType") or getattr(upload, "content_type", None) or "audio/wav")
        role = str(form.get("role") or "")
        question = str(form.get("question") or "")
        topic = str(form.get("topic") or "")
        keywords = form.get("keywords")
        skills = form.get("skills")
    else:
        try:
            body = await request.json()
        except Exception:
            raise HTTPException(status_code=400, detail="Send multipart audio or JSON with audioBase64.") from None
        if not isinstance(body, dict):
            raise HTTPException(status_code=400, detail="Send a JSON object with audioBase64.")
        raw_b64 = str(body.get("audioBase64") or body.get("audio") or "").strip()
        if not raw_b64:
            raise HTTPException(status_code=400, detail="audioBase64 is required.")
        if raw_b64.startswith("data:") and "," in raw_b64:
            header, raw_b64 = raw_b64.split(",", 1)
            if ";" in header and ":" in header:
                mime_type = header.split(":", 1)[1].split(";", 1)[0]
        try:
            audio_bytes = base64.b64decode(raw_b64, validate=True)
        except (binascii.Error, ValueError):
            raise HTTPException(status_code=400, detail="Invalid base64 audio payload.") from None
        mime_type = str(body.get("mimeType") or mime_type or "audio/wav")
        role = str(body.get("role") or "")
        question = str(body.get("question") or "")
        topic = str(body.get("topic") or "")
        keywords = body.get("keywords")
        skills = body.get("skills")

    if not audio_bytes:
        raise HTTPException(status_code=400, detail="Audio clip is empty.")

    try:
        result = await stt.transcribe_audio(
            audio_bytes,
            mime_type,
            role=role,
            question=question,
            topic=topic,
            keywords=keywords,
            skills=skills,
        )
    except ValueError as err:
        return JSONResponse(status_code=400, content={"error": str(err)})
    except stt.SttUnavailable:
        return JSONResponse(status_code=503, content={"error": "Gemini voice transcription is not available."})

    return {
        "text": result.text,
        "provider": result.provider,
        "model": result.model,
        "latencyMs": result.latency_ms,
    }
