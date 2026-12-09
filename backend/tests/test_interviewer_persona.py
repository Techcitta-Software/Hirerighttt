"""Single interviewer persona (Ava): always uses Erinome voice and female portrait; never Arjun or Ananya."""

from __future__ import annotations

import asyncio

import pytest

from app.dispatch import api_dispatch
from app.routes import tts_node
from app.services import interviewer_persona as persona_mod
from app.services import tts
from tests.test_security_fixes import CONSENT, _auth, env  # noqa: F401  (pytest fixture)


def test_config_table_has_only_ava_with_erinome_voice():
    assert list(persona_mod.PERSONAS.keys()) == ["female"]
    assert persona_mod.PERSONAS["female"] == {"id": "female", "name": "Ava", "gender": "female", "voice": "Erinome"}
    assert persona_mod.PERSONAS["female"]["voice"] in tts.ALLOWED_VOICES


@pytest.mark.parametrize("value", ["male", "female", "random", "bogus", ""])
def test_persona_selection_always_returns_ava(value):
    assert persona_mod.choose_persona_id(env={"INTERVIEWER_PERSONA": value}, avoid_name="Ava") == "female"


def test_legacy_male_or_unknown_session_normalizes_to_ava():
    assert persona_mod.session_persona({})["name"] == "Ava"
    assert persona_mod.get_persona("male")["name"] == "Ava"
    assert persona_mod.get_persona("male")["voice"] == "Erinome"
    legacy = {"id": "old", "interviewerPersona": "male"}
    assert persona_mod.ensure_session_persona(legacy)["name"] == "Ava"
    assert legacy["interviewerPersona"] == "female"


def test_interviewer_name_context():
    assert persona_mod.interviewer_name() == "Ava"
    with persona_mod.use_interviewer_name("Ava"):
        assert persona_mod.interviewer_name() == "Ava"
    assert persona_mod.interviewer_name() == "Ava"


def test_prompts_and_greeting_use_ava():
    from app.services import interview_api as ia
    from app.services import interview_llm_questions as lq
    from app.services import interview_nontech_questions as nt

    assert "I am Ava" in ia.fresher_greeting()
    assert ia._fresher_question(1, "Priya", ["Python"], [])["text"].startswith("Thanks for joining today — I am Ava")
    assert lq._system_prompt(turn=2, total=8, role="Dev", level="2 years").startswith("You are Ava,")
    assert lq._batch_system_prompt(total=8, role="Dev", level="2 years", fresher=False).startswith("You are Ava,")
    assert lq._jd_batch_system_prompt(total=9, role="Dev", level="2 years", tier="mid").startswith("You are Ava,")
    assert nt.system_prompt(turn=1, total=8, role="Sales", level="2 years", fresher=False, purpose="x").startswith(
        "You are Ava,"
    )
    assert nt.batch_system_prompt(
        total=8, role="Sales", level="2 years", fresher=False, skip=""
    ).startswith("You are Ava,")


def test_no_arjun_or_ananya_interviewer_persona_left():
    assert "male" not in persona_mod.PERSONAS
    assert persona_mod.DEFAULT_PERSONA_ID == "female"
    assert persona_mod.get_persona(None)["name"] == "Ava"


def test_generation_entry_points_default_to_ava(monkeypatch):
    from app.services import interview_api as ia
    from app.services import interview_llm_questions as lq

    seen: list[str] = []

    async def fake(_input):
        seen.append(persona_mod.interviewer_name())
        return {"text": "q"}

    monkeypatch.setattr(lq, "generate_adaptive_question_llm", fake)
    monkeypatch.setattr(lq, "generate_adaptive_question_batch_llm", fake)
    asyncio.run(ia.generate_adaptive_question({"interviewerName": "Ava"}))
    asyncio.run(ia.generate_adaptive_question_batch({"interviewerName": "Ava"}))
    asyncio.run(ia.generate_adaptive_question({}))
    assert seen == ["Ava", "Ava", "Ava"]


@pytest.fixture
def named_batch(monkeypatch):
    calls: list[dict] = []

    async def fake_batch(payload):
        calls.append({**payload, "_name": persona_mod.interviewer_name()})
        qs = [
            {"text": f"Question {i} about your resume work in detail?", "category": "Technical", "keywords": []}
            for i in range(1, 7)
        ]
        return {"questions": qs, "totalTurns": 6}

    monkeypatch.setattr(api_dispatch.ia, "generate_adaptive_question_batch", fake_batch)
    persona_mod.clear_session_cache()
    return calls


def _start(client, **body):
    return client.post("/api/interview/start", headers=_auth("tok-cand"), json={"consent": CONSENT, "role": "Dev", **body})


@pytest.mark.parametrize("forced", ["male", "female", "random"])
def test_start_and_enter_always_return_ava_with_erinome_voice(env, named_batch, monkeypatch, forced):
    client, db, _ = env
    monkeypatch.setenv("INTERVIEWER_PERSONA", forced)
    first = _start(client)
    assert first.status_code == 200, first.text
    body = first.json()
    assert body["persona"] == {"id": "female", "name": "Ava", "gender": "female", "voice": "Erinome"}
    assert db["interviewSessions"][body["sessionId"]]["interviewerPersona"] == "female"
    assert named_batch[0]["interviewerName"] == "Ava"

    again = _start(client).json()
    assert again["sessionId"] == body["sessionId"]
    assert again["persona"] == body["persona"]
    entered = client.post("/api/interview/enter", headers=_auth("tok-cand"), json={"sessionId": body["sessionId"]})
    assert entered.json()["persona"] == body["persona"]


@pytest.fixture
def fake_tts(monkeypatch):
    voices: list[str | None] = []

    async def fake_open(text, voice=None, **_k):
        voices.append(voice)

        async def rest():
            if False:
                yield b""

        async def close():
            return None

        return b"\x00\x00", rest(), close

    monkeypatch.setattr(tts, "tts_enabled", lambda: True)
    monkeypatch.setattr(tts, "open_speech", fake_open)
    tts.clear_speech_cache()
    return voices


def test_tts_voice_always_uses_erinome_even_when_client_requests_charon(env, named_batch, fake_tts, monkeypatch):
    client, db, _ = env
    monkeypatch.delenv("TTS_VOICE", raising=False)
    monkeypatch.setenv("INTERVIEWER_PERSONA", "male")
    sid = _start(client).json()["sessionId"]
    res = client.post("/api/interview/tts", headers=_auth("tok-cand"), json={"text": "Hello there.", "sessionId": sid, "voice": "Charon"})
    assert res.status_code == 200, res.text
    persona_mod.clear_session_cache()
    client.post("/api/interview/tts", headers=_auth("tok-cand"), json={"text": "Next.", "sessionId": sid})
    client.post("/api/interview/tts", headers=_auth("tok-cand"), json={"text": "Unknown session.", "sessionId": "nope"})
    assert fake_tts == ["Erinome", "Erinome", "Erinome"]


def test_session_voice_helper_normalizes_male_cache_entry_to_erinome():
    persona_mod.clear_session_cache()
    persona_mod.remember_session_persona("s1", "a@x.test", "male")
    assert persona_mod.cached_session_persona("s1", "a@x.test") == "female"
    assert asyncio.run(tts_node.session_voice("s1", "a@x.test")) == "Erinome"
