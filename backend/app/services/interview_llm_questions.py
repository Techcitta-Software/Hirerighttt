"""Gemini-only adaptive interview question generation (no static bank)."""

from __future__ import annotations

import json
import logging
import os
import re
import time
from typing import Any

_log = logging.getLogger(__name__)


class InterviewLlmQuestionError(Exception):
    def __init__(self, code: str, message: str, status: int = 503) -> None:
        super().__init__(message)
        self.code = code
        self.status = status


# A 503 used to burn the whole serial chain (about 41s). Hedge the models and stop at 9s, then the existing
# job-description fallback questions are used.
REQUEST_DEADLINE_SECONDS = 9.0
JD_REQUEST_DEADLINE_SECONDS = 9.0
PENDING_FALLBACK_FOCUS = "pending-fallback"
PENDING_CLOSING_FOCUS = "pending-closing"
MAX_ROLE_SKILLS = 3
EXPERIENCE_PROJECT_TURNS = 2
EXPERIENCED_INTERVIEW_TURN_COUNT = (
    1 + MAX_ROLE_SKILLS + EXPERIENCE_PROJECT_TURNS + 1 + 1
)


def _experienced_fallback_turn_number() -> int:
    return 1 + MAX_ROLE_SKILLS + EXPERIENCE_PROJECT_TURNS + 1


def _experienced_closing_turn_number() -> int:
    return EXPERIENCED_INTERVIEW_TURN_COUNT


from app.services.gemini_client import gemini_keys, generate_content_hedged  # noqa: E402
from app.services.interviewer_persona import interviewer_name  # noqa: E402
from app.services.interview_skill_subtopics import is_too_broad, similar_to_any  # noqa: E402
from app.services.interview_jd_plan import (  # noqa: E402
    DIFFICULTY_BY_TIER,
    JD_INTERVIEW_DURATION_MINUTES,
    MIN_JD_CHARS,
    annotate_slot_question,
    build_jd_first_plan,
    fallback_question_for_slot,
    jd_question_mix,
    plan_mix_counts,
    NONTECH_DIFFICULTY_BY_TIER,
    seniority_tier,
    validate_slot_question,
)


def _system_prompt(*, turn: int, total: int, role: str, level: str) -> str:
    from app.services.interview_jd_plan import difficulty_line

    return f"""You are {interviewer_name()}, an attentive, conversational AI interviewer. Generate exactly ONE interactive next interview turn as JSON only.
Turn {turn} of {total}. Role: {role}. Experience: {level}.
Rules:
- When lastAnswer is non-empty, open with ONE concise, genuine phrase reacting to something concrete the candidate just said (or briefly acknowledging their point), then flow naturally into ONE clear question (total under 48 words, at most two short sentences).
- Be specific, never generic: name the exact skill, tool, project or employer the question is about. "Tell me about
  yourself" or "What are your strengths" style questions are not allowed.
- {difficulty_line(level)}
- If plannedTopic or plannedQuestion is provided in the payload, stay aligned with that topic/category smoothly while reacting naturally to lastAnswer.
- Never repeat or rephrase anything in priorQuestions or previouslyAsked (this candidate's earlier interviews); cover a new angle.
- Theory/skill turns: one SPECIFIC concept inside the skill (e.g. Machine Learning -> L1 vs L2 regularisation), never
  "what is <skill>" or "why use <skill>". NO scenarios, NO "tell me about a time", NO hypotheticals, NO live coding.
- Experience/project turns: may reference resume context and lastAnswer.
- Never invent employers or projects not in the payload.
- Strict resume grounding: every question MUST anchor to skills, tools, experience, or projects evidenced in candidateSummary / resumeSnippet (or JD context when provided); never invent unrelated technologies absent from the candidate's resume.
Return ONLY: {{"question":{{"text":"...","category":"Technical|Experience|Problem Solving|Communication","keywords":["..."],"hint":"...","topic":"..."}}}}"""


def _batch_system_prompt(*, total: int, role: str, level: str, fresher: bool) -> str:
    from app.services.interview_jd_plan import difficulty_line

    skip = ""
    if not fresher:
        fb = _experienced_fallback_turn_number()
        cl = _experienced_closing_turn_number()
        skip = (
            f"Do NOT generate turn {fb} (fallback follow-up) or turn {cl} (closing thanks) — "
            "those are generated later, in order, after prior answers."
        )
    return f"""You are {interviewer_name()}, a professional interviewer. Generate ALL interview questions for this session in ONE JSON response.
Total turns in session: {total}. Role: {role}. Experience: {level}.
Rules:
- Generate exactly one question per turnNumber in the user payload "turns" list and follow that turn's "purpose" exactly.
- Ask ONE short question per turn (at most two sentences, under 45 words). Never combine two questions.
- category must be exactly one of: Technical, Experience, Problem Solving, Communication.
- {skip}
- Each question must be distinct (no two on the same concept). Project turns: use resume context only.
- Theory turns: choose the sub-topic yourself, one narrow concept inside the skill, at the depth of "L1 vs L2
  regularisation" for Machine Learning. Vary your choice using varietySeed. Never a broad overview such as
  "what is machine learning" or "why would you use machine learning". Return the chosen sub-topic in "subtopic".
- "previouslyAsked" lists questions from this candidate's earlier interviews: never repeat, rephrase or reuse their concept.
  This includes the opening and project turns: ask about a different part of their work, project or responsibility.
- Be specific, never generic: every question names the exact skill, tool, project or employer it is about.
- Strict resume grounding: ask ONLY about skills, tools, frameworks, roles, and projects explicitly evidenced in candidateSummary / resumeSnippet (or JD context when provided); never ask about technologies absent from the candidate's resume.
- {difficulty_line(level)}
- If the payload has "alreadyAsked", those questions are already in the session: never repeat or rephrase them.
Return ONLY: {{"questions":[{{"turnNumber":1,"question":{{"text":"...","category":"...","keywords":["..."],"hint":"...","topic":"...","subtopic":"..."}}}}, ...]}}"""


