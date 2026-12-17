"""Edge-case tests for STT, TTS, and Interview Lifecycle."""

from __future__ import annotations

import asyncio
import base64
from datetime import datetime, timedelta, timezone
import json

import httpx
import pytest

from app.routes import interview_routes
from app.services import gemini_client, stt, tts
from tests.test_security_fixes import CONSENT, _auth, env  # noqa: F401  (pytest fixture)


# ── Shared helpers & isolation ────────────────────────────────────────────────


class FakeDeepgramResponse:
    def __init__(self, status_code: int, body: dict | None = None):
        self.status_code = status_code
        self._body = body if body is not None else {}
        self.is_success = 200 <= status_code < 300

    def json(self):
        return self._body


class FakeDeepgramHttp:
    def __init__(self, handler):
        self.handler = handler
        self.calls: list[dict] = []

    async def post(self, url, headers=None, content=None, timeout=None):
        self.calls.append({"url": url, "headers": headers, "content": content, "timeout": timeout})
        result = self.handler(len(self.calls), url)
        if isinstance(result, BaseException):
            raise result
        return result


class FakeTtsResponse:
    def __init__(self, status_code: int, lines: list[str] | None = None):
        self.status_code = status_code
        self._lines = lines or []
        self.closed = False

    async def aiter_lines(self):
        for line in self._lines:
            yield line

    async def aclose(self):
        self.closed = True


class FakeTtsHttp:
    def __init__(self, handler):
        self.handler = handler
        self.attempts: list[tuple[str, str]] = []

    def build_request(self, method, url, params=None, headers=None, json=None):
        return {"url": url, "key": (headers or {}).get("x-goog-api-key", ""), "body": json}

    async def send(self, request, stream=False):
        model = request["url"].rsplit("/", 1)[1].split(":")[0]
        self.attempts.append((request["key"], model))
        result = self.handler(request["key"], model)
        if isinstance(result, BaseException):
            raise result
        return result


def _sse_audio(*chunks: bytes) -> list[str]:
    return [
        "data: "
        + json.dumps(
            {
                "candidates": [
                    {
                        "content": {
                            "parts": [
                                {"inlineData": {"mimeType": "audio/l16", "data": base64.b64encode(c).decode()}}
                            ]
                        }
                    }
                ]
            }
        )
        for c in chunks
    ]


@pytest.fixture(autouse=True)
def _reset_stt_and_tts_state(monkeypatch):
    stt._deepgram_down_until = 0.0
    gemini_client.reset_health()
    tts._key_until.clear()
    tts._model_until.clear()
    tts.clear_speech_cache(clear_memory_only=True)
    for var in (
        "DEEPGRAM_API_KEY",
        "DEEPGRAM_STT_MODEL",
        "DEEPGRAM_LANGUAGE",
        "STT_STREAM_PROVIDER",
        "STT_ENABLED",
        "GEMINI_API_KEY",
        "GEMINI_API_KEY_2",
        "GEMINI_API_KEYS",
        "TTS_MODEL",
        "TTS_FALLBACK_MODELS",
        "TTS_VOICE",
        "TTS_ENABLED",
    ):
        monkeypatch.delenv(var, raising=False)
    yield
    stt._deepgram_down_until = 0.0
    tts._key_until.clear()
    tts._model_until.clear()
    tts.clear_speech_cache(clear_memory_only=True)


# ── 1. clean_deepgram_transcript edge cases ───────────────────────────────────


@pytest.mark.parametrize(
    "filler",
    ["ok", "okay", "yeah", "yes", "no", "yep", "nope", "uh", "um", "hmm", "hm", "mhm", "ah", "oh", "hi", "hey", "bye"],
)
def test_clean_deepgram_transcript_drops_low_confidence_fillers(filler):
    assert stt.clean_deepgram_transcript(filler, confidence=0.55) == ""
    assert stt.clean_deepgram_transcript(f"  {filler.upper()}! ", confidence=0.55) == ""


@pytest.mark.parametrize("term", ["SQL", "AWS", "Go", "C++", "Git", "AI", "ML", "UI"])
def test_clean_deepgram_transcript_preserves_short_technical_answers_at_055(term):
    assert stt.clean_deepgram_transcript(term, confidence=0.55) == term


