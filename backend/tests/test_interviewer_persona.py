"""Matched interviewer personas: one of two interviewers per session; name, face and voice always match.

- Selection: 50/50 by default, INTERVIEWER_PERSONA=male|female forces one, and it is stored on the session (a reload /
  resume returns the same persona).
- Every interviewer line / prompt the server writes uses the persona's name (no hard-coded "Ava").
- /api/interview/tts speaks with the session persona's voice, decided on the server (a client "voice" is ignored).
No real database, LLM or TTS is used.
"""

from __future__ import annotations

import asyncio
import random

import pytest

from app.dispatch import api_dispatch
from app.routes import tts_node
from app.services import interviewer_persona as persona_mod
from app.services import tts
from tests.test_security_fixes import CONSENT, _auth, env  # noqa: F401  (pytest fixture)


# ------------------------------------------------------------------------------------------------ selection
def test_config_table_matches_names_genders_and_voices():
    assert persona_mod.PERSONAS["male"] == {"id": "male", "name": "Arjun", "gender": "male", "voice": "Charon"}
    assert persona_mod.PERSONAS["female"] == {"id": "female", "name": "Ananya", "gender": "female", "voice": "Erinome"}
    for p in persona_mod.PERSONAS.values():
        assert p["voice"] in tts.ALLOWED_VOICES


def test_random_selection_is_roughly_even():
    rng = random.Random(1234)
    picks = [persona_mod.choose_persona_id(env={}, rand=rng.random) for _ in range(2000)]
    males = picks.count("male")
    assert set(picks) == {"male", "female"}
    assert 850 < males < 1150


@pytest.mark.parametrize(
    "value,expected",
    [("male", {"male"}), ("female", {"female"}), ("MALE ", {"male"}), ("random", {"male", "female"}), ("bogus", {"male", "female"}), ("", {"male", "female"})],
)
def test_env_override(value, expected):
    rng = random.Random(7)
    picks = {persona_mod.choose_persona_id(env={"INTERVIEWER_PERSONA": value}, rand=rng.random) for _ in range(200)}
    assert picks == expected


def test_unknown_or_missing_persona_falls_back_to_the_default_voice():
    assert persona_mod.session_persona({})["name"] == "Ananya"
    assert persona_mod.get_persona("robot")["voice"] == "Erinome"
    legacy = {"id": "old"}
    assert persona_mod.ensure_session_persona(legacy)["id"] == "female"
    assert legacy["interviewerPersona"] == "female"


def test_interviewer_name_context():
    assert persona_mod.interviewer_name() == "Ananya"
    with persona_mod.use_interviewer_name("Arjun"):
        assert persona_mod.interviewer_name() == "Arjun"
    assert persona_mod.interviewer_name() == "Ananya"


# ------------------------------------------------------------------------------------------------ prompts / lines
def test_prompts_and_greeting_use_the_persona_name():
    from app.services import interview_api as ia
    from app.services import interview_llm_questions as lq
    from app.services import interview_nontech_questions as nt

    with persona_mod.use_interviewer_name("Arjun"):
        assert "I am Arjun" in ia.fresher_greeting()
        assert ia._fresher_question(1, "Priya", ["Python"], [])["text"].startswith("Thanks for joining today — I am Arjun")
        assert lq._system_prompt(turn=2, total=8, role="Dev", level="2 years").startswith("You are Arjun,")
        assert lq._batch_system_prompt(total=8, role="Dev", level="2 years", fresher=False).startswith("You are Arjun,")
        assert lq._jd_batch_system_prompt(total=9, role="Dev", level="2 years", tier="mid").startswith("You are Arjun,")
        assert nt.system_prompt(turn=1, total=8, role="Sales", level="2 years", fresher=False, purpose="x").startswith("You are Arjun,")
        assert nt.batch_system_prompt(total=8, role="Sales", level="2 years", fresher=False, skip="").startswith("You are Arjun,")
    with persona_mod.use_interviewer_name("Ananya"):
        assert lq._system_prompt(turn=2, total=8, role="Dev", level="2 years").startswith("You are Ananya,")


