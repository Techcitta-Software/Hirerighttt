"""Freshly compute four executive report pillars without exposing internal evaluation rubrics or weights."""

from __future__ import annotations

import re
from typing import Any

REPORT_PILLARS: tuple[dict[str, str], ...] = (
    {
        "id": "domain_command",
        "label": "Domain Command",
        "caption": "Fluency across core domain workflows, concepts, and role context.",
    },
    {
        "id": "analytical_thinking",
        "label": "Analytical Thinking",
        "caption": "Structured problem framing, reasoning rigor, and trade-off awareness.",
    },
    {
        "id": "applied_execution",
        "label": "Applied Execution",
        "caption": "Concrete ownership, real deliverables, tools, and measurable outcomes.",
    },
    {
        "id": "narrative_poise",
        "label": "Narrative Poise",
        "caption": "Focused delivery, cohesive structure, and concise storytelling.",
    },
)

REPORT_PILLAR_LABELS: frozenset[str] = frozenset(p["label"] for p in REPORT_PILLARS)

_REASONING_RE = re.compile(
    r"\b(because|therefore|trade[\s-]?off|instead|whereas|bottleneck|latency|scale|"
    r"root cause|profile|compare|approach|option|decision|first|then|finally|as a result)\b",
    re.I,
)
_ACTION_IMPACT_RE = re.compile(
    r"\b(built|designed|implemented|led|reduced|increased|improved|migrated|deployed|"
    r"automated|resolved|delivered|saved|launched|owned|created)\b",
    re.I,
)
_METRIC_RE = re.compile(r"\b\d+(?:\.\d+)?\s*(?:%|ms|s|x|k|m|hours?|hrs?|days?|users?|requests?)\b", re.I)
_VAGUE_FILLER_RE = re.compile(
    r"\b(somehow|basically|kind of|sort of|things|stuff|team player|hard worker|synergy|passionate)\b",
    re.I,
)
_CLOSING_FOCUS = ("structured-closing", "pending-closing")


def _clamp100(val: float) -> int:
    return max(0, min(100, round(val)))


def _rubric_score(rubrics: Any, key: str) -> float | None:
    if not isinstance(rubrics, list):
        return None
    for row in rubrics:
        if isinstance(row, dict) and row.get("id") == key and isinstance(row.get("score"), (int, float)):
            return float(row["score"])
    return None


def _is_closing_question(q: dict[str, Any] | None) -> bool:
    return str((q or {}).get("focus") or "") in _CLOSING_FOCUS


def _answer_signal_adjustments(answer_text: str) -> tuple[float, float, float]:
    """Return subtle bounded signal adjustments (-8..+8) for reasoning, execution, and poise."""
    text = (answer_text or "").strip()
    if not text:
        return (0.0, 0.0, 0.0)
    words = text.split()
    wc = len(words)
    reasoning_hits = len(_REASONING_RE.findall(text))
    action_hits = len(_ACTION_IMPACT_RE.findall(text))
    metric_hits = len(_METRIC_RE.findall(text))
    vague_hits = len(_VAGUE_FILLER_RE.findall(text))

    reasoning_adj = min(7.0, reasoning_hits * 2.2) - (3.0 if wc < 18 else 0.0) - min(5.0, vague_hits * 2.5)
    execution_adj = min(8.0, action_hits * 2.0 + metric_hits * 2.5) - min(5.0, vague_hits * 2.5)
    poise_adj = (
        (5.0 if 35 <= wc <= 185 else 1.5 if 20 <= wc < 35 else -3.5)
        - min(6.0, vague_hits * 2.0)
    )
    return (reasoning_adj, execution_adj, poise_adj)