def test_clean_deepgram_transcript_threshold_and_skills_edge_cases():
    # Below DEEPGRAM_MIN_CONFIDENCE (0.30) even technical terms are dropped.
    assert stt.clean_deepgram_transcript("SQL", confidence=0.29) == ""
    # At or above 0.72, single-word conversational acknowledgements are kept.
    assert stt.clean_deepgram_transcript("ok", confidence=0.72) == "ok"
    assert stt.clean_deepgram_transcript("yeah", confidence=0.85) == "yeah"
    # Multi-word utterances containing filler words are not single-word glitches.
    assert stt.clean_deepgram_transcript("ok sure", confidence=0.55) == "ok sure"
    # Prompt echoes (when >=2 skills match the entire transcript) and noise/silence placeholders are dropped.
    assert stt.clean_deepgram_transcript("SQL, AWS", confidence=0.95, skills=["SQL", "AWS"]) == ""
    assert stt.clean_deepgram_transcript("[silence]", confidence=0.95) == ""
    assert stt.clean_deepgram_transcript("00:05", confidence=0.95) == ""
    assert stt.clean_deepgram_transcript("...", confidence=0.95) == ""


# ── 2. transcribe_audio_deepgram cooldown & fast-fail edge cases ──────────────


@pytest.mark.parametrize("status_code", [401, 403])
def test_deepgram_auth_errors_set_cooldown_and_fast_fail_subsequent_calls(monkeypatch, status_code):
    monkeypatch.setenv("DEEPGRAM_API_KEY", "dg-bad-key")
    http = FakeDeepgramHttp(lambda _attempt, _url: FakeDeepgramResponse(status_code))

    # First call fails fast on attempt 1 (no retry) and sets _deepgram_down_until.
    with pytest.raises(stt.SttUnavailable, match=f"HTTP {status_code}"):
        asyncio.run(stt.transcribe_audio_deepgram(b"RIFFdata", "audio/wav", client=http))
    assert len(http.calls) == 1
    assert stt._deepgram_down_until > 0.0

    # Subsequent call fast-fails in cooldown without touching HTTP.
    with pytest.raises(stt.SttUnavailable, match="cooldown"):
        asyncio.run(stt.transcribe_audio_deepgram(b"RIFFdata", "audio/wav", client=http))
    assert len(http.calls) == 1


def test_deepgram_400_fails_fast_without_setting_cooldown(monkeypatch):
    monkeypatch.setenv("DEEPGRAM_API_KEY", "dg-key")
    http = FakeDeepgramHttp(lambda _attempt, _url: FakeDeepgramResponse(400))

    with pytest.raises(stt.SttUnavailable, match="HTTP 400"):
        asyncio.run(stt.transcribe_audio_deepgram(b"bad", "audio/wav", client=http))
    assert len(http.calls) == 1
    assert stt._deepgram_down_until == 0.0


def test_deepgram_timeout_retries_once_then_sets_cooldown_and_fast_fails(monkeypatch):
    monkeypatch.setenv("DEEPGRAM_API_KEY", "dg-key")
    http = FakeDeepgramHttp(lambda _attempt, _url: httpx.ReadTimeout("timed out"))

    with pytest.raises(stt.SttUnavailable, match="ReadTimeout"):
        asyncio.run(stt.transcribe_audio_deepgram(b"RIFFdata", "audio/wav", client=http))
    # Attempt 1 + 1 retry = 2 HTTP calls.
    assert len(http.calls) == 2
    assert stt._deepgram_down_until > 0.0

    # Subsequent call fast-fails immediately without stalling or hitting HTTP.
    with pytest.raises(stt.SttUnavailable, match="cooldown"):
        asyncio.run(stt.transcribe_audio_deepgram(b"RIFFdata", "audio/wav", client=http))
    assert len(http.calls) == 2


def test_deepgram_transient_timeout_recovers_on_retry_without_cooldown(monkeypatch):
    monkeypatch.setenv("DEEPGRAM_API_KEY", "dg-key")

    def handler(attempt, _url):
        if attempt == 1:
            return httpx.ConnectTimeout("transient")
        return FakeDeepgramResponse(
            200,
            {"results": {"channels": [{"alternatives": [{"transcript": "SQL", "confidence": 0.55}]}]}},
        )

    http = FakeDeepgramHttp(handler)
    res = asyncio.run(stt.transcribe_audio_deepgram(b"RIFFdata", "audio/wav", client=http))
    assert res.text == "SQL"
    assert res.provider == "deepgram"
    assert len(http.calls) == 2
    assert stt._deepgram_down_until == 0.0


# ── 3. TTS edge cases ─────────────────────────────────────────────────────────


