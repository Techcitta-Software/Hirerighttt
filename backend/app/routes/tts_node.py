from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse, StreamingResponse

import asyncio

from app.server import runtime
from app.services import interviewer_persona as persona_mod
from app.services import tts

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
