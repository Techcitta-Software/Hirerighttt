"""The interviewer never has the candidate's own first name."""

from app.services.interviewer_persona import choose_persona_id


def test_candidate_named_arjun_gets_ananya():
    for roll in (0.1, 0.9):
        assert choose_persona_id(env={}, rand=lambda r=roll: r, avoid_name="Arjun Sharma") == "female"


def test_candidate_named_ananya_gets_arjun_even_with_a_female_override():
    assert choose_persona_id(env={"INTERVIEWER_PERSONA": "female"}, avoid_name="ananya rao") == "male"


def test_other_names_keep_the_normal_choice():
    assert choose_persona_id(env={}, rand=lambda: 0.1, avoid_name="Priya Nair") == "male"
    assert choose_persona_id(env={}, rand=lambda: 0.9, avoid_name="") == "female"