def test_tts_401_and_404_cooldowns_and_concurrent_coalescing(monkeypatch):
    monkeypatch.setattr(tts, "_shared_cache_enabled", lambda: False)
    monkeypatch.setenv("GEMINI_API_KEY", "tts-key-1")
    monkeypatch.setenv("GEMINI_API_KEY_2", "tts-key-2")

    def handler(key, model):
        if key == "tts-key-1":
            return FakeTtsResponse(401)  # key-1 gets 15-min cooldown
        if model == tts.DEFAULT_MODEL:
            return FakeTtsResponse(404)  # primary model gets 30-min cooldown
        return FakeTtsResponse(200, _sse_audio(b"\x01\x00", b"\x02\x00"))

    client1 = FakeTtsHttp(handler)

    async def _run_coalesced():
        return await asyncio.gather(
            tts.synthesize_speech("Tell me about SQL.", client=client1),
            tts.synthesize_speech("Tell me about SQL.", client=client1),
        )

    audio1, audio2 = asyncio.run(_run_coalesced())
    assert audio1 == b"\x01\x00\x02\x00"
    assert audio2 == b"\x01\x00\x02\x00"
    # Coalescing: only 1 open_speech flow ran; it skipped key-1 (401) and model-1 (404) to succeed.
    assert (0 in tts._key_until) and (tts.DEFAULT_MODEL in tts._model_until)

    # Next open_speech call bypasses cache and skips the cooled-down key-1 and primary model.
    client2 = FakeTtsHttp(handler)

    async def _run_second():
        first, rest, close = await tts.open_speech("Tell me about SQL.", client=client2)
        out = first
        async for chunk in rest:
            out += chunk
        await close()
        return out

    audio3 = asyncio.run(_run_second())
    assert audio3 == b"\x01\x00\x02\x00"
    assert client2.attempts == [("tts-key-2", tts.DEFAULT_FALLBACK_MODELS[0])]


def test_tts_empty_text_and_invalid_voice():
    assert tts.resolve_voice("invalid-voice-name") == tts.DEFAULT_VOICE
    with pytest.raises(tts.TtsUnavailable, match="empty text"):
        asyncio.run(tts.open_speech("   \n\t  "))


# ── 4. score_interview & interview lifecycle edge cases ───────────────────────


def _start_session(client, role="Backend Engineer", level="1-3 years"):
    res = client.post(
        "/api/interview/start",
        headers=_auth("tok-cand"),
        json={"consent": CONSENT, "role": role, "level": level},
    )
    assert res.status_code == 200, res.text
    return res.json()


def test_score_interview_rejects_zero_answers_and_handles_all_empty_answers(env):
    client, db, _pool = env
    started = _start_session(client)
    sid = started["sessionId"]
    qs = started["questions"][:4]
    db["interviewSessions"][sid]["questions"] = qs

    # Completely empty answers list -> 400 (at least one answer required).
    no_ans = client.post(
        "/api/interview/score",
        headers=_auth("tok-cand"),
        json={"sessionId": sid, "questions": qs, "answers": []},
    )
    assert no_ans.status_code == 400
    assert db["interviewSessions"][sid]["status"] != "completed"

    # Whitespace/empty answers matching question slots -> 200 with 0/100 report, and idempotent on retry.
    scored = client.post(
        "/api/interview/score",
        headers=_auth("tok-cand"),
        json={"sessionId": sid, "questions": qs, "answers": ["   ", "", "\n", ""]},
    )
    assert scored.status_code == 200, scored.text
    body = scored.json()
    assert body["interview"]["overall"] == 0
    assert db["interviewSessions"][sid]["status"] == "completed"
    assert db["interviewSessions"][sid]["billing"] == "free"

    retry = client.post(
        "/api/interview/score",
        headers=_auth("tok-cand"),
        json={"sessionId": sid, "questions": qs, "answers": ["Attempt to overwrite"]},
    )
    assert retry.status_code == 200
    assert retry.json().get("alreadyScored") is True
    assert retry.json()["interview"]["overall"] == 0


