from __future__ import annotations

from app.proctoring.strip_proctoring import strip_interview_result_for_candidate
from app.services.interview_agent import score_session
from app.services.report_dimensions import REPORT_PILLAR_LABELS, analyze_report_dimensions

RESUME = (
    "Priya Nair Senior Full Stack Engineer. Built a real-time reconciliation dashboard in React and "
    "TypeScript used by 400+ finance teams. Reduced API latency from 820ms to 240ms using Redis and PostgreSQL."
)

PROFILE = {
    "fullName": "Priya Nair",
    "currentRole": "Full Stack Engineer",
    "skills": ["React", "TypeScript", "PostgreSQL", "Redis"],
    "resumeText": RESUME,
}

QUESTIONS = [
    {
        "text": "Explain how database indexes work in PostgreSQL and their write trade-offs.",
        "category": "Technical",
        "keywords": ["index", "b-tree", "write"],
        "focus": "structured-skill",
        "topic": "PostgreSQL",
    },
    {
        "text": "How did you reduce API latency using Redis caching on your project?",
        "category": "Experience",
        "keywords": ["redis", "cache", "latency"],
        "focus": "structured-recent-project",
        "topic": "Project",
    },
]

GOOD_ANSWERS = [
    "An index uses a B-tree so reads avoid sequential scans, while writes pay maintenance overhead.",
    "I profiled slow SQL queries, fixed N+1 joins, and added Redis caching which reduced p95 latency from 820ms to 240ms.",
]


def test_score_session_uses_four_fresh_pillars_and_0_to_100_career_score():
    result = score_session(
        role="Full Stack Engineer",
        level="3–5 years",
        questions=QUESTIONS,
        answers=GOOD_ANSWERS,
        profile=PROFILE,
        name="Priya Nair",
    )
    assert 0 <= result["scorecard"]["careerScore"] <= 100
    assert result["scorecard"]["careerScore"] == result["overall"]

    labels = [c["label"] for c in result["categories"]]
    assert set(labels) == REPORT_PILLAR_LABELS
    assert len(labels) == 4
    for forbidden in ("Answer Correctness", "Depth", "Communication", "Role Skills Fit"):
        assert forbidden not in labels
    for row in result["scorecard"]["qaRows"]:
        assert "rubrics" not in row
        assert "correctnessScore" not in row
        assert "depthScore" not in row
        assert "communicationScore" not in row


def test_strip_interview_result_hides_internal_rubrics_and_normalizes_legacy_1000():
    legacy = {
        "overall": 74,
        "resumeFitScore": 80,
        "categories": [
            {"label": "Answer Correctness", "score": 72},
            {"label": "Depth", "score": 76},
            {"label": "Communication", "score": 78},
            {"label": "Role Skills Fit", "score": 80},
        ],
        "answers": [
            {
                "question": "Explain Redis",
                "answer": GOOD_ANSWERS[1],
                "score": 78,
                "rubrics": [{"id": "correctness", "weight": 0.45, "score": 78}],
                "rubricSource": "llm",
                "scoringProfile": "technical",
            }
        ],
        "scoreModel": {
            "answeredQuestions": 2,
            "plannedQuestions": 6,
            "technicalQuestionWeight": 15.0,
            "roleFitWeight": 25.0,
        },
        "roleSkillsAnalysis": {"requiredSkills": ["Redis"], "fitScore": 80},
        "scorecard": {
            "careerScore": 740,
            "qaRows": [
                {
                    "index": 1,
                    "topic": "Redis",
                    "question": "Explain Redis",
                    "questionScore": 78,
                    "correctnessScore": 78,
                    "depthScore": 76,
                    "communicationScore": 78,
                    "rubrics": [{"id": "correctness", "score": 78}],
                }
            ],
        },
    }

    sanitized = strip_interview_result_for_candidate(legacy)
    assert sanitized is not None
    assert sanitized["scorecard"]["careerScore"] == 74
    assert set(c["label"] for c in sanitized["categories"]) == REPORT_PILLAR_LABELS
    assert "roleSkillsAnalysis" not in sanitized
    assert sanitized["scoreModel"] == {"answeredQuestions": 2, "plannedQuestions": 6}
    assert "rubrics" not in sanitized["answers"][0]
    assert "scoringProfile" not in sanitized["answers"][0]
    assert "correctnessScore" not in sanitized["scorecard"]["qaRows"][0]
    assert "rubrics" not in sanitized["scorecard"]["qaRows"][0]


def test_analyze_report_dimensions_scores_within_0_to_100():
    pillars = analyze_report_dimensions(
        questions=QUESTIONS,
        analyses=[{"score": 82, "answer": GOOD_ANSWERS[0]}, {"score": 86, "answer": GOOD_ANSWERS[1]}],
        overall=84,
        resume_fit_score=80,
    )
    assert len(pillars) == 4
    assert all(0 <= p["score"] <= 100 for p in pillars)
