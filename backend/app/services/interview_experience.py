"""The candidate's real experience, so question difficulty follows the resume and not the experience band.

The band label ("1–3 years") was read by its largest number, so a candidate with one year got mid-level questions
(design trade-offs, internals). Difficulty now comes from the years on the resume: the stated total experience, or
the job dates added up (internships left out, overlapping jobs counted once). The band is only used when the resume
says nothing.
"""

from __future__ import annotations

import re
from datetime import date
from typing import Any

_MONTHS = {m: i for i, m in enumerate(
    ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"], start=1)}
_PRESENT = re.compile(r"present|current|now|till date|to date|ongoing", re.I)
_INTERN = re.compile(r"\b(intern|internship|trainee|apprentice)\b", re.I)


def _parse_month(value: Any, *, end: bool = False, today: date | None = None) -> tuple[int, int] | None:
    text = str(value or "").strip().lower()
    if not text:
        return None
    if _PRESENT.search(text):
        t = today or date.today()
        return t.year, t.month
    m = re.search(r"(\d{4})[-/.](\d{1,2})", text)  # 2025-07
    if m:
        return int(m.group(1)), max(1, min(12, int(m.group(2))))
    m = re.search(r"(\d{1,2})[-/.](\d{4})", text)  # 07/2025
    if m:
        return int(m.group(2)), max(1, min(12, int(m.group(1))))
    m = re.search(r"([a-z]{3})[a-z]*\.?\s*'?(\d{2,4})", text)  # Jul 2025, July '25
    if m and m.group(1) in _MONTHS:
        yr = int(m.group(2))
        return (yr + 2000 if yr < 100 else yr), _MONTHS[m.group(1)]
    m = re.search(r"\b(19|20)(\d{2})\b", text)  # 2025
    if m:
        return int(m.group(0)), 12 if end else 1
    return None


def _job_months(job: dict, today: date | None = None) -> tuple[int, int] | None:
    start = _parse_month(job.get("startDate") or job.get("from"), today=today)
    end_raw = job.get("endDate") or job.get("to")
    if not end_raw and (job.get("isCurrent") or job.get("current")):
        end_raw = "present"
    if not end_raw:
        dur = str(job.get("duration") or "")
        parts = re.split(r"\s*(?:-|–|—|to)\s*", dur, maxsplit=1)
        if len(parts) == 2:
            start = start or _parse_month(parts[0], today=today)
            end_raw = parts[1]
    end = _parse_month(end_raw, end=True, today=today)
    if not start or not end:
        return None
    a = start[0] * 12 + start[1] - 1
    b = end[0] * 12 + end[1]  # inclusive of the end month
    return (a, b) if b > a else None


def _stated_years(text: str) -> float | None:
    t = str(text or "").lower()
    if not t.strip():
        return None
    if re.search(r"fresher|student|no (?:work )?experience|less than (?:a|1|one) year", t):
        return 0.0
    years = re.search(r"(\d+(?:\.\d+)?)\s*\+?\s*(?:-|–|to)?\s*(?:\d+(?:\.\d+)?\s*)?(?:years?|yrs?)\b", t)
    months = re.search(r"(\d+)\s*(?:months?|mos?)\b", t)
    if not years and not months:
        bare = re.fullmatch(r"\s*(\d+(?:\.\d+)?)\s*\+?\s*", t)
        return float(bare.group(1)) if bare else None
    total = float(years.group(1)) if years else 0.0
    if months:
        total += int(months.group(1)) / 12
    return total


def resume_experience_years(profile: dict | None, today: date | None = None) -> float | None:
    """Years of real work from the resume, or None when the resume does not say."""
    profile = profile if isinstance(profile, dict) else {}
    for key in ("totalExperienceYears", "experienceYears"):
        val = profile.get(key)
        if isinstance(val, (int, float)) and val >= 0:
            return float(val)
    stated = _stated_years(str(profile.get("totalExperience") or ""))
    spans: list[tuple[int, int]] = []
    for job in profile.get("workExperiences") or []:
        if not isinstance(job, dict):
            continue
        if _INTERN.search(f"{job.get('jobTitle') or job.get('title') or ''} {job.get('employmentType') or ''}"):
            continue
        span = _job_months(job, today)
        if span:
            spans.append(span)
    if spans:
        spans.sort()
        merged = [list(spans[0])]
        for a, b in spans[1:]:
            if a <= merged[-1][1]:
                merged[-1][1] = max(merged[-1][1], b)
            else:
                merged.append([a, b])
        from_dates = sum(b - a for a, b in merged) / 12
        # A stated total wins when present: it may include work the parser did not date.
        return round(stated if stated is not None else from_dates, 1)
    return stated


def _band_years(level: str) -> float | None:
    """The LOWER end of a band label: "1–3 years" -> 1. Only used when the resume has no dates or total."""
    text = str(level or "").lower()
    if re.search(r"fresher|entry|student|0\s*[-–]\s*1", text):
        return 0.0
    if re.search(r"\b(senior|lead|principal|staff|architect)\b", text):
        return 6.0
    nums = [float(n) for n in re.findall(r"\d+(?:\.\d+)?", text)]
    return min(nums) if nums else None


def candidate_years(profile: dict | None, level: str = "", fresher: bool = False) -> float:
    if fresher:
        return 0.0
    years = resume_experience_years(profile)
    if years is None:
        years = _band_years(level)
    return float(years if years is not None else 1.0)


def experience_label(years: float) -> str:
    """The text the question prompts see as the experience level ("1 year", "4.5 years", "Fresher")."""
    if years <= 0:
        return "Fresher (no full-time work experience)"
    if years < 1:
        return f"{round(years * 12)} months"
    whole = round(years, 1)
    shown = int(whole) if whole == int(whole) else whole
    return f"{shown} year" if shown == 1 else f"{shown} years"
