"""Question difficulty follows the years on the resume, not the experience band label."""

from __future__ import annotations

from datetime import date

import pytest

from app.services import interview_llm_questions as ilq
from app.services.interview_experience import candidate_years, experience_label, resume_experience_years
from app.services.interview_jd_plan import difficulty_line, seniority_tier
from app.services.interview_nontech_questions import rules

TODAY = date(2026, 12, 4)


@pytest.mark.parametrize(
    "jobs, years",
    [
        ([{"title": "AI Associate Engineer", "startDate": "July 2025", "endDate": "Present"}], 1.5),
        ([{"title": "SDE", "startDate": "2019-01", "endDate": "2021-06"}, {"title": "SDE 2", "startDate": "2021-07", "endDate": "Present"}], 8.0),
        ([{"title": "Dev", "startDate": "2020-01", "endDate": "2022-12"}, {"title": "Dev", "startDate": "2022-01", "endDate": "2022-12"}], 3.0),
        ([{"title": "Data Intern", "startDate": "2024-01", "endDate": "2024-06"}, {"title": "Dev", "startDate": "Jan 2025", "endDate": "Dec 2025"}], 1.0),
        ([{"title": "Dev", "startDate": "07/2025", "endDate": "", "isCurrent": True}], 1.5),
    ],
)
def test_years_from_job_dates(jobs, years):
    assert resume_experience_years({"workExperiences": jobs}, TODAY) == years


@pytest.mark.parametrize("text, years", [("1 year 6 months", 1.5), ("2+ years", 2.0), ("18 months", 1.5), ("Fresher", 0.0)])
def test_stated_total_experience(text, years):
    assert resume_experience_years({"totalExperience": text}) == years


def test_band_label_only_without_resume_dates_and_uses_lower_end():
    assert candidate_years({}, "1–3 years") == 1.0
    assert candidate_years({}, "3-5 years") == 3.0
    assert candidate_years({"totalExperience": "7 years"}, "1–3 years") == 7.0
    assert candidate_years({"totalExperience": "7 years"}, "1–3 years", fresher=True) == 0.0


@pytest.mark.parametrize(
    "years, tier",
    [(0, "entry"), (0.5, "entry"), (1.0, "entry"), (1.5, "entry"), (2.4, "entry"), (3, "mid"), (5.5, "mid"), (6, "senior"), (9.2, "senior")],
)
def test_tier_from_years(years, tier):
    assert seniority_tier(experience_label(years)) == tier


def test_one_year_band_no_longer_reads_as_mid():
    # The old bug: "1–3 years" was read by its top number (3) and gave mid-level questions to a 1-year candidate.
    profile = {"workExperiences": [{"title": "AI Associate Engineer", "company": "Acme", "startDate": "July 2025", "endDate": "Present"}]}
    level = ilq._resume_level(profile, "1–3 years", {"jobs": ["AI Associate Engineer at Acme"]}, fresher=False)
    assert seniority_tier(level) == "entry"


def test_prompts_carry_the_difficulty():
    entry = ilq._batch_system_prompt(total=8, role="AI Engineer", level="1 year", fresher=False)
    senior = ilq._batch_system_prompt(total=8, role="AI Engineer", level="8 years", fresher=False)
    assert "ENTRY level" in entry and "NOT internals" in entry
    assert "SENIOR level" in senior and "architecture" in senior
    assert difficulty_line("Fresher (no full-time work experience)").startswith("Difficulty: the candidate has Fresher")


def test_nontech_rules_carry_the_difficulty():
    assert "Do NOT ask about leading a team" in rules("1 year", False)
    assert "leading and coaching a team" in rules("9 years", False)
