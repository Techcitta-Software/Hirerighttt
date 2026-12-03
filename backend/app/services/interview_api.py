from __future__ import annotations

import asyncio
import copy
import hashlib
import os
import re
import threading
import time
from collections import OrderedDict
from typing import Any

from app.services.interview_agent import (
    _extract_projects,
    resolve_candidate_name,
    score_session,
    score_session_async,
    summarize_profile,
)
from app.services.interview_llm_eval import llm_eval_configured
from app.services.vendor.ats_score import compute_ats_score, extract_primary_skills_from_jd

FRESHER_INTERVIEW_TURN_COUNT = 7
EXPERIENCED_INTERVIEW_TURN_COUNT = 8
INTERVIEW_TURN_COUNT = EXPERIENCED_INTERVIEW_TURN_COUNT
FRESHER_GREETING_TEMPLATE = "Thanks for joining today — I am {name}, and I will guide you through this interview."


def fresher_greeting() -> str:
    """The fresher opening line, in the session interviewer's name (interviewer_persona.use_interviewer_name)."""
    from app.services.interviewer_persona import interviewer_name

    return FRESHER_GREETING_TEMPLATE.format(name=interviewer_name())


FRESHER_THANK_YOU = "Thank you for your time today. That is all from my side. Wishing you the best with your next steps."
_CODING_LANGUAGE_RE = (
    r"^(python|javascript|typescript|java|c\+\+|c#|go|golang|ruby|kotlin|swift|php|dart|rust|scala|r|node\.?js)$"
)
_SQL_SKILL_RE = r"^(sql|postgresql|postgres|mysql|sqlite|tsql|pl/?sql)$"


def llm_configured() -> bool:
    from app.services.gemini_client import gemini_configured

    return gemini_configured()


def resolve_interview_question_mode(options: dict | None = None) -> str:
    options = options or {}
    mode = options.get("mode")
    if mode == "vendor_jd":
        return "vendor_jd"
    if mode == "resume_only":
        return "resume_only"
    if mode in ("employer",) or options.get("applicationId") or options.get("jobId"):
        return "employer"
    if mode == "individual_jd":
        return "individual_jd"
    return "resume_only"


def analyze_interview_skill_match(
    *, job_description: str, required_skills: list, profile: dict, ctx: dict
) -> dict:
    resume_text = str(profile.get("resumeText") or ctx.get("resumeSnippet") or "")
    jd_skills = extract_primary_skills_from_jd(job_description, required_skills or [])
    legacy = compute_ats_score({"jobDescription": job_description, "resumeText": resume_text, "requiredSkills": jd_skills})
    return {
        "jdSkills": jd_skills,
        "matchedSkills": legacy.get("matchedSkills") or [],
        "missingSkills": legacy.get("missingSkills") or [],
        "atsScore": legacy.get("atsScore"),
        "jdMatchScore": legacy.get("jdMatchScore"),
        "resumeSkillCoverage": legacy.get("resumeSkillCoverage"),
        "atsBreakdown": None,
    }


_INTERNSHIP_RE = re.compile(r"\bintern(?:ship)?s?\b|\bapprentice(?:ship)?\b|\bsummer\s+trainee\b|\bindustrial\s+training\b", re.I)


def _is_internship_entry(item: dict) -> bool:
    return bool(_INTERNSHIP_RE.search(f"{item.get('jobTitle') or ''} {item.get('employmentType') or ''}"))


def _is_fresher(profile: dict | None, level: str, ctx: dict | None = None) -> bool:
    experience = str((profile or {}).get("totalExperience") or level or "")
    if re.search(r"fresher|student|no (?:work )?experience|^0(?:\s*(?:years?|months?))?$|less than 1", experience, re.I):
        return True
    jobs = (ctx or {}).get("jobs") or []
    work = (profile or {}).get("workExperiences") or []
    # A real job (any non-internship employment) means the candidate is not a fresher. Internships and
    # apprenticeships are training, so a resume with only those still counts as a fresher.
    if jobs or any(
        ((item or {}).get("company") or (item or {}).get("jobTitle")) and not _is_internship_entry(item or {})
        for item in work
    ):
        return False
    # The candidate's OWN stated experience (not the job's required level): "4 years", "2+ yrs", "3-5 years".
    stated = str((profile or {}).get("totalExperience") or "")
    years = re.search(r"(\d+(?:\.\d+)?)\s*(?:\+|-|–|to)?\s*(?:\d+\s*)?(?:years?|yrs?)\b", stated, re.I)
    if years and float(years.group(1)) >= 1:
        return False
    return True


