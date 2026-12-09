"""Tests preserving question categories on scored interview answers for /interview/complete display."""

from __future__ import annotations

from app.services import interview_agent as ia


def test_resolve_question_category_handles_explicit_and_inferred_categories():
    assert ia._resolve_question_category({"category": "technical", "text": "Explain indexing."}) == "Technical"
    assert ia._resolve_question_category({"category": "Problem Solving", "text": "Debug an outage."}) == "Problem Solving"
    assert ia._resolve_question_category({"focus": "structured-theory-2", "text": "Explain ACID."}) == "Technical"
    assert ia._resolve_question_category({"focus": "structured-opening", "text": "Tell me about yourself."}) == "Communication"
    assert ia._resolve_question_category({"focus": "structured-project", "text": "Describe your project."}) == "Experience"
    assert ia._resolve_question_category(
        {"questionModel": "non_technical", "scoringProfile": "situational", "text": "Handle a conflict."}
    ) == "Problem Solving"


def test_finalize_score_payload_preserves_category_on_answers_and_scorecard_rows():
    ctx = {"name": "Neha Verma", "skills": ["Python", "FastAPI", "PostgreSQL"], "resumeSnippet": "Backend engineer"}
    questions = [
        {"text": "Tell me about yourself.", "category": "Communication", "topic": "About yourself", "focus": "structured-opening"},
        {"text": "How do you tune slow PostgreSQL queries?", "category": "Technical", "topic": "PostgreSQL", "focus": "structured-theory-2"},
        {"text": "Describe a project bottleneck you resolved.", "category": "Problem Solving", "topic": "Scaling", "focus": "structured-project"},
    ]
    answers = [
        "I have three years building FastAPI APIs and backend services.",
        "I run EXPLAIN ANALYZE, check sequential scans, and add composite B-tree indexes.",
        "",
    ]
    analyses = [ia._analyze_answer_detailed(q, a, ctx) for q, a in zip(questions, answers)]
    payload = ia._finalize_score_payload(
        role="Backend Engineer",
        level="3 years",
        questions=questions,
        answers=answers,
        ctx=ctx,
        analyses=analyses,
        integrity={},
        agent="test",
    )

    assert [row["category"] for row in payload["answers"]] == ["Communication", "Technical", "Problem Solving"]
    assert [row["category"] for row in payload["scorecard"]["qaRows"]] == ["Communication", "Technical", "Problem Solving"]
    assert payload["answers"][1]["question"] == "How do you tune slow PostgreSQL queries?"
    assert "EXPLAIN ANALYZE" in payload["answers"][1]["answer"]