def _parse_question(raw: str, prior: list[str] | None = None) -> dict[str, Any] | None:
    prior = prior or []
    match = re.search(r"\{[\s\S]*\}", raw or "")
    if not match:
        return None
    try:
        data = json.loads(match.group(0))
    except json.JSONDecodeError:
        return None
    q = data.get("question") if isinstance(data.get("question"), dict) else data
    if not isinstance(q, dict):
        return None
    text = str(q.get("text") or "").strip()
    if len(text) < 24:
        return None
    if text in prior:
        return None
    return {
        "text": text,
        "category": q.get("category") or "Technical",
        "keywords": q.get("keywords") if isinstance(q.get("keywords"), list) else [],
        "hint": q.get("hint") or "Answer clearly and stay on topic.",
        "topic": q.get("topic") or q.get("category") or "Interview",
        "focus": "adaptive-llm",
        **({"subtopic": str(q.get("subtopic")).strip()[:80]} if str(q.get("subtopic") or "").strip() else {}),
    }


CLOSING_LINES = [
    # Neutral on purpose: the same line follows a strong interview and one with skipped questions.
    "Thank you for your time today. That is all from my side for this {role} interview. Wishing you the best with your next steps.",
    "That brings us to the end of the {role} interview. Thank you for joining, and good luck.",
    "We will wrap up here for this {role} conversation. Thank you for your time, and best wishes for what comes next.",
    "That is everything I had for today. Thank you for taking the time, and good luck with your {role} journey.",
]


def closing_statement(role: str, seed: str = "") -> dict[str, Any]:
    """Fixed thank-you for the last turn. It is a sign-off, not a question, and is never scored."""
    idx = sum(ord(c) for c in (seed or role)) % len(CLOSING_LINES)
    return {
        "text": CLOSING_LINES[idx].format(role=role or "this role"),
        "category": "Communication",
        "keywords": [],
        "hint": "No answer needed. You can say goodbye or end the interview.",
        "topic": "Closing",
        "focus": "structured-closing",
        "scoringProfile": "behavioral",
    }


_SKILL_FILLER = {"programming", "fundamentals", "basics", "development", "language", "concepts", "core", "advanced", "and"}


def _skill_core(name: str) -> set[str]:
    words = set(re.sub(r"[^a-z0-9+#]+", " ", str(name or "").lower()).split())
    return (words - _SKILL_FILLER) or words


def _same_skill(a: str, b: str) -> bool:
    """"Python Programming" and "Python" are one skill: two theory turns on it asked Python twice."""
    ca, cb = _skill_core(a), _skill_core(b)
    return bool(ca and cb) and (ca <= cb or cb <= ca)


def _resume_grounded_role_skills(
    role: str,
    profile: dict[str, Any],
    ctx: dict[str, Any],
    *,
    seed: str = "",
    previous_subtopics: list[str] | None = None,
) -> list[str]:
    """The skills the three theory turns ask about: the role's standard skills that the candidate actually has,
    topped up with the candidate's own skills. Rotates/samples across the candidate's full skill pool using
    varietySeed so repeated interviews with the same resume explore different skills instead of the same 3."""
    import random
    from app.services.interview_agent import _load_required_role_skills
    from app.services.role_skills_fit_scoring import skill_evidence_on_resume

    catalog = _load_required_role_skills(role, profile)
    chosen: list[str] = []
    for s in catalog:
        if skill_evidence_on_resume(s, ctx) and not any(_same_skill(s, c) for c in chosen):
            chosen.append(s)
    for s in ctx.get("skills") or []:
        if len(chosen) >= 12:
            break
        name = str(s).strip()
        if name and not any(_same_skill(name, c) for c in chosen):
            chosen.append(name)
    if len(chosen) < 12 and ctx.get("resumeSnippet"):
        from app.services.interview_agent import _extract_tokens

        for tok in _extract_tokens(str(ctx.get("resumeSnippet") or ""), catalog):
            if len(chosen) >= 12:
                break
            if tok and not any(_same_skill(tok, c) for c in chosen):
                chosen.append(tok)
    pool = chosen or list(catalog)
    if not pool:
        return []
    if seed and len(pool) > 1:
        rng = random.Random(f"{seed}|skills")
        shuffled = list(pool)
        rng.shuffle(shuffled)
        prev_lower = " ".join(str(x or "").lower() for x in (previous_subtopics or []))
        if prev_lower:
            # Prefer skills not heavily covered in recent subtopics while keeping seeded randomness.
            fresh = [s for s in shuffled if s.lower() not in prev_lower]
            seen = [s for s in shuffled if s.lower() in prev_lower]
            shuffled = fresh + seen
        return shuffled[:MAX_ROLE_SKILLS]
    return pool[:MAX_ROLE_SKILLS]


def _resume_level(profile: Any, level: str, ctx: dict[str, Any] | None = None, *, fresher: bool | None = None) -> str:
    from app.services.interview_api import _is_fresher
    from app.services.interview_experience import candidate_years, experience_label

    if fresher is None:
        fresher = _is_fresher(profile if isinstance(profile, dict) else {}, level, ctx)
    return experience_label(candidate_years(profile if isinstance(profile, dict) else {}, level, fresher))


_THEORY_ANGLES = (
    "how a specific internal mechanism, API, or algorithm works under the hood",
    "when to choose one option or pattern over another and the concrete trade-offs",
    "how to diagnose and fix a subtle bug, edge case, or failure mode",
    "performance, concurrency, or scaling behavior in real usage",
)

_PROJECT_ANGLES_FRESHER = (
    "what the candidate built in a real academic or personal project from the resume and why they structured it that way (do not assume employment)",
    "the hardest technical obstacle they hit in a resume project and how they debugged or solved it (do not assume employment)",
    "how they chose the tools and data flow for a project on their resume and what they would improve next (do not assume employment)",
)

_PROJECT_ANGLES_EXPERIENCED = (
    "a real project or achievement from the resume: its architecture, key design decisions, and how it was implemented using only evidenced tools",
    "a tough production issue, bottleneck, or technical trade-off from a resume project or achievement and how they resolved it",
    "how they ensured reliability, testing, or scalability on a project or achievement from their resume",
    "an achievement or system they owned on the resume: constraints they worked under and what they would redesign today",
)


def _theory_purpose(skill: str, *, fresher: bool, job_note: str, seed: str = "", turn: int = 0) -> str:
    level = "beginner-level " if fresher else ""
    angle = _THEORY_ANGLES[_seed_index(seed or "default", len(_THEORY_ANGLES), f"theory-angle-{turn}")]
    return (
        f"Specific {level}technical question on {skill}. Focus angle: {angle}. "
        f"YOU choose ONE narrow sub-topic inside {skill} (a named algorithm, technique, internal mechanism, API, parameter or configuration) "
        f"and put that sub-topic in \"subtopic\". "
        f"Do NOT ask what {skill} is, why anyone uses it, or its general benefits. Do NOT reuse a sub-topic from "
        f"previousSubtopics. No scenario, no story, no live coding.{job_note}"
    )


