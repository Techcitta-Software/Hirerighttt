from app.services.interview_jd_plan import build_jd_first_plan, fallback_question_for_slot
from app.services.interview_llm_questions import (
    _resume_grounded_role_skills,
    _technical_fallback_question,
    _turn_plan,
)


def _sample_profile():
    return {
        "skills": ["Python", "React", "PostgreSQL", "Docker", "Redis", "TypeScript", "AWS", "FastAPI"],
        "resumeText": (
            "Senior Full Stack Engineer with 5 years experience building distributed APIs in Python, FastAPI, "
            "React, TypeScript, PostgreSQL, Redis, Docker, and AWS."
        ),
    }


def _sample_ctx():
    return {
        "skills": ["Python", "React", "PostgreSQL", "Docker", "Redis", "TypeScript", "AWS", "FastAPI"],
        "jobs": ["Senior Software Engineer at Acme Corp"],
        "resumeSnippet": _sample_profile()["resumeText"],
    }


def test_resume_grounded_role_skills_vary_across_seeds():
    profile = _sample_profile()
    ctx = _sample_ctx()
    seen_sets = set()
    for i in range(12):
        skills = _resume_grounded_role_skills(
            "Full Stack Engineer", profile, ctx, seed=f"session-seed-{i}"
        )
        assert len(skills) == 3
        for s in skills:
            assert any(s.lower() in k.lower() or k.lower() in s.lower() for k in ctx["skills"])
        seen_sets.add(tuple(skills))
    assert len(seen_sets) > 1


def test_resume_grounded_role_skills_deprioritizes_previous_subtopics():
    profile = _sample_profile()
    ctx = _sample_ctx()
    skills = _resume_grounded_role_skills(
        "Full Stack Engineer",
        profile,
        ctx,
        seed="fixed-seed-1",
        previous_subtopics=["Python async", "React hooks", "PostgreSQL indexing", "Docker layers"],
    )
    assert len(skills) == 3
    fresh = [s for s in skills if s.lower() not in {"python", "react", "postgresql", "docker"}]
    assert len(fresh) == 3


def test_turn_plan_and_fallback_vary_across_seeds():
    ctx = _sample_ctx()
    plans = [
        _turn_plan(total=8, fresher=False, role_skills=["Python", "React", "PostgreSQL"], seed=f"s-{i}")
        for i in range(8)
    ]
    assert len({p[1] for p in plans}) > 1
    assert len({p[2] for p in plans}) > 1
    assert len({p[5] for p in plans}) > 1

    theory_fallbacks = {
        _technical_fallback_question(
            turn=2,
            purpose="Specific technical question on Python.",
            role="Backend Engineer",
            prior=[],
            skill_name="Python",
            seed=f"fb-{i}",
            ctx=ctx,
        )["text"]
        for i in range(10)
    }
    project_fallbacks = {
        _technical_fallback_question(
            turn=5,
            purpose="A real project from the resume.",
            role="Backend Engineer",
            prior=[],
            skill_name="Python",
            seed=f"fb-{i}",
            ctx=ctx,
        )["text"]
        for i in range(10)
    }
    assert len(theory_fallbacks) > 1
    assert len(project_fallbacks) > 1


def test_jd_first_plan_and_fallback_vary_across_seeds():
    jd = (
        "We need a Backend Engineer skilled in Python, FastAPI, PostgreSQL, Redis, Docker, and Kubernetes. "
        "- Design scalable REST and async services.\n"
        "- Optimize SQL queries and caching layers.\n"
        "- Own CI/CD pipelines and production observability.\n"
        "- Mentor junior engineers through code reviews."
    )
    targets_by_seed = set()
    for i in range(8):
        plan = build_jd_first_plan(
            job_description=jd,
            jd_skills=["Python", "FastAPI", "PostgreSQL", "Redis", "Docker", "Kubernetes"],
            level="3-5 years",
            fresher=False,
            resume_jobs=["Backend Engineer at Acme"],
            seed=f"jd-seed-{i}",
        )
        targets_by_seed.add(tuple(p["target"] for p in plan))
    assert len(targets_by_seed) > 1

    slot = {"turnNumber": 2, "slot": "jd", "target": "Python", "targetKind": "skill", "purpose": "test"}
    fallbacks = {
        fallback_question_for_slot(slot, "Backend Engineer", "", seed=f"slot-{i}")["text"]
        for i in range(8)
    }
    assert len(fallbacks) > 1