def test_no_hard_coded_ava_left_in_server_code():
    from pathlib import Path

    root = Path(__file__).resolve().parents[1] / "app"
    offenders = [
        str(p.relative_to(root))
        for p in root.rglob("*.py")
        if __import__("re").search(r"\bAva\b", p.read_text(encoding="utf-8"))
    ]
    assert offenders == []


def test_generation_entry_points_set_the_name(monkeypatch):
    from app.services import interview_api as ia
    from app.services import interview_llm_questions as lq

    seen: list[str] = []

    async def fake(_input):
        seen.append(persona_mod.interviewer_name())
        return {"text": "q"}

    monkeypatch.setattr(lq, "generate_adaptive_question_llm", fake)
    monkeypatch.setattr(lq, "generate_adaptive_question_batch_llm", fake)
    asyncio.run(ia.generate_adaptive_question({"interviewerName": "Arjun"}))
    asyncio.run(ia.generate_adaptive_question_batch({"interviewerName": "Ananya"}))
    asyncio.run(ia.generate_adaptive_question({}))
    assert seen == ["Arjun", "Ananya", "Ananya"]


# ------------------------------------------------------------------------------------------------ endpoints
@pytest.fixture
def named_batch(monkeypatch):
    calls: list[dict] = []

    async def fake_batch(payload):
        calls.append({**payload, "_name": persona_mod.interviewer_name()})
        qs = [{"text": f"Question {i} about your resume work in detail?", "category": "Technical", "keywords": []} for i in range(1, 7)]
        return {"questions": qs, "totalTurns": 6}

    monkeypatch.setattr(api_dispatch.ia, "generate_adaptive_question_batch", fake_batch)
    persona_mod.clear_session_cache()
    return calls


def _start(client, **body):
    return client.post("/api/interview/start", headers=_auth("tok-cand"), json={"consent": CONSENT, "role": "Dev", **body})


@pytest.mark.parametrize("forced,name,voice", [("male", "Arjun", "Charon"), ("female", "Ananya", "Erinome")])
def test_start_stores_and_returns_a_stable_persona(env, named_batch, monkeypatch, forced, name, voice):
    client, db, _ = env
    monkeypatch.setenv("INTERVIEWER_PERSONA", forced)
    first = _start(client)
    assert first.status_code == 200, first.text
    body = first.json()
    assert body["persona"] == {"id": forced, "name": name, "gender": forced, "voice": voice}
    assert db["interviewSessions"][body["sessionId"]]["interviewerPersona"] == forced
    # The questions were generated in the persona's name.
    assert named_batch[0]["interviewerName"] == name

    # Reload / resume: same session, same persona, even if the override changed meanwhile.
    monkeypatch.setenv("INTERVIEWER_PERSONA", "female" if forced == "male" else "male")
    again = _start(client).json()
    assert again["sessionId"] == body["sessionId"]
    assert again["persona"] == body["persona"]
    entered = client.post("/api/interview/enter", headers=_auth("tok-cand"), json={"sessionId": body["sessionId"]})
    assert entered.json()["persona"] == body["persona"]


def test_random_mode_assigns_one_persona_per_session(env, named_batch, monkeypatch):
    client, db, _ = env
    monkeypatch.setenv("INTERVIEWER_PERSONA", "random")
    monkeypatch.setattr(persona_mod.random, "random", lambda: 0.1)  # < 0.5 -> male
    body = _start(client).json()
    assert body["persona"]["name"] == "Arjun"
    monkeypatch.setattr(persona_mod.random, "random", lambda: 0.9)
    assert _start(client).json()["persona"]["name"] == "Arjun"  # the same session keeps its persona