def _clean_skill(value: str) -> str:
    return str(value or "").strip()


def _is_coding_language(skill: str) -> bool:
    return bool(re.match(_CODING_LANGUAGE_RE, _clean_skill(skill), re.I))


def _is_sql_skill(skill: str) -> bool:
    return bool(re.match(_SQL_SKILL_RE, re.sub(r"\s+", "", _clean_skill(skill)), re.I))


def _pick_fresher_language(skills: list) -> str:
    known = [_clean_skill(skill) for skill in skills if _clean_skill(skill)]
    return next((skill for skill in known if _is_coding_language(skill)), "a programming language you know")


def _pick_fresher_other_skill(skills: list, coding_language: str) -> str:
    skip = {re.sub(r"[^a-z0-9+#]", "", value.lower()) for value in (coding_language, "SQL", "PostgreSQL", "MySQL")}
    for skill in skills:
        value = _clean_skill(skill)
        key = re.sub(r"[^a-z0-9+#]", "", value.lower())
        if value and key not in skip and not _is_sql_skill(value) and not _is_coding_language(value):
            return value
    return "a skill you know"


def _short_project_label(text: str) -> str:
    t = str(text or "").strip()
    if not t:
        return ""
    if len(t) <= 72:
        return t
    return f"{t[:69].rstrip()}…"


def _project_kind(evidence: str) -> str:
    if re.search(r"pipeline|etl|spark|airflow|warehouse", evidence, re.I):
        return "pipeline"
    if re.search(r"api|endpoint|authentication|backend|rest", evidence, re.I):
        return "api"
    if re.search(r"react|frontend|front.end|interface|web page|html|css", evidence, re.I):
        return "ui"
    if re.search(r"model|machine learning|prediction|classifier|tensorflow|pytorch", evidence, re.I):
        return "ml"
    return "general"


def _fresher_project_question_text(slot: int, project_line: str, last_answer: str = "") -> str:
    label = _short_project_label(project_line)
    evidence = f"{project_line} {last_answer if slot == 2 else ''}".lower()
    kind = _project_kind(evidence)
    if slot == 1:
        if label:
            return (
                f"I see {label} on your background. "
                "What part did you build yourself, and which tools or languages did you use?"
            )
        return "Pick one college or personal project. What was your part, and what did you use to build it?"
    follow = {
        "ui": "when a button or form did not behave the way you expected, how did you track down the cause?",
        "api": "when a request failed or returned the wrong data, how did you debug it?",
        "pipeline": "when data looked wrong in your pipeline step, how did you find where it broke?",
        "ml": "how did you check that your model or script worked on data it had not seen in training?",
        "general": "when something in that project failed, how did you figure out what went wrong?",
    }[kind]
    if label:
        return f"Staying on {label} — {follow}"
    return f"On that same project, {follow}"


