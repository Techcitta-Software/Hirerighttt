"""Ava is the sole AI interviewer persona regardless of env overrides or candidate name."""

from app.services.interviewer_persona import choose_persona_id


def test_always_selects_ava_regardless_of_candidate_name_or_env():
    for avoid in ("Arjun Sharma", "Ava Rao", "Ananya Iyer", "Priya Nair", ""):
        for env_val in ("", "female", "male", "random"):
            env = {"INTERVIEWER_PERSONA": env_val} if env_val else {}
            assert choose_persona_id(env=env, rand=lambda: 0.1, avoid_name=avoid) == "female"
            assert choose_persona_id(env=env, rand=lambda: 0.9, avoid_name=avoid) == "female"