# The first question is about the candidate's BACKGROUND, from one of several angles chosen per interview (it was
# "roles and responsibilities at your most recent employer" for everyone). The AI words it with a concrete detail
# from the resume.
OPENING_ANGLES_EXPERIENCED = (
    "their career journey so far: how they got into this field and how their work grew into their current or most recent role",
    "their current or most recent role: the team, what the product or business does, and the part they personally look after",
    "the background behind the work they are proudest of on the resume: what it was, why it mattered and their part in it",
    "what drew them to this kind of work and which experience most shaped how they work today",
    "how their responsibilities and skills have changed from their earlier roles to their most recent one",
)
OPENING_ANGLES_FRESHER = (
    "their education and what made them choose this field",
    "the project or internship on the resume that best shows who they are, and the part they played in it",
    "how they have been building skills for this kind of role outside the classroom",
    "what they enjoyed most in their studies and how it connects to the role they want",
)


def _seed_index(seed: str, n: int, salt: str = "") -> int:
    import hashlib

    return int(hashlib.sha256(f"{seed}|{salt}".encode()).hexdigest(), 16) % max(1, n)


# How the first question starts, also chosen per interview (one fixed example made every opening sound the same).
OPENING_STYLES = ("How did you", "Walk me through", "Tell me about", "I'd love to hear", "I noticed", "Take me back to")


def opening_style(seed: str) -> str:
    return OPENING_STYLES[_seed_index(seed or "default", len(OPENING_STYLES), "opening-style")]


def opening_angle(seed: str, fresher: bool) -> str:
    angles = OPENING_ANGLES_FRESHER if fresher else OPENING_ANGLES_EXPERIENCED
    return angles[_seed_index(seed or "default", len(angles), "opening")]


def _opening_purpose(seed: str, fresher: bool) -> str:
    return (
        "Opening — the candidate's BACKGROUND. Angle for this interview: "
        f"{opening_angle(seed, fresher)}. Personalise it with one concrete detail from candidateSummary (an employer, "
        "project, degree, college or skill that is really there). Warm and conversational, one question, under 35 words. "
        "The interviewer has already greeted them, so do not say hello again. Never generic: no 'tell me about "
        "yourself', no 'describe your roles and responsibilities'. Sound like a person opening a conversation, and "
        f"start the question with \"{opening_style(seed)}\"."
    )


def _turn_plan(
    *,
    total: int,
    fresher: bool,
    role_skills: list[str],
    from_job: bool = False,
    subtopics: object = None,  # kept for old callers; the AI chooses sub-topics now
    seed: str = "",
) -> dict[int, str]:
    """What each turn is for, so the model stops guessing (theory vs project vs opening)."""
    skills = (role_skills + ["your core stack"] * 3)[:3]
    plan: dict[int, str] = {}
    job_note = " This skill is required by the job description and appears in the candidate's resume." if from_job else ""
    if fresher:
        plan[1] = _opening_purpose(seed, fresher=True)
        for i, s in enumerate(skills):
            plan[2 + i] = _theory_purpose(s, fresher=True, job_note=job_note, seed=seed, turn=2 + i)
        plan[5] = "Ask " + _PROJECT_ANGLES_FRESHER[_seed_index(seed or "default", len(_PROJECT_ANGLES_FRESHER), "proj-fresher")] + "."
        plan[6] = "Technical follow-up on that same project: how it was built, tested or debugged."
        return plan
    plan[1] = _opening_purpose(seed, fresher=False)
    for i, s in enumerate(skills):
        plan[2 + i] = _theory_purpose(s, fresher=False, job_note=job_note, seed=seed, turn=2 + i) + " Match the difficulty to the candidate's years of experience (see the difficulty rule)."
    plan[5] = "Ask about " + _PROJECT_ANGLES_EXPERIENCED[_seed_index(seed or "default", len(_PROJECT_ANGLES_EXPERIENCED), "proj-exp")] + "."
    plan[6] = "Technical follow-up on that same project: testing, debugging or design trade-offs."
    return plan


_BANNED_NONTECH_QUESTION = re.compile(
    r"tell me about yourself|what are your strengths|\byour strengths\b|why should we hire|why should i hire|why hire you",
    re.I,
)

# Non-technical career model. The wrappers below keep their signatures; the plan, validation, prompts and the
# deterministic fallback bank live in interview_nontech_questions (family data: interview_role_family).


def _nontech_text_ok(text: str, anchor: str) -> bool:
    """Length (<= 45 words), one question, no generic opener, no engineering vocabulary, and the anchor is present."""
    from app.services.interview_nontech_questions import text_problems

    if _BANNED_NONTECH_QUESTION.search(str(text or "")):
        return False
    return not text_problems(text, anchor=anchor)


def _turn_plan_non_technical(
    anchors: dict[str, str], *, seed: str = "", fresher: bool | None = None, family: str | None = None
) -> dict[int, dict[str, Any]]:
    """Six scored turns: opening, job knowledge, scenario, STAR (competency A), result, STAR B (fresher: scenario B).
    The family and fresher flag come from the anchors unless passed. The server stamps category, scoring profile,
    lookFor, angle and family after the model answers."""
    from app.services.interview_nontech_questions import build_plan

    return build_plan(anchors, seed=seed, fresher=fresher, family=family)


def _nontech_plan_overlap(plan: dict[int, dict[str, Any]], previous: list[str]) -> int:
    """How many of the plan's scenario / competency turns were already covered in earlier interviews."""
    seen = re.sub(r"[^a-z0-9]+", " ", " ".join(previous).lower())
    hits = 0
    for meta in plan.values():
        if meta.get("kind") not in ("knowledge", "scenario", "star"):
            continue
        anchor = re.sub(r"[^a-z0-9]+", " ", str(meta.get("anchor") or "").lower()).strip()
        if anchor and re.search(rf"\b{re.escape(anchor)}", seen):
            hits += 1
    return hits


def _fresh_nontech_plan(
    anchors: dict[str, str], seed: str, previous: list[str], *, fresher: bool | None = None
) -> dict[int, dict[str, Any]]:
    """The interview's own seed picks the scenarios and competencies (it used to be the employer and title, so every
    interview with the same resume got the same ones). With earlier interviews, try a few seeds and keep the plan
    that repeats the fewest of them."""
    seed = seed or "default"
    best = _turn_plan_non_technical(anchors, seed=seed, fresher=fresher)
    if not previous:
        return best
    best_overlap = _nontech_plan_overlap(best, previous)
    for attempt in range(1, 24):
        if best_overlap == 0:
            break
        cand = _turn_plan_non_technical(anchors, seed=f"{seed}-{attempt}", fresher=fresher)
        overlap = _nontech_plan_overlap(cand, previous)
        if overlap < best_overlap:
            best, best_overlap = cand, overlap
    return best