def _fresher_question(turn: int, first: str, skills: list, projects: list, last_answer: str = "") -> dict:
    name = first if first and first != "there" else ""
    language = _pick_fresher_language(skills)
    other = _pick_fresher_other_skill(skills, language)
    project_line = str(projects[0] if projects else "")
    if turn <= 1:
        greeting = fresher_greeting()
        lead = f"{greeting} {name}," if name else greeting
        return {
            "text": f"{lead} to start, tell me a bit about yourself — your studies, what you've picked up so far, and the kind of role you want.".replace("  ", " ").strip(),
            "category": "Communication",
            "keywords": ["about yourself", "education", "background", "introduction"],
            "hint": "About a minute: who you are, your studies, and one thing you want from this role.",
            "topic": "About yourself",
            "focus": "structured-fresher-intro",
        }
    if turn == 2:
        return {
            "text": f"{(name + ', ') if name else ''}in simple terms, explain one basic idea in {language} — keep it short.",
            "category": "Technical",
            "keywords": [language.lower(), "language"],
            "hint": "Explain the concept in simple words. No job story is required.",
            "topic": language,
            "focus": "structured-theory-2",
        }
    if turn == 3:
        return {
            "text": f"{(name + ', ') if name else ''}explain how INNER JOIN differs from LEFT JOIN in SQL.",
            "category": "Technical",
            "keywords": ["sql", "join"],
            "hint": "Use a simple table example. Employment is not required.",
            "topic": "SQL",
            "focus": "structured-theory-3",
        }
    if turn == 4:
        return {
            "text": f"{(name + ', ') if name else ''}in simple terms, explain one basic idea in {other} — keep it short.",
            "category": "Technical",
            "keywords": [other.lower(), "skill"],
            "hint": "Explain the concept in simple words. No job story is required.",
            "topic": other,
            "focus": "structured-theory-4",
        }
    if turn == 5:
        body = _fresher_project_question_text(1, project_line)
        return {
            "text": f"{(name + ', ') if name else ''}{body}".strip(),
            "category": "Experience",
            "keywords": ["project", "built", "tools"],
            "hint": "Talk about a real academic or personal project.",
            "topic": "Project contribution",
            "focus": "structured-project-1",
        }
    if turn == 6:
        body = _fresher_project_question_text(2, project_line, last_answer)
        return {
            "text": f"{(name + ', ') if name else ''}{body}".strip(),
            "category": "Problem Solving",
            "keywords": ["project", "testing", "debug"],
            "hint": "Stay on the same project and get more technical.",
            "topic": "Project technical",
            "focus": "structured-project-2",
        }
    return {
        "text": f"{name}, {FRESHER_THANK_YOU[0].lower()}{FRESHER_THANK_YOU[1:]}" if name else FRESHER_THANK_YOU,
        "category": "Communication",
        "keywords": ["closing", "thanks"],
        "hint": "A brief, professional sign-off is fine.",
        "topic": "Closing",
        "focus": "structured-closing",
    }


async def generate_adaptive_question(input: dict) -> dict:
    from app.services.interview_llm_questions import generate_adaptive_question_llm
    from app.services.interviewer_persona import use_interviewer_name

    # `interviewerName`: the session persona's name, used in every prompt / line written for this question.
    with use_interviewer_name(input.get("interviewerName")):
        return await generate_adaptive_question_llm(input)


async def generate_adaptive_question_batch(input: dict) -> dict:
    from app.services.interview_llm_questions import generate_adaptive_question_batch_llm
    from app.services.interviewer_persona import use_interviewer_name

    with use_interviewer_name(input.get("interviewerName")):
        return await generate_adaptive_question_batch_llm(input)


def resolve_interview_total_turns(profile: dict | None, level: str, ctx: dict | None = None) -> int:
    if _is_fresher(profile, level, ctx):
        return FRESHER_INTERVIEW_TURN_COUNT
    return EXPERIENCED_INTERVIEW_TURN_COUNT  # 1 opening + 3 skills + 2 projects + fallback + closing


async def generate_vendor_job_question(input: dict, _options: dict | None = None) -> dict:
    from app.services.interview_llm_questions import generate_adaptive_question_llm

    enriched = {**input, "jobDescription": input.get("jobDescription") or ""}
    q = await generate_adaptive_question_llm(enriched)
    return {**q, "focus": "vendor-jd-llm"}


async def generate_interview_turn(input: dict) -> dict:
    answer = str(input.get("answer") or "").strip()
    qtext = str((input.get("question") or {}).get("text") or "")
    ack = "Thanks for sharing." if answer else "Take your time when you're ready."
    return {
        "acknowledgment": ack,
        "transition": "Let's continue.",
        "questionIndex": int(input.get("questionIndex") or 0),
        "lastQuestion": qtext[:200],
    }


def get_interview_interactive_flow_json() -> dict:
    return {
        "phases": ["day_check", "confirm_role", "questions"],
        "commands": ["next", "repeat", "slower", "pause"],
    }


def process_interview_interactive(input: dict) -> dict:
    phase = str(input.get("phase") or "day_check")
    user_text = str(input.get("userText") or "").strip()
    role = str(input.get("role") or "Full Stack Engineer")
    if phase == "day_check":
        return {"phase": "confirm_role", "prompt": f"Ready to begin your {role} interview?", "heard": user_text}
    if phase == "confirm_role":
        return {"phase": "questions", "prompt": "Great — first question coming up.", "heard": user_text}
    return {"phase": phase, "prompt": "Continue when ready.", "heard": user_text}


