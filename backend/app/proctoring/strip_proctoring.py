from __future__ import annotations

from typing import Any

from app.services.report_dimensions import REPORT_PILLAR_LABELS, analyze_report_dimensions

_STRIPPED_INTEGRITY_KEYS = frozenset(
    {
        "proctoring",
        "flaggedSections",
        "logs",
        "faceViolations",
        "sideLookWarnings",
        "tooFarWarnings",
        "multiplePeopleIncidents",
        "multiplePeopleSeconds",
        "maxFacesSeen",
        "singlePersonOk",
    }
)
_INTERNAL_ANSWER_KEYS = ("rubrics", "rubricSource", "scoringProfile")
_INTERNAL_QA_ROW_KEYS = (
    "rubrics",
    "correctnessScore",
    "depthScore",
    "communicationScore",
    "roleSkillsFitScore",
    "accuracy",
    "clarity",
    "depth",
    "total30",
    "total40",
)


def strip_interview_result_for_candidate(interview: dict[str, Any] | None) -> dict[str, Any] | None:
    if not interview or not isinstance(interview, dict):
        return interview

    next_iv = dict(interview)

    # Strip recruiter-only proctoring logs/timelines.
    integrity = next_iv.get("integrity")
    if isinstance(integrity, dict):
        rest = {k: v for k, v in integrity.items() if k not in _STRIPPED_INTEGRITY_KEYS}
        if rest:
            next_iv["integrity"] = rest
        else:
            next_iv.pop("integrity", None)

    for key in ("proctorDeviationCount", "proctorScorePenalty", "scoreBeforeProctorPenalty"):
        next_iv.pop(key, None)

    improvements = next_iv.get("improvements")
    if isinstance(improvements, list):
        next_iv["improvements"] = [
            item for item in improvements if "camera proctoring" not in str(item).lower()
        ]

    # Hide internal grading rubrics and formula weights while keeping safe session progress counts.
    raw_answers = next_iv.get("answers")
    if isinstance(raw_answers, list):
        next_iv["answers"] = [
            {k: v for k, v in a.items() if k not in _INTERNAL_ANSWER_KEYS}
            if isinstance(a, dict)
            else a
            for a in raw_answers
        ]

    raw_model = next_iv.get("scoreModel")
    if isinstance(raw_model, dict):
        safe_model = {
            k: raw_model[k]
            for k in ("answeredQuestions", "plannedQuestions")
            if k in raw_model
        }
        if safe_model:
            next_iv["scoreModel"] = safe_model
        else:
            next_iv.pop("scoreModel", None)

    next_iv.pop("roleSkillsAnalysis", None)

    # Ensure categories & scorecard expose only the four fresh pillars (on a 0-100 scale), never raw rubrics.
    raw_cats = next_iv.get("categories")
    has_fresh = (
        isinstance(raw_cats, list)
        and len(raw_cats) == len(REPORT_PILLAR_LABELS)
        and all(isinstance(c, dict) and str(c.get("label") or "") in REPORT_PILLAR_LABELS for c in raw_cats)
    )
    if not has_fresh:
        fresh = analyze_report_dimensions(
            analyses=[a for a in (raw_answers or []) if isinstance(a, dict)],
            overall=float(next_iv.get("overall") or 0),
            resume_fit_score=next_iv.get("resumeFitScore"),
        )
        next_iv["categories"] = [
            {"id": d["id"], "label": d["label"], "caption": d["caption"], "score": d["score"]}
            for d in fresh
        ]

    raw_sc = next_iv.get("scorecard")
    if isinstance(raw_sc, dict):
        sc = dict(raw_sc)
        if isinstance(sc.get("careerScore"), (int, float)) and sc["careerScore"] > 100:
            sc["careerScore"] = min(100, round(sc["careerScore"] / 10))
        if isinstance(sc.get("qaRows"), list):
            sc["qaRows"] = [
                {k: v for k, v in row.items() if k not in _INTERNAL_QA_ROW_KEYS}
                if isinstance(row, dict)
                else row
                for row in sc["qaRows"]
            ]
        # Replace any legacy donuts/healthMetrics/radarAxes carrying internal rubric labels.
        safe_pillars = next_iv.get("categories") or []
        sc["donuts"] = [
            {"label": p["label"], "score": p["score"]}
            for p in safe_pillars
            if isinstance(p, dict)
        ]
        sc["healthMetrics"] = [
            {"label": p["label"], "score": p["score"]}
            for p in safe_pillars
            if isinstance(p, dict)
        ]
        sc["radarAxes"] = [
            *[{"label": p["label"], "val": p["score"]} for p in safe_pillars if isinstance(p, dict)],
            {"label": "Overall", "val": int(next_iv.get("overall") or 0)},
        ]
        next_iv["scorecard"] = sc

    return next_iv
