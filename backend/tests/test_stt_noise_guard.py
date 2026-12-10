import asyncio

from app.services.proctoring.persist_flags import persist_proctoring_flags
from app.services.stt import clean_deepgram_transcript, parse_transcript_payload


def test_stt_noise_and_hallucination_guards():
    assert parse_transcript_payload('{"text": "[background noise]"}') == ""
    assert parse_transcript_payload('{"text": "Thanks for watching!"}') == ""
    assert parse_transcript_payload('{"text": "you"}') == ""
    assert parse_transcript_payload('{"text": "hmm..."}') == ""
    assert parse_transcript_payload('{"text": "I built a FastAPI service with Redis caching."}') == (
        "I built a FastAPI service with Redis caching."
    )

    assert clean_deepgram_transcript("thanks for watching", confidence=0.9) == ""
    assert clean_deepgram_transcript("you", confidence=0.85) == ""
    assert clean_deepgram_transcript("ok", confidence=0.55) == ""
    assert clean_deepgram_transcript("React hooks manage state.", confidence=0.92) == "React hooks manage state."


def test_persist_proctoring_flags_marks_deviated_on_multi_person():
    out = asyncio.run(
        persist_proctoring_flags(
            tenant_id="platform",
            session_id="sess-dev-1",
            flagged_sections=[
                {
                    "id": "flag_multi_1_20",
                    "type": "MULTI_FACE",
                    "severity": "high",
                    "startSec": 2.0,
                    "endSec": 5.0,
                    "durationSec": 3.0,
                }
            ],
        )
    )
    assert out["status"] == "DEVIATED"
    assert out["deviated"] is True
    assert out["counts"]["multiplePeople"] == 1
    assert out["counts"]["total"] == 1
