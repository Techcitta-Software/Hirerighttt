"""Theory turns ask about a specific concept inside a skill, AI/ML resumes get technical interviews, and a retake with
the same resume does not repeat earlier questions."""

from __future__ import annotations

import asyncio
import json

import pytest

from app.services import interview_llm_questions as ilq
from app.services.interview_question_model import classify_question_model
from app.services.interview_session_lifecycle import previous_question_texts, previous_subtopics
from app.services.interview_skill_subtopics import is_too_broad, similar_to_any

ML_SKILLS = ["Machine Learning", "Deep Learning", "NLP", "LangChain", "LLMs", "Scikit-learn", "Generative AI"]


@pytest.mark.parametrize(
    "jobs",
    [
        [{"title": "AI Associate Engineer", "company": "Acme Software Private Limited"}],
        [{"title": "India", "company": "Acme Software"}],  # a mis-parsed title must not flip the track
        [],
    ],
)
def test_ai_ml_resume_is_technical(jobs):
    assert classify_question_model({"workExperiences": jobs, "skills": ML_SKILLS})["questionModel"] == "technical"


def test_sales_resume_stays_non_technical():
    profile = {"workExperiences": [{"title": "Sales Executive", "company": "X"}], "skills": ["Negotiation", "CRM"]}
    assert classify_question_model(profile)["questionModel"] == "non_technical"


@pytest.mark.parametrize(
    "text",
    [
        "Why would you use machine learning?",
        "What are the benefits of machine learning?",
        "What is machine learning?",
        "Explain machine learning.",
        "How does Machine Learning work in practice, and when would you choose it over a simpler option?",
    ],
)
def test_broad_questions_are_rejected(text):
    assert is_too_broad(text, "Machine Learning")


@pytest.mark.parametrize(
    "text, sub",
    [
        ("What is the difference between L1 and L2 regularisation, and when would you choose each?", "L1 vs L2 regularisation"),
        ("How does dropout reduce overfitting in a deep network?", "dropout"),
        ("How does a HashMap handle hash collisions internally?", ""),
    ],
)
def test_specific_questions_pass(text, sub):
    assert not is_too_broad(text, "Machine Learning", sub)


def test_similar_to_any_catches_rewording():
    prev = ["What is the difference between L1 and L2 regularisation, and when would you choose one over the other?"]
    assert similar_to_any("What is the difference between L1 and L2 regularisation and when would you choose one?", prev)
    assert not similar_to_any("How does dropout reduce overfitting in a deep network?", prev)


def test_previous_question_texts_skips_prepared_and_placeholders():
    items = [
        ("a", {"status": "completed", "questions": [
            {"text": "What is the difference between L1 and L2 regularisation?"},
            {"text": "", "focus": "pending-fallback"},
            {"text": "Thank you for your time today. That is all from my side.", "focus": "structured-closing"},
        ]}),
        ("b", {"status": "pending", "questions": [{"text": "A prepared question that was never asked at all."}]}),
    ]
    assert previous_question_texts(items) == ["What is the difference between L1 and L2 regularisation?"]


def test_theory_plan_lets_the_ai_choose_the_subtopic():
    plan = ilq._turn_plan(total=8, fresher=False, role_skills=["Machine Learning", "Python", "SQL"])
    assert "YOU choose ONE narrow sub-topic inside Machine Learning" in plan[2]
    assert "Do NOT ask what Machine Learning is" in plan[2]
    assert "previousSubtopics" in plan[3]


def test_no_question_text_is_defined_in_code():
    import app.services.interview_skill_subtopics as mod

    assert not hasattr(mod, "_BANK") and not hasattr(mod, "pick_subtopics")


def test_previous_subtopics_from_finished_sessions():
    items = [
        ("a", {"status": "completed", "questions": [{"text": "q one long enough here", "subtopic": "L1 vs L2 regularisation"}]}),
        ("b", {"status": "pending", "questions": [{"text": "q two long enough here", "subtopic": "dropout"}]}),
    ]
    assert previous_subtopics(items) == ["L1 vs L2 regularisation"]