def analyze_report_dimensions(
    *,
    questions: list[dict[str, Any]] | None = None,
    analyses: list[dict[str, Any]] | None = None,
    overall: int | float = 0,
    resume_fit_score: int | float | None = None,
    fresher: bool = False,
) -> list[dict[str, Any]]:
    """
    Synthesize four fresh executive pillars (0-100) from the interview session without surfacing
    internal grading rubrics (correctness/depth/communication/roleSkillsFit) or formula weights.
    """
    qs = list(questions or [])
    ans = list(analyses or [])
    planned = 6 if fresher else 7

    domain_pts = 0.0
    reasoning_pts = 0.0
    execution_pts = 0.0
    poise_pts = 0.0
    active_turns = 0

    for i, a in enumerate(ans):
        q = qs[i] if i < len(qs) else {}
        if _is_closing_question(q):
            continue
        answer_text = str(a.get("answer") or "").strip()
        base = float(a.get("score") or 0)
        rub = a.get("rubrics")
        r_primary = _rubric_score(rub, "correctness")
        r_substance = _rubric_score(rub, "depth")
        r_flow = _rubric_score(rub, "communication")
        r_fit = _rubric_score(rub, "roleSkillsFit")

        q_cat = str(q.get("category") or a.get("category") or "").lower()
        q_focus = str(q.get("focus") or "").lower()
        is_tech = "tech" in q_cat or "theory" in q_focus or "skill" in q_focus or "jd" in q_focus
        is_proj = "exp" in q_cat or "proj" in q_focus or "problem" in q_cat

        primary_val = r_primary if r_primary is not None else base
        substance_val = r_substance if r_substance is not None else base
        flow_val = r_flow if r_flow is not None else base
        fit_val = r_fit if r_fit is not None else (float(resume_fit_score) if resume_fit_score is not None else base)

        r_adj, e_adj, p_adj = _answer_signal_adjustments(answer_text)

        # Blend multiple independent signals per turn so pillars cannot be inverted back to raw rubric scores.
        domain_turn = (
            (0.45 * primary_val + 0.30 * fit_val + 0.25 * base)
            if is_tech
            else (0.35 * primary_val + 0.35 * fit_val + 0.30 * base)
        )
        reasoning_turn = (
            (0.42 * primary_val + 0.36 * substance_val + 0.22 * base + r_adj)
            if (is_tech or is_proj)
            else (0.38 * primary_val + 0.32 * substance_val + 0.30 * flow_val + r_adj)
        )
        execution_turn = (
            (0.48 * substance_val + 0.28 * fit_val + 0.24 * base + e_adj)
            if is_proj
            else (0.42 * substance_val + 0.33 * primary_val + 0.25 * base + e_adj)
        )
        poise_turn = 0.52 * flow_val + 0.28 * base + 0.20 * substance_val + p_adj

        if not answer_text:
            domain_turn = 0.0
            reasoning_turn = 0.0
            execution_turn = 0.0
            poise_turn = 0.0

        active_turns += 1
        domain_pts += max(0.0, min(100.0, domain_turn))
        reasoning_pts += max(0.0, min(100.0, reasoning_turn))
        execution_pts += max(0.0, min(100.0, execution_turn))
        poise_pts += max(0.0, min(100.0, poise_turn))

    if active_turns == 0:
        base_overall = _clamp100(float(overall or 0))
        return [
            {"id": p["id"], "label": p["label"], "caption": p["caption"], "score": base_overall}
            for p in REPORT_PILLARS
        ]

    # Factor in planned coverage so answering 1 partial turn cannot display full high scores.
    coverage = min(1.0, active_turns / max(planned, 1))
    coverage_factor = 0.35 + 0.65 * coverage if active_turns < planned else 1.0
    fit_anchor = float(resume_fit_score if resume_fit_score is not None else overall or 0)
    overall_anchor = float(overall or 0)

    raw_scores = {
        "domain_command": (domain_pts / active_turns) * coverage_factor * 0.85 + fit_anchor * 0.15 * coverage,
        "analytical_thinking": (reasoning_pts / active_turns) * coverage_factor * 0.88 + overall_anchor * 0.12,
        "applied_execution": (execution_pts / active_turns) * coverage_factor * 0.86 + fit_anchor * 0.14 * coverage,
        "narrative_poise": (poise_pts / active_turns) * coverage_factor * 0.90 + overall_anchor * 0.10,
    }

    return [
        {
            "id": p["id"],
            "label": p["label"],
            "caption": p["caption"],
            "score": _clamp100(raw_scores[p["id"]]),
        }
        for p in REPORT_PILLARS
    ]