def test_score_interview_partial_answers_prefers_server_recorded_and_caps_early_stop(env):
    client, db, _pool = env
    started = _start_session(client)
    sid = started["sessionId"]
    qs = started["questions"][:6]
    db["interviewSessions"][sid]["questions"] = qs

    # Candidate records only 2 answers out of 6 questions.
    r1 = client.post(
        "/api/interview/answer",
        headers=_auth("tok-cand"),
        json={"sessionId": sid, "questionIndex": 0, "question": qs[0], "answer": "Built REST APIs in Python and FastAPI."},
    )
    assert r1.status_code == 200
    r2 = client.post(
        "/api/interview/answer",
        headers=_auth("tok-cand"),
        json={"sessionId": sid, "questionIndex": 1, "question": qs[1], "answer": "Used PostgreSQL indexes and Redis caching."},
    )
    assert r2.status_code == 200

    # At scoring time, client tries to tamper with answer 0 and sends a 3rd final answer.
    res = client.post(
        "/api/interview/score",
        headers=_auth("tok-cand"),
        json={
            "sessionId": sid,
            "questions": qs,
            "answers": ["Tampered answer 0", "Tampered answer 1", "Handled final turn with SQL."],
        },
    )
    assert res.status_code == 200, res.text
    session = db["interviewSessions"][sid]
    assert session["status"] == "completed"
    # Server-recorded answers win for turns 0 and 1; client's answer is used for unrecorded turn 2.
    assert session["answers"] == [
        "Built REST APIs in Python and FastAPI.",
        "Used PostgreSQL indexes and Redis caching.",
        "Handled final turn with SQL.",
    ]
    assert len(session["questions"]) == 3
    # Early stop (3 of 7 planned questions) cannot score artificially high.
    assert res.json()["interview"]["overall"] <= 60


def test_score_interview_preserves_claimed_billing_across_stale_reads(env, monkeypatch):
    client, db, _pool = env
    started = _start_session(client)
    sid = started["sessionId"]
    qs = started["questions"][:2]
    db["interviewSessions"][sid]["questions"] = qs
    assert db["interviewSessions"][sid]["status"] == "pending"
    assert db["interviewSessions"][sid].get("billing") is None

    # Simulate a stale read where `read_fresh_interview_session` after activation returns a copy without `billing`,
    # and `mutate_interview_session` sees `latest` without `billing`.
    orig_read_fresh = interview_routes.read_fresh_interview_session
    orig_mutate = interview_routes.mutate_interview_session
    read_count = 0

    async def stale_second_read(db_arg, session_id_arg, email_arg):
        nonlocal read_count
        read_count += 1
        sess = await orig_read_fresh(db_arg, session_id_arg, email_arg)
        if read_count == 2 and isinstance(sess, dict):
            copy = dict(sess)
            copy.pop("billing", None)
            return copy
        return sess

    async def stale_mutate_billing(db_arg, session_id_arg, email_arg, fn):
        def _wrapped(latest: dict):
            latest.pop("billing", None)
            return fn(latest)

        return await orig_mutate(db_arg, session_id_arg, email_arg, _wrapped)

    monkeypatch.setattr(interview_routes, "read_fresh_interview_session", stale_second_read)
    monkeypatch.setattr(interview_routes, "mutate_interview_session", stale_mutate_billing)

    res = client.post(
        "/api/interview/score",
        headers=_auth("tok-cand"),
        json={"sessionId": sid, "questions": qs, "answers": ["Answer 1", "Answer 2"]},
    )
    assert res.status_code == 200, res.text
    assert db["interviewSessions"][sid]["status"] == "completed"
    assert db["interviewSessions"][sid]["billing"] == "free"


def test_score_interview_rejects_stale_and_abandoned_sessions(env):
    client, db, _pool = env
    started = _start_session(client)
    sid = started["sessionId"]
    qs = started["questions"][:2]

    # Stale session (> 6 hours old) -> 410 SESSION_EXPIRED.
    db["interviewSessions"][sid]["startedAt"] = (
        datetime.now(timezone.utc) - timedelta(hours=7)
    ).isoformat().replace("+00:00", "Z")
    stale_res = client.post(
        "/api/interview/score",
        headers=_auth("tok-cand"),
        json={"sessionId": sid, "questions": qs, "answers": ["A1", "A2"]},
    )
    assert stale_res.status_code == 410
    assert stale_res.json()["code"] == "SESSION_EXPIRED"

    # Abandoned session -> 410 SESSION_ABANDONED.
    db["interviewSessions"][sid]["status"] = "abandoned"
    abandoned_res = client.post(
        "/api/interview/score",
        headers=_auth("tok-cand"),
        json={"sessionId": sid, "questions": qs, "answers": ["A1", "A2"]},
    )
    assert abandoned_res.status_code == 410
    assert abandoned_res.json()["code"] == "SESSION_ABANDONED"
