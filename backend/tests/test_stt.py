"""Gemini STT service & route tests: key/model failover, context prompt, silence filtering, multipart & JSON."""

from __future__ import annotations

import asyncio
import base64
import json
import struct

import pytest
from fastapi import HTTPException

from app.server import runtime
from app.services import gemini_client, stt


class FakeJsonResponse:
    def __init__(self, status: int, body: dict | None = None, headers: dict[str, str] | None = None):
        self.status_code = status
        self._body = body if body is not None else {}
        self.headers = headers or {"content-type": "application/json"}
        self.is_success = 200 <= status < 300
        self.text = json.dumps(self._body)

    def json(self):
        return self._body


class FakeGeminiHttp:
    def __init__(self, script):
        self.script = script
        self.calls: list[dict] = []

    async def post(self, url, headers=None, json=None, **_kwargs):
        model = url.rsplit("/", 1)[1].split(":")[0]
        key = (headers or {}).get("x-goog-api-key", "")
        self.calls.append({"url": url, "model": model, "key": key, "body": json})
        return self.script(key, model, json)


def _pcm_wav(samples: list[int], sample_rate: int = 16000) -> bytes:
    pcm = struct.pack(f"<{len(samples)}h", *samples)
    return (
        b"RIFF"
        + struct.pack("<I", 36 + len(pcm))
        + b"WAVEfmt "
        + struct.pack("<IHHIIHH", 16, 1, 1, sample_rate, sample_rate * 2, 2, 16)
        + b"data"
        + struct.pack("<I", len(pcm))
        + pcm
    )


@pytest.fixture(autouse=True)
def _reset(monkeypatch):
    gemini_client.reset_health()
    gemini_client._no_thinking_config.clear()
    for name in (
        "GEMINI_API_KEY",
        "GOOGLE_API_KEY",
        "GEMINI_API_KEYS",
        "STT_MODEL",
        "STT_FALLBACK_MODELS",
        "STT_ENABLED",
        "PRIMARY_MODEL",
        "FAST_MODEL",
    ):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("GEMINI_API_KEY", "key-one")
    monkeypatch.setenv("GEMINI_API_KEY_2", "key-two")


def test_transcribe_audio_sends_inline_audio_with_context():
    http = FakeGeminiHttp(
        lambda k, m, body: FakeJsonResponse(
            200,
            {"candidates": [{"content": {"parts": [{"text": json.dumps({"text": "We migrated PostgreSQL to AWS RDS."})}]}}]},
        )
    )
    res = asyncio.run(
        stt.transcribe_audio(
            b"RIFF\x00\x00\x00\x00WAVEfmt ",
            "audio/wav;codecs=pcm",
            role="Backend Engineer",
            question="Tell me about a database migration.",
            skills=["PostgreSQL", "AWS RDS"],
            client=http,
        )
    )
    assert res.text == "We migrated PostgreSQL to AWS RDS."
    assert res.model == "gemini-3.5-flash-lite"
    assert stt.stt_models() == ["gemini-3.5-flash-lite", "gemini-flash-lite-latest"]
    assert len(http.calls) == 1
    assert http.calls[0]["body"]["generationConfig"].get("thinkingConfig") == {"thinkingLevel": "minimal"}
    sent_parts = http.calls[0]["body"]["contents"][0]["parts"]
    assert sent_parts[0]["inlineData"]["mimeType"] == "audio/wav"
    assert base64.b64decode(sent_parts[0]["inlineData"]["data"]) == b"RIFF\x00\x00\x00\x00WAVEfmt "
    assert "PostgreSQL" in sent_parts[1]["text"]
    assert "database migration" not in sent_parts[1]["text"]


def test_transcribe_audio_fails_over_to_flash_lite_latest_without_thinking_config():
    def script(key, model, body):
        if model == "gemini-3.5-flash-lite":
            return FakeJsonResponse(503, {"error": {"status": "UNAVAILABLE"}})
        assert model == "gemini-flash-lite-latest"
        assert "thinkingConfig" not in body.get("generationConfig", {})
        return FakeJsonResponse(200, {"candidates": [{"content": {"parts": [{"text": '{"text": "Handled failover."}'}]}}]})

    http = FakeGeminiHttp(script)
    res = asyncio.run(stt.transcribe_audio(b"wavbytes", "audio/wav", client=http))
    assert res.text == "Handled failover."
    assert res.model == "gemini-flash-lite-latest"