def test_batch_offline_fallback_is_never_broad(monkeypatch):
    """Gemini returns nothing: the fallback still asks for a specific technique, never "why use X"."""

    async def empty(*_a, **_k):
        return ""

    monkeypatch.setattr(ilq, "_gemini_generate", empty)
    monkeypatch.setattr("app.services.interview_api.llm_configured", lambda: True)
    monkeypatch.setattr(ilq, "_resume_grounded_role_skills", lambda *_a, **_k: ["Machine Learning", "Python", "SQL"])
    res = asyncio.run(
        ilq.generate_adaptive_question_batch_llm(
            {
                "profile": {"workExperiences": [{"title": "AI Associate Engineer", "company": "Acme"}], "skills": ML_SKILLS},
                "ctx": {"skills": ML_SKILLS, "jobs": [], "resumeSnippet": ""},
                "role": "AI Engineer",
                "level": "1–3 years",
                "fresher": False,
                "varietySeed": "seed-1",
            }
        )
    )["questions"]
    for q, skill in zip(res[1:4], ["Machine Learning", "Python", "SQL"]):
        assert skill in q["text"] and not is_too_broad(q["text"], skill)
    assert len({q["text"] for q in res[1:4]}) == 3


def test_batch_keeps_ai_subtopic_and_rejects_broad_repeated_and_reused(monkeypatch):
    seen_payloads = []

    async def fake(system, user, **_k):
        payload = json.loads(user)
        seen_payloads.append(payload)
        retry = len(seen_payloads) > 1
        out = []
        for t in payload["turns"]:
            n = t["turnNumber"]
            q = {"text": f"Walk me through the real project work you did here, turn {n}, in detail?", "category": "Experience"}
            if n == 2:
                q = (
                    {"text": "How does dropout reduce overfitting, and why is it off at inference?", "category": "Technical", "subtopic": "dropout"}
                    if retry
                    else {"text": "Why would you use machine learning in a project?", "category": "Technical", "subtopic": "machine learning"}
                )
            if n == 3:
                q = (
                    {"text": "How do Python generators differ from lists in memory use?", "category": "Technical", "subtopic": "generators"}
                    if retry
                    else {"text": "What is the difference between L1 and L2 regularisation, and when would you choose one over the other?", "category": "Technical", "subtopic": "L1 vs L2 regularisation"}
                )
            if n == 4:
                q = (
                    {"text": "How does a composite index change which SQL queries are fast?", "category": "Technical", "subtopic": "composite indexes"}
                    if retry
                    else {"text": "How does the GIL affect threads in Python programs today?", "category": "Technical", "subtopic": "GIL"}
                )
            out.append({"turnNumber": n, "question": q})
        return json.dumps({"questions": out})

    monkeypatch.setattr(ilq, "_gemini_generate", fake)
    monkeypatch.setattr("app.services.interview_api.llm_configured", lambda: True)
    monkeypatch.setattr(ilq, "_resume_grounded_role_skills", lambda *_a, **_k: ["Machine Learning", "Python", "SQL"])
    res = asyncio.run(
        ilq.generate_adaptive_question_batch_llm(
            {
                "profile": {"workExperiences": [{"title": "AI Engineer", "company": "Acme"}], "skills": ML_SKILLS},
                "ctx": {"skills": ML_SKILLS, "jobs": [], "resumeSnippet": ""},
                "role": "AI Engineer",
                "level": "1–3 years",
                "fresher": False,
                "varietySeed": "z",
                "previousQuestions": [
                    "What is the difference between L1 and L2 regularisation, and when would you choose one over the other?"
                ],
                "previousSubtopics": ["GIL"],
            }
        )
    )["questions"]
    assert seen_payloads[0]["previousSubtopics"] == ["GIL"]
    assert [q.get("subtopic") for q in res[1:4]] == ["dropout", "generators", "composite indexes"]


def test_same_skill_is_not_asked_twice():
    assert ilq._same_skill("Python Programming", "Python")
    assert ilq._same_skill("Machine Learning Fundamentals", "machine learning")
    assert not ilq._same_skill("Python", "SQL")


def test_retake_non_technical_plan_avoids_earlier_scenarios():
    from app.services.interview_question_model import resume_question_anchors

    anchors = resume_question_anchors(
        {"workExperiences": [{"title": "Sales Executive", "company": "Gamma Retail"}], "skills": ["Negotiation"]}, fresher=False
    )
    previous = [
        "When you receive a new lead, what criteria do you use to qualify them?",
        "A key account tells you two weeks before renewal that they are talking to another vendor.",
        "Describe a time a buyer raised a serious objection late in a deal.",
        "Tell me about a quarter when you were behind target.",
    ]
    plan = ilq._fresh_nontech_plan(anchors, "s1", previous)
    used = {str(m.get("anchor")) for m in plan.values() if m.get("kind") in ("knowledge", "scenario", "star")}
    assert not used & {"qualif", "renewal", "objection", "target"}