def _drop_unscored_turns(questions: list, answers: list) -> tuple[list, list]:
    """The closing sign-off is not a question: exclude it (and its answer) from scoring."""
    keep = [
        i
        for i, q in enumerate(questions)
        if not (isinstance(q, dict) and q.get("focus") in ("structured-closing", "pending-closing"))
    ]
    return [questions[i] for i in keep], [answers[i] if i < len(answers) else "" for i in keep]


async def score_interview_session(input: dict) -> dict:
    scored_questions, scored_answers = _drop_unscored_turns(input.get("questions") or [], input.get("answers") or [])
    input = {**input, "questions": scored_questions, "answers": scored_answers}
    kwargs = {
        "role": input.get("role") or "Full Stack Engineer",
        "level": input.get("level") or "1–3 years",
        "questions": input.get("questions") or [],
        "answers": input.get("answers") or [],
        "profile": input.get("profile"),
        "integrity": input.get("integrity"),
        "name": input.get("accountName") or "Candidate",
        "duration_seconds": input.get("durationSeconds"),
        # Job interviews: Role Skills Fit is measured against the job's required skills.
        "required_skills": [str(s) for s in (input.get("requiredSkills") or []) if str(s).strip()],
    }
    if llm_eval_configured():
        return await score_session_async(**kwargs)
    return score_session(**kwargs)


RESUME_PARSE_SYSTEM = """You are a precise resume parser. Extract structured data from the resume text and return ONLY valid JSON.

RULES
- Only extract what the resume explicitly states. Never invent companies, titles, dates, skills or numbers.
- fullName is the candidate's PERSON name (e.g. "Priya Sharma"), never a job title, a technology, a product or an API
  (never "Gemini API", "Google", "Amazon Bedrock"). Two-column resumes can be read out of order and a surname can sit
  on its own line: use the email address to confirm the full name ("Bharath Krishna" + "Pachimatla" ->
  "Bharath Krishna Pachimatla").
- currentRole is the title of the most recent job (without the city or country); if there is no job, the target role in the headline.
- Dates: keep what the resume says ("May 2026", "2022", "Present"). Never guess a date.
- workExperiences: employment only. Academic/personal projects, coursework and "Project:" lines are NOT jobs.
- skills: the candidate's own skills, in their own words, from the skills section and the experience. No duplicates, no sentences.
- certifications: each certification separately (name + issuing organization). Never merge two into one.
- education: each degree separately as written ("B.Tech, Computer Science"), with the institution and the years shown.
- If a field is not in the resume use "" or [].

JSON SCHEMA
{"fullName":"","currentRole":"","totalExperience":"","currentLocation":"",
 "skills":[""],
 "whoAreYou":"2-3 sentence summary written in first person from the resume",
 "whatDrivesYou":"","keyStrengths":"","experienceSummary":"",
 "workExperiences":[{"jobTitle":"","company":"","employmentType":"Full-time","startDate":"","endDate":"","currentlyWorking":false,"location":"","responsibilities":""}],
 "achievements":[""],
 "metrics":[{"metric":"","contribution":"","impact":"","timePeriod":""}],
 "certifications":[{"name":"","organization":"","dateEarned":"","credentialId":""}],
 "education":[{"degree":"","institution":"","startYear":"","endYear":""}]}"""


def _resume_fallback_extract(text: str) -> dict:
    """No AI available: a minimal, honest extract (the browser's own parser already fills everything else)."""
    ctx = summarize_profile({"resumeText": text}, "Candidate")
    from app.services.candidate_name import resume_name

    named = resume_name({"resumeText": text})
    from app.services.interview_question_model import apply_question_model

    return apply_question_model(
        {
            "fullName": named,
            "resumeFullName": named,
            "skills": ctx.get("skills") or [],
            "resumeText": text[:50000],
        }
    )


# The onboarding flow parses the same resume more than once (upload, then the profile step). A successful AI extract
# is remembered per process for an hour, keyed by a hash of the resume text (bounded LRU).
_RESUME_PARSE_CACHE_TTL_S = 3600.0
_RESUME_PARSE_CACHE_MAX = 256
_resume_parse_cache: OrderedDict[str, tuple[float, dict]] = OrderedDict()
_resume_parse_lock = threading.Lock()


def _resume_cache_get(key: str) -> dict | None:
    with _resume_parse_lock:
        hit = _resume_parse_cache.get(key)
        if not hit:
            return None
        at, value = hit
        if time.monotonic() - at > _RESUME_PARSE_CACHE_TTL_S:
            _resume_parse_cache.pop(key, None)
            return None
        _resume_parse_cache.move_to_end(key)
        return copy.deepcopy(value)