def test_legacy_session_without_persona_keeps_the_default(env, named_batch, monkeypatch):
    client, db, _ = env
    monkeypatch.setenv("INTERVIEWER_PERSONA", "male")
    sid = _start(client).json()["sessionId"]
    db["interviewSessions"][sid].pop("interviewerPersona")
    persona_mod.clear_session_cache()
    again = _start(client).json()
    assert again["sessionId"] == sid and again["persona"]["name"] == "Ananya"
    assert db["interviewSessions"][sid]["interviewerPersona"] == "female"


# ------------------------------------------------------------------------------------------------ TTS voice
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


@pytest.mark.parametrize("forced,voice", [("male", "Charon"), ("female", "Erinome")])
def test_tts_voice_comes_from_the_session_persona(env, named_batch, fake_tts, monkeypatch, forced, voice):
    client, db, _ = env
    monkeypatch.delenv("TTS_VOICE", raising=False)
    monkeypatch.setenv("INTERVIEWER_PERSONA", forced)
    sid = _start(client).json()["sessionId"]
    # A client-chosen voice is ignored: the session decides.
    res = client.post("/api/interview/tts", headers=_auth("tok-cand"), json={"text": "Hello there.", "sessionId": sid, "voice": "Puck"})
    assert res.status_code == 200, res.text
    # Not cached (another API instance): the session row is read.
    persona_mod.clear_session_cache()
    client.post("/api/interview/tts", headers=_auth("tok-cand"), json={"text": "Next.", "sessionId": sid})
    assert fake_tts == [voice, voice]


def test_tts_without_a_usable_session_uses_the_default_voice(env, named_batch, fake_tts, monkeypatch):
    client, db, _ = env
    monkeypatch.delenv("TTS_VOICE", raising=False)
    monkeypatch.setenv("INTERVIEWER_PERSONA", "male")
    sid = _start(client).json()["sessionId"]
    persona_mod.clear_session_cache()
    client.post("/api/interview/tts", headers=_auth("tok-cand"), json={"text": "Hi one.", "voice": "Charon"})
    client.post("/api/interview/tts", headers=_auth("tok-cand"), json={"text": "Hi two.", "sessionId": "nope"})
    # Someone else's session never lends its voice.
    client.post("/api/interview/tts", headers=_auth("tok-emp"), json={"text": "Hi three.", "sessionId": sid})
    assert fake_tts == ["Erinome", "Erinome", "Erinome"]


def test_session_voice_helper_cache_is_per_owner():
    persona_mod.clear_session_cache()
    persona_mod.remember_session_persona("s1", "a@x.test", "male")
    assert persona_mod.cached_session_persona("s1", "a@x.test") == "male"
    assert persona_mod.cached_session_persona("s1", "b@x.test") is None
    assert asyncio.run(tts_node.session_voice("s1", "a@x.test")) == "Charon"
    persona_mod.clear_session_cache()


def test_short_fixed_lines_are_generated_once_per_voice(env, named_batch, fake_tts, monkeypatch):
    """"Got it." is the same for every candidate: the second request is served from the shared cache."""
    client, db, _ = env
    monkeypatch.delenv("TTS_VOICE", raising=False)
    first = client.post("/api/interview/tts", headers=_auth("tok-cand"), json={"text": "Got it."})
    second = client.post("/api/interview/tts", headers=_auth("tok-cand"), json={"text": "Got it."})
    assert first.status_code == second.status_code == 200
    assert first.content == second.content and first.content
    assert fake_tts == ["Erinome"]  # generated once
    # A long, unique line (a question) is never cached.
    long_line = "Walk me through how you would design a rate limiter for a public API used by many tenants. " * 2
    client.post("/api/interview/tts", headers=_auth("tok-cand"), json={"text": long_line})
    client.post("/api/interview/tts", headers=_auth("tok-cand"), json={"text": long_line})
    assert fake_tts == ["Erinome", "Erinome", "Erinome"]
