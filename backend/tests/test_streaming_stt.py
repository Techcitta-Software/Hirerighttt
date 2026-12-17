"""Streaming STT service & FastAPI WebSocket tests (Gemini Live primary + Deepgram Nova-3 adapter)."""

from __future__ import annotations

import asyncio
import base64
import json

import pytest
from fastapi import HTTPException

from app.server import runtime
from app.services import gemini_client, streaming_stt, stt


class FakeUpstreamWs:
    def __init__(self, script=None):
        self.sent: list[object] = []
        self.closed = False
        self._incoming: asyncio.Queue[object] = asyncio.Queue()
        self._script = script

    async def send(self, data):
        self.sent.append(data)
        if self._script is not None:
            await self._script(self, data)

    async def recv(self):
        item = await self._incoming.get()
        if isinstance(item, Exception):
            raise item
        return item

    async def close(self):
        self.closed = True
        await self._incoming.put(RuntimeError("closed"))

    async def push(self, payload):
        await self._incoming.put(json.dumps(payload) if isinstance(payload, dict) else payload)


@pytest.fixture(autouse=True)
def _reset(monkeypatch):
    gemini_client.reset_health()
    for name in (
        "GEMINI_API_KEY",
        "GEMINI_API_KEY_2",
        "STT_ENABLED",
        "STT_STREAM_ENABLED",
        "STT_STREAM_PROVIDER",
        "STT_LIVE_MODEL",
        "STT_LIVE_SILENCE_MS",
        "DEEPGRAM_API_KEY",
        "PUBLIC_API_URL",
        "RENDER_EXTERNAL_URL",
    ):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("GEMINI_API_KEY", "key-one")


def test_ws_token_sign_verify_and_expiry():
    tok = streaming_stt.create_stt_ws_token("alice@example.com", ttl_seconds=60)
    assert streaming_stt.verify_stt_ws_token(tok) == "alice@example.com"
    assert streaming_stt.verify_stt_ws_token(tok + "x") is None
    assert streaming_stt.verify_stt_ws_token("badtoken") is None

    expired = streaming_stt.create_stt_ws_token("alice@example.com", ttl_seconds=30)
    raw, sig = expired.rsplit(".", 1)
    assert streaming_stt.verify_stt_ws_token(f"{raw}a.{sig}") is None


def test_provider_selection_and_message_parsers(monkeypatch):
    assert streaming_stt.streaming_provider() == "deepgram"
    assert streaming_stt.streaming_stt_enabled() is False
    monkeypatch.setenv("STT_LIVE_MODEL", "gemini-live-test")
    assert streaming_stt.streaming_provider() == "gemini"
    assert streaming_stt.streaming_stt_enabled() is True
    monkeypatch.delenv("STT_LIVE_MODEL", raising=False)

    monkeypatch.setenv("STT_STREAM_PROVIDER", "deepgram")
    assert streaming_stt.streaming_provider() == "deepgram"
    assert streaming_stt.streaming_stt_enabled() is False
    monkeypatch.setenv("DEEPGRAM_API_KEY", "dg-test-key")
    assert streaming_stt.streaming_stt_enabled() is True

    evs = streaming_stt._parse_gemini_live_message(
        {
            "voiceActivity": {"type": "ACTIVITY_START"},
            "serverContent": {
                "interimInputTranscription": {"text": "We built"},
                "inputTranscription": {"text": "We built FastAPI APIs."},
                "generationComplete": True,
            },
        },
        model="gemini-live-test",
        skills=["FastAPI"],
    )
    assert [e.type for e in evs] == ["activity_start", "interim", "final", "turn_complete"]
    assert evs[2].text == "We built FastAPI APIs."

    dg_evs = streaming_stt._parse_deepgram_message(
        {
            "type": "Results",
            "is_final": True,
            "speech_final": True,
            "channel": {"alternatives": [{"transcript": "Deployed with Kubernetes.", "confidence": 0.96}]},
        },
        model="nova-3",
        skills=["Kubernetes"],
    )
    assert [(e.type, e.text, e.provider) for e in dg_evs] == [
        ("final", "Deployed with Kubernetes.", "deepgram"),
        ("turn_complete", "", "deepgram"),
    ]

    # Finalize flush with from_finalize=True emits turn_complete cleanly even with empty trailing audio
    fin_evs = streaming_stt._parse_deepgram_message(
        {
            "type": "Results",
            "is_final": True,
            "speech_final": False,
            "from_finalize": True,
            "channel": {"alternatives": [{"transcript": ""}]},
        },
        model="nova-3",
    )
    assert [(e.type, e.text) for e in fin_evs] == [("turn_complete", "")]

    # Low-confidence acoustic noise bursts (< 0.30) must not hallucinate spurious words
    noisy_evs = streaming_stt._parse_deepgram_message(
        {
            "type": "Results",
            "is_final": True,
            "speech_final": True,
            "channel": {"alternatives": [{"transcript": "thank you", "confidence": 0.14}]},
        },
        model="nova-3",
    )
    assert [(e.type, e.text) for e in noisy_evs] == [("turn_complete", "")]