def test_nontech_seed_varies_the_plan():
    from app.services.interview_question_model import resume_question_anchors

    anchors = resume_question_anchors(
        {"workExperiences": [{"title": "Sales Executive", "company": "Gamma Retail"}], "skills": ["Negotiation"]}, fresher=False
    )
    plans = {
        tuple(m.get("anchor") for m in ilq._fresh_nontech_plan(anchors, seed, []).values()) for seed in ("a", "b", "c", "d")
    }
    assert len(plans) > 1


def test_backup_questions_rotate_past_earlier_interviews():
    asked: list[str] = []
    for _ in range(4):
        q = ilq._technical_fallback_question(turn=2, purpose="", role="AI Engineer", prior=asked, skill_name="Machine Learning")
        assert q["text"] not in asked
        asked.append(q["text"])
    openings = []
    for _ in range(4):
        q = ilq._technical_fallback_question(turn=1, purpose="", role="AI Engineer", prior=openings)
        assert q["text"] not in openings
        openings.append(q["text"])


def test_live_question_rejects_earlier_interview_repeat(monkeypatch):
    """The live follow-up turn gets the earlier interviews too and throws away a repeat."""
    old = "What is the difference between L1 and L2 regularisation, and when would you choose one over the other?"
    seen_payloads = []
    replies = iter([
        json.dumps({"question": {"text": old, "category": "Technical"}}),
        json.dumps({"question": {"text": "You said the churn model drifted. How did you notice the drift, and what did you change?", "category": "Problem Solving"}}),
    ])

    async def fake(system, user, **_k):
        seen_payloads.append(json.loads(user))
        return next(replies)

    monkeypatch.setattr(ilq, "_gemini_generate", fake)
    monkeypatch.setattr("app.services.interview_api.llm_configured", lambda: True)
    q = asyncio.run(
        ilq.generate_adaptive_question_llm(
            {
                "profile": {"workExperiences": [{"title": "AI Engineer", "company": "Acme"}], "skills": ML_SKILLS},
                "ctx": {"skills": ML_SKILLS, "jobs": [], "resumeSnippet": ""},
                "role": "AI Engineer",
                "level": "1 year",
                "totalTurns": 5,
                "history": [{"question": {"text": "Opening question about the work at Acme."}, "answer": "I built a churn model."}],
                "lastAnswer": "The churn model drifted.",
                "previousQuestions": [old],
            }
        )
    )
    assert seen_payloads[0]["previouslyAsked"] == [old]
    assert q["text"] != old


def test_one_completed_interview_per_job_application():
    from app.services.interview_session_lifecycle import completed_job_interview_exists

    items = [("a", {"status": "completed", "contextKey": "app:42", "applicationId": "42"})]
    assert completed_job_interview_exists(items, context_key="app:42", application_id="42")
    assert completed_job_interview_exists(items, context_key="other", application_id="42")
    assert not completed_job_interview_exists(items, context_key="app:7", application_id="7")
    assert not completed_job_interview_exists(
        [("b", {"status": "active", "contextKey": "app:42"})], context_key="app:42", application_id="42"
    )


def test_opening_is_a_background_question_that_varies_per_interview():
    plans = {ilq._turn_plan(total=8, fresher=False, role_skills=["Python"], seed=str(i))[1] for i in range(30)}
    assert len(plans) > 1  # not the same first question for everyone
    for p in plans:
        assert "BACKGROUND" in p and "tell me about yourself" in p.lower()  # (forbidden phrase is named in the rule)
    fresher = ilq._turn_plan(total=7, fresher=True, role_skills=["Python"], seed="x")[1]
    assert "BACKGROUND" in fresher


def test_backup_opening_is_personal_and_rotates():
    ctx = {"jobs": ["AI Associate Engineer @ Acme Software"]}
    texts = {
        ilq._technical_fallback_question(turn=1, purpose="", role="AI Engineer", prior=[], seed=str(i), ctx=ctx)["text"]
        for i in range(20)
    }
    assert len(texts) > 1
    assert any("Acme Software" in t for t in texts)