def test_transcribe_audio_fails_over_on_rate_limit():
    def script(key, model, _body):
        if key == "key-one":
            return FakeJsonResponse(429, {"error": {"status": "RESOURCE_EXHAUSTED"}})
        return FakeJsonResponse(200, {"candidates": [{"content": {"parts": [{"text": '{"text": "Hello world."}'}]}}]})

    http = FakeGeminiHttp(script)
    res = asyncio.run(stt.transcribe_audio(b"wavbytes", "audio/wav", client=http))
    assert res.text == "Hello world."
    assert [c["key"] for c in http.calls][:2] == ["key-one", "key-two"]


def test_transcribe_audio_filters_silence_and_unavailable_cases(monkeypatch):
    assert stt.parse_transcript_payload('{"text": "[silence]"}') == ""
    assert stt.parse_transcript_payload('{"text": "No speech detected."}') == ""
    assert stt.parse_transcript_payload('{"text": "00:00"}') == ""
    assert stt.parse_transcript_payload('{"text": "PostgreSQL, Docker"}', skills=["PostgreSQL", "Docker"]) == ""
    assert stt.parse_transcript_payload('```json\n{"text": "Used FastAPI and Redis."}\n```') == "Used FastAPI and Redis."

    silent_http = FakeGeminiHttp(lambda *_a: FakeJsonResponse(200, {"candidates": [{"content": {"parts": [{"text": '{"text": "hallucinated"}'}]}}]}))
    silent_res = asyncio.run(stt.transcribe_audio(_pcm_wav([0] * 1600), "audio/wav", client=silent_http))
    assert silent_res.text == ""
    assert silent_res.model == "silence-gate"
    assert silent_http.calls == []

    # Low ambient hum (150 amplitude) must be dropped locally before invoking Gemini (prevents phantom hallucinations)
    hum_samples = [150 if i % 2 == 0 else -150 for i in range(16000)]
    hum_res = asyncio.run(stt.transcribe_audio(_pcm_wav(hum_samples), "audio/wav", client=silent_http))
    assert hum_res.text == ""
    assert hum_res.model == "silence-gate"
    assert silent_http.calls == []

    http = FakeGeminiHttp(lambda k, m, _b: FakeJsonResponse(429, {"error": {"status": "RESOURCE_EXHAUSTED"}}))
    with pytest.raises(stt.SttUnavailable):
        asyncio.run(stt.transcribe_audio(b"wavbytes", "audio/wav", client=http))

    monkeypatch.setenv("STT_ENABLED", "false")
    assert stt.stt_enabled() is False
    with pytest.raises(stt.SttUnavailable):
        asyncio.run(stt.transcribe_audio(b"wavbytes", "audio/wav", client=http))


def test_stt_routes_require_auth_and_transcribe_multipart_and_json(client, monkeypatch):
    assert client.get("/api/interview/stt/status").status_code == 401
    assert client.post("/api/interview/stt", json={"audioBase64": "YWJj"}).status_code == 401

    async def fake_auth(request):
        if request.headers.get("authorization") != "Bearer tok":
            raise HTTPException(status_code=401, detail="Unauthorized")
        return "cand@example.com"

    monkeypatch.setattr(runtime, "require_auth_email", fake_auth)
    monkeypatch.setattr(runtime, "rate_limit", lambda *_a, **_kw: True)

    status_res = client.get("/api/interview/stt/status", headers={"authorization": "Bearer tok"})
    assert status_res.status_code == 200
    assert status_res.json() == {"enabled": True, "provider": "gemini"}

    async def fake_transcribe(audio_bytes, mime_type="audio/wav", **_kw):
        assert audio_bytes == b"RIFFtest"
        assert mime_type.startswith("audio/wav")
        return stt.SttResult(text="I built microservices in FastAPI.", model="gemini-3.1-flash-lite", latency_ms=120)

    monkeypatch.setattr(stt, "transcribe_audio", fake_transcribe)

    mp = client.post(
        "/api/interview/stt",
        headers={"authorization": "Bearer tok"},
        files={"audio": ("seg.wav", b"RIFFtest", "audio/wav")},
        data={"role": "Backend Engineer", "question": "Tell me about FastAPI."},
    )
    assert mp.status_code == 200, mp.text
    assert mp.json()["text"] == "I built microservices in FastAPI."
    assert mp.json()["provider"] == "gemini"

    js = client.post(
        "/api/interview/stt",
        headers={"authorization": "Bearer tok"},
        json={"audioBase64": base64.b64encode(b"RIFFtest").decode("ascii"), "mimeType": "audio/wav"},
    )
    assert js.status_code == 200, js.text
    assert js.json()["text"] == "I built microservices in FastAPI."

    bad = client.post(
        "/api/interview/stt",
        headers={"authorization": "Bearer tok"},
        files={"audio": ("empty.wav", b"", "audio/wav")},
    )
    assert bad.status_code == 400
