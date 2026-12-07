from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse, StreamingResponse

import asyncio
import base64
import binascii

from app.server import runtime
from app.services import interviewer_persona as persona_mod
from app.services import stt, tts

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


@router.get("/interview/tts/status")
async def tts_status(request: Request) -> dict:
    await runtime.require_auth_email(request)
    return {"enabled": tts.tts_enabled(), "voice": tts.resolve_voice(), "sampleRate": tts.SAMPLE_RATE}


@router.post("/interview/tts")
async def speak(request: Request):
    """Stream the interviewer's voice for `text` as raw 16-bit PCM (mono, 24 kHz)."""
    email = await runtime.require_auth_email(request)
    if not runtime.rate_limit(f"tts:{email}", 90, 60_000):
        return JSONResponse(status_code=429, content={"error": "Too many voice requests. Try again shortly."})
    if not tts.tts_enabled():
        return JSONResponse(status_code=503, content={"error": "Neural voice is not available."})
    try:
        body = await request.json()
    except Exception:
        raise HTTPException(status_code=400, detail="Send JSON with a text field.")
    if not isinstance(body, dict):  # a JSON list / string here was an AttributeError -> 500
        raise HTTPException(status_code=400, detail="Send JSON with a text field.")
    text = tts.clean_text(body.get("text"))
    if not text:
        raise HTTPException(status_code=400, detail="Nothing to say.")
    headers = {"X-Audio-Format": "pcm_s16le", "X-Sample-Rate": str(tts.SAMPLE_RATE), "Cache-Control": "no-store"}
    # The voice comes from the session's interviewer persona; a "voice" field in the body is ignored.
    voice = await session_voice(body.get("sessionId"), email)
    hit = tts.cached_speech(voice, text) if tts.cacheable(text) else None
    if hit is not None:
        return StreamingResponse(iter([hit]), media_type="application/octet-stream", headers=headers)
    try:
        first, rest, close = await tts.open_speech(text, voice)
    except tts.TtsUnavailable:
        # The browser reads this status and switches to the device voice immediately.
        return JSONResponse(status_code=503, content={"error": "Neural voice is not available."})

    async def audio():
        kept: list[bytes] | None = [first] if tts.cacheable(text) else None
        complete = False
        try:
            yield first
            async for chunk in rest:
                if kept is not None:
                    kept.append(chunk)
                yield chunk
            complete = True
        finally:
            await close()
            if complete and kept is not None:
                tts.remember_speech(voice, text, b"".join(kept))

    return StreamingResponse(audio(), media_type="application/octet-stream", headers=headers)


@router.get("/interview/stt/status")
async def stt_status(request: Request) -> dict:
    await runtime.require_auth_email(request)
    return {"enabled": stt.stt_enabled(), "provider": "gemini"}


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
    skills: object = None
    mime_type = "audio/wav"
    audio_bytes = b""

    if "multipart/form-data" in content_type:
        form = await request.form()
        upload = form.get("audio") or form.get("file")
        if upload is None or not hasattr(upload, "read"):
            raise HTTPException(status_code=400, detail="Send an audio file in the 'audio' field.")
        audio_bytes = await upload.read()
        mime_type = str(form.get("mimeType") or getattr(upload, "content_type", None) or "audio/wav")
        role = str(form.get("role") or "")
        question = str(form.get("question") or "")
        skills = form.get("skills")
    else:
        try:
            body = await request.json()
        except Exception:
            raise HTTPException(status_code=400, detail="Send multipart audio or JSON with audioBase64.")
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
            raise HTTPException(status_code=400, detail="Invalid base64 audio payload.")
        mime_type = str(body.get("mimeType") or mime_type or "audio/wav")
        role = str(body.get("role") or "")
        question = str(body.get("question") or "")
        skills = body.get("skills")

    if not audio_bytes:
        raise HTTPException(status_code=400, detail="Audio clip is empty.")

    try:
        result = await stt.transcribe_audio(
            audio_bytes,
            mime_type,
            role=role,
            question=question,
            skills=skills,
        )
    except ValueError as err:
        return JSONResponse(status_code=400, content={"error": str(err)})
    except stt.SttUnavailable:
        return JSONResponse(status_code=503, content={"error": "Gemini voice transcription is not available."})

    return {
        "text": result.text,
        "provider": "gemini",
        "model": result.model,
        "latencyMs": result.latency_ms,
    }