def _nontech_fallback_meta(anchors: dict[str, str], history: list | None = None) -> dict[str, Any]:
    """Live follow-up turn. With `history`, it targets the biggest gap in the earlier answers; without, lastAnswer."""
    from app.services.interview_nontech_questions import followup_meta

    return followup_meta(anchors, history)


def _stamp_nontech_question(question: dict[str, Any], meta: dict[str, Any], anchors: dict[str, str]) -> dict[str, Any] | None:
    """Stamp the plan's category/profile/lookFor/family onto a model question. Returns None (= rejected, the caller
    retries) when the text breaks the turn's rules: STAR opener on behavioural turns, "what would you" on scenarios,
    no definitions on job-knowledge turns, no engineering vocabulary."""
    from app.services.interview_nontech_questions import stamp, text_problems

    if text_problems(
        str(question.get("text") or ""),
        family=str(meta.get("family") or anchors.get("family") or ""),
        kind=str(meta.get("kind") or ""),
        anchor=str(meta.get("anchor") or ""),
    ):
        return None
    return stamp(question, meta, anchors)


def _nontech_fallback_for_turn(
    meta: dict[str, Any], anchors: dict[str, str], prior: list[str] | None = None, seed: str = ""
) -> dict[str, Any]:
    """Deterministic question for a non-technical turn when Gemini is down or every attempt was invalid."""
    from app.services.interview_nontech_questions import fallback_question

    return fallback_question(meta, anchors, prior, seed)


def _nontech_rules(level: str, fresher: bool, family: str = "") -> str:
    from app.services.interview_nontech_questions import rules

    return rules(level, fresher, family)


def _system_prompt_non_technical(
    *, turn: int, total: int, role: str, level: str, fresher: bool, purpose: str, family: str = ""
) -> str:
    from app.services.interview_nontech_questions import system_prompt

    return system_prompt(turn=turn, total=total, role=role, level=level, fresher=fresher, purpose=purpose, family=family)


def _batch_system_prompt_non_technical(*, total: int, role: str, level: str, fresher: bool, family: str = "") -> str:
    from app.services.interview_nontech_questions import batch_system_prompt

    skip = ""
    if not fresher:
        fb = _experienced_fallback_turn_number()
        cl = _experienced_closing_turn_number()
        skip = (
            f"Do NOT generate turn {fb} (live follow-up) or turn {cl} (closing thanks) — "
            "those are generated later, in order, after prior answers."
        )
    return batch_system_prompt(total=total, role=role, level=level, fresher=fresher, skip=skip, family=family)


def _latest_employer(ctx: dict[str, Any] | None) -> str:
    """The most recent employer in the summarised resume ("Engineer @ Acme" / "Engineer at Acme" -> "Acme"), or ""."""
    for job in (ctx or {}).get("jobs") or []:
        text = str(job or "").strip()
        m = re.search(r"(?:@|\bat\b)\s*([A-Z][\w&.,' -]{1,60})", text)
        if m:
            return m.group(1).strip(" ,.-")
    return ""