def _resume_cache_put(key: str, value: dict) -> None:
    with _resume_parse_lock:
        _resume_parse_cache[key] = (time.monotonic(), copy.deepcopy(value))
        _resume_parse_cache.move_to_end(key)
        while len(_resume_parse_cache) > _RESUME_PARSE_CACHE_MAX:
            _resume_parse_cache.popitem(last=False)


def _resume_parse_thinking() -> str | None:
    """Field extraction needs no deep reasoning. RESUME_PARSE_THINKING=low|medium|high raises it, =off removes it."""
    value = (os.environ.get("RESUME_PARSE_THINKING") or "minimal").strip().lower()
    return None if value in ("", "off", "default", "none") else value


def _rules_parse_response(extract: dict) -> dict:
    """A rules/fallback extract. It is never labelled as a Gemini extract."""
    from app.services.resume_parse.merge import apply_company_places

    out = apply_company_places(dict(extract))
    for key in list(out):
        if key.startswith("_") or key in ("headline", "phoneE164", "links"):
            out.pop(key, None)
    out.pop("source", None)
    out["_responseSource"] = "rules"
    return out


def _blank_field(value: object) -> bool:
    if value is None:
        return True
    if isinstance(value, str):
        return not value.strip()
    if isinstance(value, list):
        return len(value) == 0
    return False


_RULE_FACT_FIELDS = (
    "email",
    "phone",
    "currentRole",
    "currentLocation",
    "skills",
    "workExperiences",
    "education",
    "certifications",
    "achievements",
    "experienceSummary",
    "whoAreYou",
)


def _rules_are_rich(rules: dict) -> bool:
    """Name plus skills or a job: enough to answer without waiting out a slow model."""
    return bool(str(rules.get("fullName") or "").strip()) and bool(rules.get("skills") or rules.get("workExperiences"))


def _fill_blank_facts(extract: dict, rules: dict) -> dict:
    """The model writes the summary. Facts the rules already read from the text fill any blank the model left."""
    for field in _RULE_FACT_FIELDS:
        if _blank_field(extract.get(field)) and not _blank_field(rules.get(field)):
            extract[field] = rules[field]
    return extract