def test_gemini_live_session_lifecycle_key_failover_and_reconnect(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY_2", "key-two")

    async def scenario():
        ws_two = FakeUpstreamWs()
        connects: list[str] = []

        async def script(ws, raw):
            msg = json.loads(raw)
            if "setup" in msg:
                await ws.push({"setupComplete": {}})
            elif "realtimeInput" in msg:
                ri = msg["realtimeInput"]
                if "audio" in ri:
                    await ws.push({"voiceActivity": {"type": "ACTIVITY_START"}})
                    await ws.push({"serverContent": {"interimInputTranscription": {"text": "Hello"}}})
                elif ri.get("audioStreamEnd"):
                    await ws.push(
                        {
                            "serverContent": {
                                "inputTranscription": {"text": "Hello FastAPI"},
                                "generationComplete": True,
                            }
                        }
                    )

        ws_two._script = script

        async def fake_connect(url, **_kw):
            connects.append(url)
            if len(connects) == 1:
                raise RuntimeError("transient first key error")
            return ws_two

        session = streaming_stt.GeminiLiveSttSession(
            role="Backend Engineer",
            skills=["FastAPI", "PostgreSQL"],
            model="gemini-live-test",
            ws_connector=fake_connect,
        )
        await session.start()
        assert len(connects) == 2

        await session.send_pcm16(b"\x10\x20" * 1600)
        assert await session.flush() is True

        seen = []
        async for ev in session.events():
            seen.append((ev.type, ev.text))
            if ev.type == "turn_complete":
                break
        await session.close()
        assert seen == [
            ("activity_start", ""),
            ("interim", "Hello"),
            ("final", "Hello FastAPI"),
            ("turn_complete", ""),
        ]

        # Check raw sent audio payload was base64 16kHz PCM
        audio_msgs = [
            json.loads(s)["realtimeInput"]["audio"]
            for s in ws_two.sent
            if isinstance(s, str) and '"audio":' in s
        ]
        assert audio_msgs[0]["mimeType"] == "audio/pcm;rate=16000"
        assert base64.b64decode(audio_msgs[0]["data"]) == b"\x10\x20" * 1600

    asyncio.run(scenario())


def test_ws_token_route_and_websocket_bridge(client, monkeypatch):
    assert client.get("/api/interview/stt/ws-token").status_code == 401
    monkeypatch.setenv("STT_LIVE_MODEL", "gemini-live-test")

    async def fake_auth(request):
        if request.headers.get("authorization") != "Bearer tok":
            raise HTTPException(status_code=401, detail="Unauthorized")
        return "cand@example.com"

    monkeypatch.setattr(runtime, "require_auth_email", fake_auth)
    monkeypatch.setattr(runtime, "rate_limit", lambda *_a, **_kw: True)
    monkeypatch.setattr(
        runtime,
        "load_db",
        lambda: {"users": [{"id": "c1", "email": "cand@example.com", "status": "active", "role": "jobseeker"}]},
    )
    monkeypatch.setenv("RENDER_EXTERNAL_URL", "https://api.example.com")

    tok_res = client.get("/api/interview/stt/ws-token", headers={"authorization": "Bearer tok"})
    assert tok_res.status_code == 200
    body = tok_res.json()
    assert body["enabled"] is True
    assert body["provider"] == "gemini"
    assert body["streamPath"] == "/api/interview/stt/stream"
    assert body["wsUrl"] == "wss://api.example.com/api/interview/stt/stream"
    signed_tok = body["token"]
    assert streaming_stt.verify_stt_ws_token(signed_tok) == "cand@example.com"

    # Unauthenticated WS rejected cleanly with 4401
    with pytest.raises(Exception):
        with client.websocket_connect("/api/interview/stt/stream?token=invalid"):
            pass

    class FakeSession:
        def __init__(self, **_kw):
            self._q: asyncio.Queue[streaming_stt.StreamTranscriptEvent | None] = asyncio.Queue()
            self._has_audio = False

        async def start(self):
            return None

        async def send_pcm16(self, pcm: bytes):
            self._has_audio = True
            await self._q.put(streaming_stt.StreamTranscriptEvent(type="activity_start", provider="gemini"))
            await self._q.put(
                streaming_stt.StreamTranscriptEvent(
                    type="interim",
                    text=f"pcm:{len(pcm)}",
                    model="gemini-live-test",
                    provider="gemini",
                )
            )

        async def set_context(self, **_kw):
            return None

        async def flush(self):
            await self._q.put(
                streaming_stt.StreamTranscriptEvent(
                    type="final",
                    text="Built Python WebSockets.",
                    provider="gemini",
                    model="gemini-live-test",
                )
            )
            await self._q.put(
                streaming_stt.StreamTranscriptEvent(type="turn_complete", provider="gemini")
            )
            return True

        async def close(self):
            await self._q.put(None)

        async def events(self):
            while True:
                item = await self._q.get()
                if item is None:
                    break
                yield item

    monkeypatch.setattr(streaming_stt, "create_streaming_session", lambda **kw: FakeSession(**kw))

    with client.websocket_connect(f"/api/interview/stt/stream?token={signed_tok}&role=Backend") as ws:
        ready = ws.receive_json()
        assert ready == {"type": "ready", "provider": "gemini"}

        ws.send_text(json.dumps({"type": "ping"}))
        assert ws.receive_json() == {"type": "pong"}

        ws.send_bytes(b"\x01\x02" * 1600)
        assert ws.receive_json()["type"] == "activity_start"
        interim = ws.receive_json()
        assert interim["type"] == "interim"
        assert interim["text"] == "pcm:3200"

        ws.send_text(json.dumps({"type": "flush"}))
        final_ev = ws.receive_json()
        assert final_ev["type"] == "final"
        assert final_ev["text"] == "Built Python WebSockets."
        assert ws.receive_json()["type"] == "turn_complete"


def test_deepgram_session_close_cancels_recv_task_cleanly(monkeypatch):
    monkeypatch.setenv("DEEPGRAM_API_KEY", "dg-test-key")

    class FakeDgWs:
        def __init__(self):
            self.sent: list[object] = []
            self.closed = False
            self._incoming: asyncio.Queue[object] = asyncio.Queue()

        async def send(self, data):
            self.sent.append(data)

        async def recv(self):
            item = await self._incoming.get()
            if isinstance(item, Exception):
                raise item
            return item

        async def close(self):
            self.closed = True
            await self._incoming.put(RuntimeError("closed"))

    connect_urls: list[str] = []
    sockets: list[FakeDgWs] = []

    async def fake_connect(url, **_kw):
        connect_urls.append(url)
        sock = FakeDgWs()
        sockets.append(sock)
        return sock

    async def scenario():
        sess = streaming_stt.DeepgramNova3SttSession(
            skills=["FastAPI", "PostgreSQL"],
            ws_connector=fake_connect,
        )
        await sess.start()
        assert len(sess._recv_tasks) == 1
        assert sess._keepalive_task is not None
        assert "model=nova-3" in connect_urls[0]
        assert "language=en-IN" in connect_urls[0]
        assert "numerals=true" in connect_urls[0]
        assert "no_delay=true" in connect_urls[0]
        assert "endpointing=1200" in connect_urls[0]
        assert "utterance_end_ms=1500" in connect_urls[0]
        assert "keyterm=FastAPI" in connect_urls[0]

        await sess.set_context(role="SRE", skills=["Kubernetes", "Docker"])
        assert any('"type": "Configure"' in str(s) and '"Kubernetes"' in str(s) for s in sockets[0].sent)

        # Simulate upstream idle drop followed by transparent reconnect on next PCM16 chunk
        await sockets[0]._incoming.put(RuntimeError("NET-0001"))
        await asyncio.sleep(0.02)
        await sess.send_pcm16(b"\x01\x02" * 800)
        assert len(connect_urls) == 2
        assert b"\x01\x02" * 800 in sockets[1].sent

        await sess.close()
        assert not sess._recv_tasks
        assert sess._keepalive_task is None
        assert sockets[1].closed is True
        assert any('"CloseStream"' in str(s) for s in sockets[1].sent)

    asyncio.run(scenario())


def test_deepgram_escalates_to_unavailable_on_repeated_failures(monkeypatch):
    monkeypatch.setenv("DEEPGRAM_API_KEY", "dg-test-key")

    class ErrorDgWs:
        def __init__(self, fail_send=False):
            self._incoming: asyncio.Queue[object] = asyncio.Queue()
            self._fail_send = fail_send

        async def send(self, _data):
            if self._fail_send:
                raise RuntimeError("socket write failure")

        async def recv(self):
            item = await self._incoming.get()
            if isinstance(item, Exception):
                raise item
            return item

        async def close(self):
            await self._incoming.put(RuntimeError("closed"))

    async def scenario():
        ws = ErrorDgWs()

        async def fake_connect(_url, **_kw):
            return ws

        sess = streaming_stt.DeepgramNova3SttSession(ws_connector=fake_connect)
        await sess.start()
        # 1st error emits 'error'; 2nd consecutive error escalates to 'unavailable' for Tier 2 fallback
        await ws._incoming.put(json.dumps({"type": "Error", "description": "temporary error"}))
        await ws._incoming.put(json.dumps({"type": "Error", "description": "deepgram quota"}))

        ev1 = await asyncio.wait_for(sess._queue.get(), timeout=2)
        ev2 = await asyncio.wait_for(sess._queue.get(), timeout=2)
        assert ev1.type == "error"
        assert ev2.type == "unavailable"
        assert "deepgram quota" in ev2.detail
        await sess.close()

        # Reconnect send failure must raise stt.SttUnavailable so tts_node emits 'unavailable'
        async def bad_connect(_url, **_kw):
            return ErrorDgWs(fail_send=True)

        sess2 = streaming_stt.DeepgramNova3SttSession(ws_connector=bad_connect)
        await sess2.start()
        with pytest.raises(stt.SttUnavailable):
            await sess2.send_pcm16(b"\x01\x02" * 400)
        await sess2.close()

    asyncio.run(scenario())