def _technical_fallback_question(
    *,
    turn: int,
    purpose: str,
    role: str,
    prior: list[str],
    fresher: bool = False,
    skill_name: str = "",
    seed: str = "",
    ctx: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """A concrete question when Gemini returns nothing, so the interview still advances."""
    skill = skill_name or "your main skill"
    match = None if skill_name else re.search(r"\bon ([^(:,]+?)(?:[:,(]|\.\s|$)", purpose or "", re.I)
    if match:
        skill = match.group(1).strip().rstrip(".") or skill
    if turn <= 1:
        where = _latest_employer(ctx)
        at = f" at {where}" if where else ""
        options = (
            [
                f"What got you interested in {role} work, and what have you studied or built so far to get there?",
                f"Which project on your resume best shows who you are, and what was your part in it?",
                f"How have you been building your skills for {role} work outside the classroom?",
                f"What did you enjoy most in your studies, and how does it connect to the {role} role you want?",
            ]
            if fresher
            else [
                f"Walk me through your journey so far — how did you get into this field and arrive at your role{at}?",
                f"Tell me a bit about your work{at}: the team, what it builds, and the part you look after.",
                f"What drew you to {role} work, and which experience has shaped how you work today?",
                f"How have your responsibilities grown from your earlier roles to your work{at}?",
            ]
        )
        # Per interview, not the same first question for everyone.
        start = _seed_index(seed or role, len(options), "opening-fallback")
        options = options[start:] + options[:start]
        category = "Experience"
    elif turn >= 5 or "project" in (purpose or "").lower():
        options = [
            f"Walk me through one project where you used {skill}. What did you build, and what was your part?",
            f"Tell me about the hardest problem you solved with {skill}. What was wrong, and how did you find it?",
            f"In a project that used {skill}, how did you test that your part worked before it shipped?",
            f"Describe one design decision you made in a {skill} project and what you chose against.",
            f"If you had to rebuild your {skill} project from scratch today, what architectural change would you make first and why?",
        ]
        start = _seed_index(seed or role, len(options), f"proj-fallback-{turn}-{skill}")
        options = options[start:] + options[:start]
        category = "Experience"
    else:
        options = [
            f"Pick one specific technique or internal mechanism in {skill} that you have used. How does it work, and what alternative did you weigh it against?",
            f"What is one trade-off you accept when you use {skill} on a real piece of work?",
            f"Name one common mistake people make with {skill}. How would you spot it, and how would you fix it?",
            f"Choose two options or settings in {skill} that you have had to pick between. How do they differ?",
            f"When {skill} becomes a bottleneck in production, what metrics or signals do you inspect first and why?",
        ]
        start = _seed_index(seed or role, len(options), f"tech-fallback-{turn}-{skill}")
        options = options[start:] + options[:start]
        category = "Technical"
    # The first wording not asked in this interview or an earlier one; past every option, the least similar one.
    text = next((o for o in options if not similar_to_any(o, prior)), options[-1])
    return {
        "text": text,
        "category": category,
        "keywords": [skill],
        "hint": "Use one concrete example from your own work.",
        "topic": skill[:80],
        "focus": "local-fallback",
        "fallback": True,
    }


def _pending_fallback_question() -> dict[str, Any]:
    return {
        "text": "",
        "category": "Problem Solving",
        "keywords": ["follow-up"],
        "hint": "Answer with a concrete example from your recent role.",
        "topic": "Recent work follow-up",
        "focus": PENDING_FALLBACK_FOCUS,
    }


def _pending_closing_question() -> dict[str, Any]:
    return {
        "text": "",
        "category": "Communication",
        "keywords": ["closing", "thanks"],
        "hint": "A brief, professional sign-off is fine.",
        "topic": "Closing",
        "focus": PENDING_CLOSING_FOCUS,
    }


def _thinking_level() -> str | None:
    """How much the model may reason before writing a question. Questions need wording, not deep reasoning, so the
    lightest level is used by default; INTERVIEW_THINKING=low|medium|high raises it, INTERVIEW_THINKING=off removes
    the setting (the model's own default)."""
    value = (os.environ.get("INTERVIEW_THINKING") or "minimal").strip().lower()
    return None if value in ("", "off", "default", "none") else value


async def _gemini_generate(
    system: str,
    user: str,
    *,
    temperature: float,
    max_tokens: int = 2048,
    hedge_after: float = 2.5,
    cap: float = 9.0,
) -> str:
    """Generate JSON with key rotation and model fallback. Returns "" only if every key and model failed.

    Latency: JSON output mode (no prose or code fences to retry on) and minimal thinking."""
    result = await generate_content_hedged(
        system=system,
        user=user,
        temperature=temperature,
        max_tokens=max_tokens,
        json_mode=True,
        thinking=_thinking_level(),
        hedge_after=hedge_after,
        cap=cap,
    )
    return result.text if result else ""


async def generate_adaptive_question_llm(input: dict) -> dict:
    from app.services.interview_api import llm_configured, summarize_profile

    planned_q = input.get("plannedQuestion")
    planned_ok = isinstance(planned_q, dict) and len(str(planned_q.get("text") or "").strip()) >= 24

    if not llm_configured():
        if planned_ok:
            return planned_q
        raise InterviewLlmQuestionError(
            "LLM_QUESTION_REQUIRED",
            "Interview questions require GEMINI_API_KEY on the server.",
        )
    history = input.get("history") or []
    total = int(input.get("totalTurns") or 7)
    if len(history) >= total:
        raise InterviewLlmQuestionError("INTERVIEW_COMPLETE", "All interview turns are complete.", 400)
    turn = len(history) + 1
    role = str(input.get("role") or "Full Stack Engineer")
    level = str(input.get("level") or "1–3 years")
    ctx = input.get("ctx") or summarize_profile(input.get("profile"), input.get("accountName") or "Candidate")
    level = _resume_level(input.get("profile"), level, ctx)
    experienced_flow = total == EXPERIENCED_INTERVIEW_TURN_COUNT
    if experienced_flow and turn == _experienced_closing_turn_number():
        return closing_statement(role, str(input.get("varietySeed") or ""))
    is_fallback_turn = experienced_flow and turn == _experienced_fallback_turn_number()
    prior = [str((h.get("question") or {}).get("text") or h.get("question") or "") for h in history]
    previous_questions = [str(x).strip() for x in (input.get("previousQuestions") or []) if str(x or "").strip()][-60:]
    nontech = str(input.get("questionModel") or "") == "non_technical"
    nt_meta: dict[str, Any] | None = None
    anchors: dict[str, str] = {}
    payload: dict[str, Any] = {
        "turnNumber": turn,
        "totalTurns": total,
        "role": role,
        "experienceLevel": level,
        "varietySeed": input.get("varietySeed"),
        "jobDescription": (input.get("jobDescription") or "")[:4000] or None,
        "candidateSummary": {
            "skills": (ctx.get("skills") or [])[:16],
            "jobs": (ctx.get("jobs") or [])[:4],
            "resumeSnippet": (ctx.get("resumeSnippet") or "")[:2800],
        },
        "priorQuestions": prior,
        "previouslyAsked": previous_questions[-30:] or None,
        "lastAnswer": (input.get("lastAnswer") or "").strip() or None,
    }
    if planned_ok:
        payload["plannedQuestion"] = str(planned_q.get("text") or "").strip()[:300]
        if planned_q.get("topic"):
            payload["plannedTopic"] = str(planned_q.get("topic"))[:100]
    if nontech:
        from app.services.interview_api import _is_fresher
        from app.services.interview_question_model import resume_question_anchors

        profile = input.get("profile") if isinstance(input.get("profile"), dict) else {}
        fresher = _is_fresher(profile, level, ctx)
        anchors = resume_question_anchors(profile, fresher=fresher)
        if is_fallback_turn:
            nt_meta = _nontech_fallback_meta(anchors, history)
        else:
            planned = _fresh_nontech_plan(
                anchors, str(input.get("varietySeed") or ""), previous_questions, fresher=fresher
            )
            nt_meta = planned.get(turn) or planned[1]
        payload["anchors"] = anchors
        payload["purpose"] = nt_meta["purpose"]
        system = _system_prompt_non_technical(
            turn=turn, total=total, role=role, level=level, fresher=fresher, purpose=str(nt_meta["purpose"])
        )
        if is_fallback_turn:
            system += (
                "\nThis turn is the FOLLOW-UP. Ask one short question about lastAnswer: a result or stakeholder they skipped. "
                "Do not introduce a new tool."
            )
    else:
        system = _system_prompt(turn=turn, total=total, role=role, level=level)
        if is_fallback_turn:
            system += (
                "\nThis turn is the FOLLOW-UP on recent work: ask one short, specific follow-up about something the candidate "
                "said in lastAnswer or about their most recent role. Do not introduce a new unrelated technical topic."
            )
    user = json.dumps(payload)
    # Brisk live follow-up cap when a planned fallback exists so the conversation stays snappy and interactive.
    deadline = time.time() + (4.2 if planned_ok else REQUEST_DEADLINE_SECONDS)
    temps = (0.55, 0.3) if planned_ok else (0.55, 0.35, 0.22)
    single_key = len(gemini_keys()) <= 1
    for temperature in temps:
        if time.time() > deadline:
            break
        req_cap = 4.0 if planned_ok else 9.0
        # Avoid dual-model speculative fan-out against a single key's quota; fail over immediately on error instead.
        req_hedge = req_cap if single_key else (1.6 if planned_ok else 2.5)
        raw_text = await _gemini_generate(
            system,
            user,
            temperature=temperature,
            max_tokens=1024 if planned_ok else 2048,
            hedge_after=req_hedge,
            cap=req_cap,
        )
        q = _parse_question(raw_text, prior)
        if q and previous_questions and similar_to_any(str(q.get("text") or ""), previous_questions):
            q = None
        if q and nontech and nt_meta is not None and not _nontech_text_ok(q["text"], str(nt_meta.get("anchor") or "")):
            q = None
        if q and nontech and nt_meta is not None:
            q = _stamp_nontech_question(q, nt_meta, anchors)
        if q:
            return q
    if planned_ok:
        return planned_q
    prior_texts = [p for p in prior if p] + previous_questions
    if nontech and nt_meta is not None:
        _log.warning("Live interview question: local fallback for turn %s (Gemini produced nothing usable)", turn)
        return _nontech_fallback_for_turn(nt_meta, anchors, prior_texts, str(input.get("varietySeed") or ""))
    profile = input.get("profile") if isinstance(input.get("profile"), dict) else {}
    from app.services.interview_api import _is_fresher

    fresher = _is_fresher(profile, level, ctx)
    seed = str(input.get("varietySeed") or "")
    role_skills = [str(s) for s in (input.get("skillFocus") or []) if str(s).strip()]
    if not role_skills:
        role_skills = _resume_grounded_role_skills(role, profile, ctx, seed=seed)
    plan = _turn_plan(
        total=total, fresher=fresher, role_skills=role_skills, from_job=bool(input.get("skillFocus")), seed=seed
    )
    _log.warning("Live interview question: local fallback for turn %s (Gemini produced nothing usable)", turn)
    return _technical_fallback_question(
        turn=turn, purpose=str(plan.get(turn) or ""), role=role, prior=prior_texts, fresher=fresher, seed=seed, ctx=ctx
    )


async def generate_adaptive_question_batch_llm(input: dict) -> dict[str, Any]:
    from app.services.interview_api import _is_fresher, llm_configured, summarize_profile

    if not llm_configured():
        raise InterviewLlmQuestionError(
            "LLM_QUESTION_REQUIRED",
            "Interview questions require GEMINI_API_KEY on the server.",
        )
    profile = input.get("profile")
    level = str(input.get("level") or "1–3 years")
    ctx = input.get("ctx") or summarize_profile(profile, input.get("accountName") or "Candidate")
    fresher = bool(input.get("fresher")) if "fresher" in input else _is_fresher(profile, level, ctx)
    # Difficulty follows the years on the resume ("1 year"), not the experience band ("1–3 years" read as 3).
    level = _resume_level(profile, level, ctx, fresher=fresher)
    if input.get("jdFirst") and len(str(input.get("jobDescription") or "").strip()) >= MIN_JD_CHARS:
        # Recruiter job link / invite: JD-first question mix (interview_jd_plan).
        return await _generate_jd_first_batch(input, profile=profile, level=level, ctx=ctx, fresher=fresher)
    total = int(input.get("totalTurns") or (7 if fresher else EXPERIENCED_INTERVIEW_TURN_COUNT))
    role = str(input.get("role") or "Full Stack Engineer")
    fallback_turn = None if fresher else _experienced_fallback_turn_number()
    closing_turn = None if fresher else _experienced_closing_turn_number()
    from app.services.interview_agent import _load_required_role_skills

    # Questions from this candidate's earlier interviews: a retake with the same resume must not get them again.
    previous_questions = [str(x).strip() for x in (input.get("previousQuestions") or []) if str(x or "").strip()][-60:]
    previous_subtopics = [str(x).strip() for x in (input.get("previousSubtopics") or []) if str(x or "").strip()][-30:]
    theory_skills: list[str] = []

    # Vendor job interviews pass skillFocus (skills shared by the JD and the resume); everyone else gets the
    # role's standard skills. Every other turn (opening, projects, follow-up, closing) is identical.
    skill_focus = [str(s) for s in (input.get("skillFocus") or []) if str(s).strip()]
    question_model = str(input.get("questionModel") or "")
    nontech = question_model == "non_technical"
    anchors: dict[str, str] = {}
    nt_plan: dict[int, dict[str, Any]] = {}
    if nontech:
        from app.services.interview_question_model import resume_question_anchors

        anchors = resume_question_anchors(profile if isinstance(profile, dict) else {}, fresher=fresher)
        nt_plan = _fresh_nontech_plan(anchors, str(input.get("varietySeed") or ""), previous_questions)
        plan = {turn: str(meta["purpose"]) for turn, meta in nt_plan.items()}
    else:
        seed_val = str(input.get("varietySeed") or "")
        role_skills = skill_focus or _resume_grounded_role_skills(
            role, profile or {}, ctx, seed=seed_val, previous_subtopics=previous_subtopics
        )
        theory_skills = (role_skills + ["your core stack"] * 3)[:3]
        plan = _turn_plan(
            total=total,
            fresher=fresher,
            role_skills=role_skills,
            from_job=bool(skill_focus),
            seed=seed_val,
        )
    fresher_closing_turn = total if fresher else None
    turn_numbers = [
        t
        for t in range(1, total + 1)
        if t != fallback_turn and t != closing_turn and t != fresher_closing_turn
    ]
    batch_payload: dict[str, Any] = {
        "totalTurns": total,
        "role": role,
        "experienceLevel": level,
        "varietySeed": input.get("varietySeed"),
        "jobDescription": (input.get("jobDescription") or "")[:4000] or None,
        "turns": [{"turnNumber": t, "purpose": plan.get(t, "Resume-grounded interview question.")} for t in turn_numbers],
        "candidateSummary": {
            "skills": (ctx.get("skills") or [])[:16],
            "jobs": (ctx.get("jobs") or [])[:4],
            "resumeSnippet": (ctx.get("resumeSnippet") or "")[:2800],
        },
    }
    if nontech:
        batch_payload["anchors"] = anchors
    if previous_questions:
        batch_payload["previouslyAsked"] = previous_questions[-45:]
    if previous_subtopics:
        batch_payload["previousSubtopics"] = previous_subtopics
    user = json.dumps(batch_payload)
    system = (
        _batch_system_prompt_non_technical(total=total, role=role, level=level, fresher=fresher)
        if nontech
        else _batch_system_prompt(total=total, role=role, level=level, fresher=fresher)
    )
    ordered: list[dict[str, Any] | None] = [None] * total
    # Slots filled without the model: the follow-up and closing are written later, the fresher closing is fixed text.
    for turn in range(1, total + 1):
        if fallback_turn and turn == fallback_turn:
            pending = _pending_fallback_question()
            if nontech:
                pending = {
                    **pending,
                    "questionModel": "non_technical",
                    "scoringProfile": "followup",
                    "lookFor": ["stakeholder", "result"],
                }
            ordered[turn - 1] = pending
        elif closing_turn and turn == closing_turn:
            ordered[turn - 1] = closing_statement(role, str(input.get("varietySeed") or ""))
        elif fresher_closing_turn and turn == fresher_closing_turn:
            ordered[turn - 1] = closing_statement(role, str(input.get("varietySeed") or ""))

    def missing_turns() -> list[int]:
        return [t_ for t_ in turn_numbers if ordered[t_ - 1] is None]

    def apply_batch(raw: str) -> None:
        """Keep every valid question from this response; only the slots still empty are filled."""
        match = re.search(r"\{[\s\S]*\}", raw or "")
        if not match:
            return
        try:
            data = json.loads(match.group(0))
        except json.JSONDecodeError:
            return
        items = data.get("questions") if isinstance(data.get("questions"), list) else []
        for turn in missing_turns():
            item = next(
                (x for x in items if isinstance(x, dict) and str(x.get("turnNumber") or "").isdigit() and int(x["turnNumber"]) == turn),
                None,
            )
            if not item or not isinstance(item.get("question"), dict):
                continue
            prior = [str(q.get("text") or "") for q in ordered if q and q.get("text")]
            q = _parse_question(json.dumps({"question": item["question"]}), prior)
            # The opening and result turns are always about the same job, so only a near-copy counts as a repeat there.
            same_job_turn = turn == 1 or (nontech and str((nt_plan.get(turn) or {}).get("kind") or "") == "result")
            if q and previous_questions and similar_to_any(
                str(q.get("text") or ""), previous_questions, threshold=0.7 if same_job_turn else 0.6
            ):
                q = None
            if q and not nontech and 2 <= turn <= 4 and theory_skills:
                sub = str(q.get("subtopic") or "")
                if is_too_broad(str(q.get("text") or ""), theory_skills[turn - 2], sub):
                    _log.info("Interview plan: turn %s rejected as too broad: %s", turn, str(q.get("text") or "")[:120])
                    q = None
                elif previous_subtopics and sub and sub.strip().lower() in {x.lower() for x in previous_subtopics}:
                    q = None
            if q and nontech:
                meta = nt_plan.get(turn)
                if not meta or not _nontech_text_ok(str(q.get("text") or ""), str(meta.get("anchor") or "")):
                    q = None
                else:
                    q = _stamp_nontech_question(q, meta, anchors)
            if q:
                ordered[turn - 1] = q

    # The first call asks for every turn. If some come back unusable, the next call asks ONLY for those turns
    # (a much shorter answer) instead of regenerating the whole set, which used to double the start-up time.
    base_payload = json.loads(user)
    deadline = time.time() + REQUEST_DEADLINE_SECONDS
    for temperature in (0.78, 0.55, 0.38, 0.28):
        if time.time() > deadline:
            break
        need = missing_turns()
        if not need:
            break
        payload = dict(base_payload)
        if len(need) < len(turn_numbers):
            payload["turns"] = [x for x in base_payload["turns"] if x["turnNumber"] in need]
            payload["alreadyAsked"] = [q["text"] for q in ordered if q and q.get("text")]
        raw = await _gemini_generate(system, json.dumps(payload), temperature=temperature, max_tokens=8192)
        apply_batch(raw)
    if missing_turns():
        from app.services.gemini_client import status_snapshot

        _log.warning(
            "Interview plan: %d questions from the local fallback (Gemini: %s)",
            len(missing_turns()),
            (status_snapshot().get("lastError") or "no usable output")[:200],
        )
        for turn in missing_turns():
            prior = [str(q.get("text") or "") for q in ordered if q and q.get("text")] + previous_questions
            if nontech:
                meta = nt_plan.get(turn) or {}
                ordered[turn - 1] = _nontech_fallback_for_turn(
                    meta, anchors, prior, str(input.get("varietySeed") or "")
                )
            else:
                idx = turn - 2
                ordered[turn - 1] = _technical_fallback_question(
                    turn=turn,
                    purpose=str(plan.get(turn) or ""),
                    role=role,
                    prior=prior,
                    fresher=fresher,
                    skill_name=theory_skills[idx] if 0 <= idx < len(theory_skills) else (theory_skills[0] if theory_skills else ""),
                    seed=str(input.get("varietySeed") or ""),
                    ctx=ctx,
                )
    return {
        "questions": ordered,
        "fallbackTurn": fallback_turn,
        "closingTurn": closing_turn,
        "totalTurns": total,
    }


def _jd_batch_system_prompt(*, total: int, role: str, level: str, tier: str, question_model: str = "") -> str:
    nontech = question_model == "non_technical"
    difficulty = NONTECH_DIFFICULTY_BY_TIER.get(tier, "") if nontech else DIFFICULTY_BY_TIER.get(tier, "")
    if nontech:
        slot_rules = """- slot "jd": ask for a decision about the named target in THIS job: who is affected, what they would do, and what result they would watch. Name the skill or duty. Do not ask them to code, define a term, debug, or explain how a system is built.
- slot "jd-alignment": name a specific employer, project or duty that IS in candidateSummary and connect it to the target. Ask what they decided, what they did, and the result. Never invent employers, projects or numbers.
- slot "behavioural": ask for one specific past situation (start with "Tell me about a time" or "Describe a situation"), tied to the target duty. Ask what they did and the result."""
    else:
        slot_rules = """- slot "jd": ask about the named target as it is used in THIS job. Name the skill/tool/duty in the question. Not a
  story question, not a textbook definition on its own: ask how/why/which trade-off in the context of the job's work.
- slot "jd-alignment": name a specific employer, project or duty that IS in candidateSummary and connect it to the
  target requirement. Never invent employers, projects or numbers.
- slot "behavioural": ask for one specific past situation (start with "Tell me about a time" or "Describe a
  situation"), tied to the target duty."""
    return f"""You are {interviewer_name()}, a professional interviewer hiring for a specific job. Write the questions for this interview
in ONE JSON response. Total turns: {total}. Role: {role}. Candidate experience: {level}.
The interview is JOB-DESCRIPTION FIRST: about 80% of questions test the requirements in "jobDescription"
(required skills, tools, responsibilities); about 20% ask how the candidate's own past work (candidateSummary)
relates to those requirements; at least one is behavioural.
Rules:
- Generate exactly one question per item in "turns" and follow that item's "slot", "target" and "purpose" exactly.
{slot_rules}
- {difficulty}
- One question per turn, at most two sentences, under 45 words. Never two questions in one.
- No generic questions ("tell me about yourself", "what are your strengths", "why should we hire you").
- Every question distinct: different concept and angle. Never repeat or rephrase anything in "alreadyAsked".
- category must be one of: Technical, Experience, Problem Solving, Communication.
Return ONLY: {{"questions":[{{"turnNumber":1,"question":{{"text":"...","category":"...","keywords":["..."],"hint":"...","topic":"...","subtopic":"..."}}}}, ...]}}"""


async def _generate_jd_first_batch(
    input: dict, *, profile: Any, level: str, ctx: dict[str, Any], fresher: bool
) -> dict[str, Any]:
    """Job-link interview: the JD-first slot plan (interview_jd_plan) worded by the model, validated slot by slot.

    Off-plan output (wrong kind, off-target, duplicate) is rejected and only those slots are asked for again; any slot
    still empty after the retries gets a deterministic job-specific question, so the mix is always enforced."""
    from app.services.interview_jd_plan import stamp_nontech_jd_question
    from app.services.vendor.ats_score import extract_primary_skills_from_jd

    role = str(input.get("role") or "this role")
    jd = str(input.get("jobDescription") or "")
    skills = [str(s) for s in (input.get("skillFocus") or []) if str(s).strip()]
    for s in input.get("jdSkills") or extract_primary_skills_from_jd(jd, []):
        if str(s).strip() and all(str(s).lower() != k.lower() for k in skills):
            skills.append(str(s))
    question_model = str(input.get("questionModel") or "")
    seed_val = str(input.get("varietySeed") or "")
    plan = build_jd_first_plan(
        job_description=jd,
        jd_skills=skills[:8],
        level=level,
        fresher=fresher,
        resume_jobs=[str(j) for j in (ctx.get("jobs") or [])[:2]],
        question_model=question_model,
        seed=seed_val,
    )
    total = len(plan) + 1  # + spoken closing
    tier = seniority_tier(level, fresher)
    by_turn = {p["turnNumber"]: p for p in plan}
    ordered: list[dict[str, Any] | None] = [None] * total
    ordered[total - 1] = closing_statement(role, str(input.get("varietySeed") or ""))
    base_payload = {
        "totalTurns": total,
        "role": role,
        "experienceLevel": level,
        "seniority": tier,
        "varietySeed": input.get("varietySeed"),
        "jobDescription": jd[:5000],
        "turns": [{k: p[k] for k in ("turnNumber", "slot", "target", "purpose")} for p in plan],
        "candidateSummary": {
            "skills": (ctx.get("skills") or [])[:16],
            "jobs": (ctx.get("jobs") or [])[:4],
            "resumeSnippet": (ctx.get("resumeSnippet") or "")[:2800],
        },
    }
    previous_questions = [str(x).strip() for x in (input.get("previousQuestions") or []) if str(x or "").strip()][-60:]
    if previous_questions:
        base_payload["previouslyAsked"] = previous_questions[-45:]
    system = _jd_batch_system_prompt(total=total, role=role, level=level, tier=tier, question_model=question_model)
    system += "\n- \"previouslyAsked\" lists questions from this candidate's earlier interviews: never repeat or rephrase them."

    def missing() -> list[int]:
        return [p["turnNumber"] for p in plan if ordered[p["turnNumber"] - 1] is None]

    def apply(raw: str) -> None:
        match = re.search(r"\{[\s\S]*\}", raw or "")
        if not match:
            return
        try:
            data = json.loads(match.group(0))
        except json.JSONDecodeError:
            return
        items = data.get("questions") if isinstance(data.get("questions"), list) else []
        for turn in missing():
            item = next(
                (x for x in items if isinstance(x, dict) and str(x.get("turnNumber") or "").isdigit() and int(x["turnNumber"]) == turn),
                None,
            )
            if not item or not isinstance(item.get("question"), dict):
                continue
            prior = [str(q.get("text") or "") for q in ordered[:-1] if q and q.get("text")]
            q = _parse_question(json.dumps({"question": item["question"]}), prior)
            if q and previous_questions and similar_to_any(str(q.get("text") or ""), previous_questions):
                q = None
            if q and validate_slot_question(q, by_turn[turn], prior, jd):
                stamped = annotate_slot_question(q, by_turn[turn])
                if question_model == "non_technical":
                    stamped = stamp_nontech_jd_question(stamped, by_turn[turn])
                ordered[turn - 1] = stamped

    deadline = time.time() + JD_REQUEST_DEADLINE_SECONDS
    for temperature in (0.72, 0.5, 0.32):
        need = missing()
        if not need or time.time() > deadline:
            break
        payload = dict(base_payload)
        if len(need) < len(plan):
            payload["turns"] = [t for t in base_payload["turns"] if t["turnNumber"] in need]
            payload["alreadyAsked"] = [q["text"] for q in ordered[:-1] if q and q.get("text")]
        raw = await _gemini_generate(system, json.dumps(payload), temperature=temperature, max_tokens=8192)
        apply(raw)
    if missing():
        # Never block a candidate who came from a recruiter's job link: when Gemini is overloaded (503), rate-limited
        # (429) or times out, the plan's deterministic job-specific questions fill the empty slots (all of them if
        # needed), so the 6 JD / 2 alignment / 1 behavioural mix and the 20-minute interview still hold.
        from app.services.gemini_client import status_snapshot

        _log.warning(
            "JD-first interview: %d of %d questions from the job-specific fallback (Gemini: %s)",
            len(missing()),
            len(plan),
            (status_snapshot().get("lastError") or "no usable output")[:200],
        )
    for turn in missing():
        prior_texts = [str(q.get("text") or "") for q in ordered[:-1] if q and q.get("text")] + previous_questions
        ordered[turn - 1] = fallback_question_for_slot(
            by_turn[turn], role, question_model, seed=seed_val, prior=prior_texts
        )
    questions = [q for q in ordered if q]
    return {
        "questions": questions,
        "fallbackTurn": None,
        "closingTurn": None,
        "totalTurns": total,
        "jdFirst": True,
        "durationMinutes": JD_INTERVIEW_DURATION_MINUTES,
        "questionMix": plan_mix_counts(questions),
        "plannedMix": jd_question_mix(len(plan)),
    }