async def parse_resume_with_ai(text: str) -> dict | None:
    """Structured resume extraction with hedged Gemini. Falls back to a minimal rules extract.

    The returned dict carries `_responseSource` of `llm`, `rules`, or `cache` for `/api/resume/parse`.
    Only a real Gemini extract is cached, and only that extract keeps `source: gemini`.
    """
    import json
    import re

    from app.services.gemini_client import gemini_configured, generate_content_hedged
    from app.services.resume_parse.merge import apply_company_places

    clean = str(text or "").strip()
    if len(clean) < 40:
        return None
    if not gemini_configured():
        from app.services.resume_parse.deterministic import rules_extract

        try:
            rules_only = rules_extract(clean[:50000])
        except Exception:
            rules_only = {}
        if rules_only:
            rules_only = {**rules_only, "resumeText": clean[:50000]}
            return _rules_parse_response(rules_only)
        return _rules_parse_response(_resume_fallback_extract(clean))

    cache_key = hashlib.sha256(clean[:50000].encode("utf-8", "ignore")).hexdigest()
    cached = _resume_cache_get(cache_key)
    if cached is not None:
        from app.services.interview_question_model import apply_question_model

        hit = apply_question_model(cached)
        hit.pop("_responseSource", None)
        hit["_responseSource"] = "cache"
        return hit

    from app.services.resume_parse.deterministic import rules_extract

    rules_task = asyncio.create_task(asyncio.to_thread(rules_extract, clean[:50000]))

    async def _model_json() -> dict | None:
        result = await generate_content_hedged(
            system=RESUME_PARSE_SYSTEM,
            user="RESUME TEXT:\n" + clean[:12000],
            temperature=0.1,
            max_tokens=4096,
            json_mode=True,
            hedge_after=2.5,
            cap=6.5,
            thinking=_resume_parse_thinking(),
        )
        match = re.search(r"\{[\s\S]*\}", result.text) if result else None
        parsed = json.loads(match.group(0)) if match else None
        return parsed if isinstance(parsed, dict) else None

    model_task = asyncio.create_task(_model_json())
    try:
        rules = await rules_task
    except Exception:
        rules = {}
    data: dict | None = None
    try:
        if _rules_are_rich(rules):
            data = await asyncio.wait_for(asyncio.shield(model_task), timeout=3.5)
        else:
            data = await model_task
    except asyncio.TimeoutError:
        data = None
        model_task.cancel()
    except Exception:
        data = None
    if not isinstance(data, dict) or not (data.get("fullName") or data.get("skills")):
        if rules:
            return _rules_parse_response({**rules, "resumeText": clean[:50000]})
        return _rules_parse_response(_resume_fallback_extract(clean))

    # Keep only the fields we asked for, and guard the two that a model sometimes gets wrong.
    allowed = {
        "fullName", "currentRole", "totalExperience", "currentLocation", "skills", "whoAreYou", "whatDrivesYou",
        "keyStrengths", "experienceSummary", "workExperiences", "achievements", "metrics", "certifications", "education",
    }
    extract = {k: v for k, v in data.items() if k in allowed}
    extract["resumeText"] = clean[:50000]
    if rules:
        extract = _fill_blank_facts(extract, rules)
    from app.services.resume_parse.deterministic import is_place_or_relocation, peel_place_from_title

    jobs = extract.get("workExperiences")
    if isinstance(jobs, list):
        cleaned_jobs = []
        for job in jobs:
            if not isinstance(job, dict):
                cleaned_jobs.append(job)
                continue
            raw_title = str(job.get("jobTitle") or "").strip()
            peeled = peel_place_from_title(raw_title)
            place_title = is_place_or_relocation(peeled) or (bool(raw_title) and not peeled)
            cleaned_jobs.append({
                **job,
                "jobTitle": "" if place_title else peeled,
                "location": str(job.get("location") or "").strip() or (raw_title if place_title else ""),
            })
        extract["workExperiences"] = cleaned_jobs
    raw_role = str(extract.get("currentRole") or "").strip()
    role = peel_place_from_title(raw_role)
    if is_place_or_relocation(role) or (raw_role and not role):
        replacement = peel_place_from_title(str((rules or {}).get("currentRole") or ""))
        extract["currentRole"] = "" if is_place_or_relocation(replacement) else replacement
    elif role:
        extract["currentRole"] = role
    extract = apply_company_places(extract)
    # The name must be the one written on the resume (never a job title, never the signup name); "KAVYA IYER" -> "Kavya Iyer".
    from app.services.candidate_name import resume_name

    named = resume_name({"resumeFullName": extract.get("fullName"), "resumeText": clean})
    extract["fullName"] = named
    extract["resumeFullName"] = named
    extract["source"] = "gemini"
    from app.services.interview_question_model import apply_question_model

    extract = apply_question_model(extract)
    extract.pop("_responseSource", None)
    _resume_cache_put(cache_key, extract)  # only real AI extracts are cached; a fallback retries the model next time
    extract["_responseSource"] = "llm"
    return extract


def vendor_skill_focus(skill_analysis: dict | None, required_skills: list | None, limit: int = 3) -> list[str]:
    """Skills for the skill-question turns of a vendor job interview.

    Skills found in BOTH the job description and the resume come first (in JD order), so questions test what
    the candidate claims and the job needs; if fewer than `limit` match, the rest of the JD skills fill in.
    """
    analysis = skill_analysis or {}
    jd_skills = [str(s).strip() for s in (analysis.get("jdSkills") or required_skills or []) if str(s).strip()]
    matched = {str(s).strip().lower() for s in analysis.get("matchedSkills") or [] if str(s).strip()}
    ordered = [s for s in jd_skills if s.lower() in matched]
    ordered += [s for s in analysis.get("matchedSkills") or [] if str(s).strip() and str(s).strip().lower() not in {o.lower() for o in ordered}]
    for s in jd_skills:
        if len(ordered) >= limit:
            break
        if s.lower() not in {o.lower() for o in ordered}:
            ordered.append(s)
    return [str(s) for s in ordered[:limit]]


def build_jd_coverage_plan(**kwargs) -> dict:
    jd = str(kwargs.get("jobDescription") or "")
    skills = kwargs.get("requiredSkills") or extract_primary_skills_from_jd(jd, [])
    return {"skills": skills, "topics": skills[:6]}


def resolve_exact_interview_role(profile: dict | None, role: str) -> str:
    profile = profile or {}
    return str(profile.get("currentRole") or role or "Software professional")
