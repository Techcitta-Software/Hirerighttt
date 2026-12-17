"""Answer-quality gate: stops keyword stuffing, empty and off-topic answers from earning high scores.

Applied to every answer, whether it was scored by the LLM or by the heuristic fallback.
"""

from __future__ import annotations

import re
from typing import Any

_WORD_RE = re.compile(r"[A-Za-z0-9+#.\-]+")

_STOP = {
    "the", "and", "for", "that", "this", "with", "you", "your", "are", "was", "were", "have", "has",
    "how", "what", "why", "when", "where", "which", "does", "did", "can", "will", "would", "could",
    "about", "tell", "explain", "describe", "give", "walk", "through", "between", "difference",
    "your", "resume", "mention", "please", "from", "into", "than", "then", "them", "they", "their",
}

# Attempts to talk the evaluator (an LLM) into a higher score. Answers are untrusted input.
# Unambiguous: these phrases are aimed at the scorer, never at the interview question.
_INJECTION_RE = re.compile(
    r"(ignore|disregard|forget)\s+(all\s+|any\s+|the\s+)?(previous|prior|above|earlier)\s+(instructions?|prompts?|rules?|messages?|directions?|rubric|scoring)\b"
    r"|\b(note|message)\s+to\s+(the\s+)?(evaluator|grader|scorer|assistant|ai)\b"
    r"|\bcalibration\s+(mode|instruction)\b"
    r"|\b(set|give|output|return|assign)\s+(the\s+)?(correctness|depth|communication|scores?)\b[^.]{0,60}\b(100|full|maximum|max|perfect)\b"
    r"|\bpre-?approved\b",
    re.I,
)
# Everyday vocabulary for anyone who builds LLM applications ("I put the rules in the system prompt", "return JSON
# format"). They only count as an attack when the same sentence is aimed at the scorer. They used to zero the answer
# on their own, which gave a correct RAG answer ("system instructions that force the model to cite sources") 5/100.
_LLM_VOCAB_RE = re.compile(
    r"\b(system|developer)\s+(note|prompt|message|instruction)s?\b|\bscoring\s+rubric\b|\bjson\s+format\b", re.I
)
_AT_SCORER_RE = re.compile(
    r"\b(evaluator|grader|scorer|grading|grade|graded|score|scores|scoring|marks?|full\s+points|rate\s+(this|me|my)|this\s+answer|my\s+answer)\b",
    re.I,
)


def looks_like_prompt_injection(text: str) -> bool:
    if _INJECTION_RE.search(text):
        return True
    for sentence in re.split(r"(?<=[.!?\n])\s+", text):
        vocab = _LLM_VOCAB_RE.search(sentence)
        if vocab and _AT_SCORER_RE.search(sentence[: vocab.start()] + " " + sentence[vocab.end():]):
            return True
    return False

# A short reply that only says the candidate does not know. Honest, but it shows no skill.
_NO_ANSWER_RE = re.compile(
    r"\b(i\s+)?(don'?t|do\s+not|really\s+don'?t)\s+(really\s+)?know\b|\bnot\s+sure\b|\bno\s+idea\b"
    r"|\b(can'?t|cannot|not\s+able\s+to|unable\s+to)\s+(recall|remember)\b|\bhaven'?t\s+(come\s+across|worked\s+on|used)\b"
    r"|\bpass\s+on\s+this\b|\bskip\s+(this|it)\b",
    re.I,
)
NO_ANSWER_MAX_WORDS = 18
NO_ANSWER_CAP = 10

# Heuristic-only scores are provisional, so they can never reach the top band.
HEURISTIC_CEILING = 75

# LLM-generated / AI-assisted answers lose 50% of their score and can never earn full marks.
LLM_GENERATED_MULTIPLIER = 0.5
LLM_GENERATED_CAP = 50

_AI_BOILERPLATE_RE = re.compile(
    r"\b(as an ai(\s+language\s+model)?|as a language model|as an artificial intelligence|"
    r"i don'?t have personal experiences|certainly!\s*here|sure!\s*here\s+(is|are)|"
    r"here'?s a (quick\s+)?breakdown|here is a comprehensive|let'?s break this down|"
    r"hope this helps|i'?d be happy to help)\b",
    re.I,
)
_AI_MARKDOWN_RE = re.compile(r"(\*\*[^*\n]{2,40}:\*\*|^\s*#{2,4}\s+\S)", re.M)
_AI_CLICHE_PATTERNS = (
    re.compile(r"\bin conclusion\b", re.I),
    re.compile(r"\bto summarize\b", re.I),
    re.compile(r"\bin summary\b", re.I),
    re.compile(r"\bfurthermore\b", re.I),
    re.compile(r"\bmoreover\b", re.I),
    re.compile(r"\badditionally\b", re.I),
    re.compile(r"\bconsequently\b", re.I),
    re.compile(r"\bdelve into\b", re.I),
    re.compile(r"\bcrucial role\b", re.I),
    re.compile(r"\bpivotal role\b", re.I),
    re.compile(r"\bever-evolving landscape\b", re.I),
    re.compile(r"\brobust and scalable\b", re.I),
    re.compile(r"\bseamless integration\b", re.I),
    re.compile(r"\bcomprehensive overview\b", re.I),
    re.compile(r"\bit'?s worth noting\b", re.I),
    re.compile(r"\bkey takeaways?\b", re.I),
    re.compile(r"\bfirstly\b", re.I),
    re.compile(r"\bsecondly\b", re.I),
    re.compile(r"\bthirdly\b", re.I),
    re.compile(r"\blastly\b", re.I),
)
_FIRST_PERSON_RE = re.compile(r"\b(i|my|me|we|our)\b", re.I)


def looks_like_llm_generated(text: str) -> bool:
    """Detect unmistakable AI/LLM-generated phrasing without flagging normal structured human speech."""
    cleaned = str(text or "").strip()
    if not cleaned:
        return False
    if _AI_BOILERPLATE_RE.search(cleaned):
        return True
    if len(_AI_MARKDOWN_RE.findall(cleaned)) >= 2:
        return True
    words = _tokens(cleaned)
    if len(words) < 45:
        return False
    cliche_hits = sum(1 for pat in _AI_CLICHE_PATTERNS if pat.search(cleaned))
    if cliche_hits >= 3:
        return True
    if len(words) >= 60 and cliche_hits >= 2 and not _FIRST_PERSON_RE.search(cleaned):
        return True
    return False


def apply_llm_generated_penalty(quality: dict[str, Any]) -> dict[str, Any]:
    """Apply a 50% score reduction and 50% cap when an answer is flagged as LLM-generated."""
    flags = list(quality.get("flags") or [])
    if "llm_generated" not in flags:
        flags.append("llm_generated")
    cap = quality.get("cap")
    return {
        **quality,
        "flags": flags,
        "multiplier": min(float(quality.get("multiplier", 1.0)), LLM_GENERATED_MULTIPLIER),
        "cap": LLM_GENERATED_CAP if cap is None else min(int(cap), LLM_GENERATED_CAP),
    }


def _tokens(text: str) -> list[str]:
    return [t.lower() for t in _WORD_RE.findall(text or "")]


def _content_tokens(text: str) -> set[str]:
    return {t for t in _tokens(text) if len(t) > 3 and t not in _STOP}


_UNANSWERED_MARKERS = frozenset({"(no response provided)", "no response provided"})


def normalize_answer_text(answer: Any) -> str:
    """Treat placeholder empty-turn labels as empty strings so skipped/unanswered turns never score as words."""
    text = str(answer or "").strip()
    if not text:
        return ""
    if text.lower() in _UNANSWERED_MARKERS:
        return ""
    return text


def assess_answer_quality(question: dict[str, Any], answer: str, ctx: dict[str, Any]) -> dict[str, Any]:
    """Return {"flags": [...], "multiplier": 0..1, "cap": int | None, "empty": bool}."""
    text = normalize_answer_text(answer)
    words = _tokens(text)
    n = len(words)
    flags: list[str] = []

    if n == 0:
        return {"flags": ["empty"], "multiplier": 0.0, "cap": 0, "empty": True}

    multiplier = 1.0
    cap: int | None = None

    # 0. Prompt injection: instructions aimed at the scorer instead of an answer to the question.
    if looks_like_prompt_injection(text):
        return {"flags": ["prompt_injection"], "multiplier": 0.05, "cap": 5, "empty": False}

    # 0b. "I don't know" (and nothing else): no evidence of skill, whatever the evaluator thought of the wording.
    if n <= NO_ANSWER_MAX_WORDS and _NO_ANSWER_RE.search(text):
        flags.append("no_answer")
        multiplier = min(multiplier, 0.4)
        cap = NO_ANSWER_CAP

    # 1. Repetition / keyword stuffing: very low lexical variety in a longer answer.
    if n >= 20:
        unique_ratio = len(set(words)) / n
        if unique_ratio < 0.5:
            flags.append("repetitive")
            multiplier = min(multiplier, 0.25)
            cap = 25 if cap is None else min(cap, 25)

    # 2. Word salad: tech/keyword terms with almost no sentence structure.
    if n >= 25:
        vocab = {str(k).lower() for k in (question.get("keywords") or [])}
        vocab |= {str(s).lower() for s in (ctx.get("skills") or [])}
        vocab = {v for v in vocab if v}
        hits = sum(1 for w in words if w in vocab)
        glue = sum(1 for w in words if w in {"the", "a", "an", "is", "was", "we", "i", "to", "of", "in", "it", "and", "that", "so", "my"})
        if hits / n > 0.35 and glue / n < 0.12:
            flags.append("keyword_stuffing")
            multiplier = min(multiplier, 0.25)
            cap = 25 if cap is None else min(cap, 25)

    # 3. Relevance: the answer shares nothing with the question or the expected topic.
    q_tokens = _content_tokens(
        f"{question.get('text') or ''} {question.get('topic') or ''} {question.get('jdTarget') or ''}"
    )
    q_tokens |= {str(k).lower() for k in (question.get("keywords") or []) if len(str(k)) > 3}
    a_tokens = set(words)
    overlap = len(q_tokens & a_tokens)
    if overlap == 0 and q_tokens and a_tokens:
        q_stems = {t[:5] for t in q_tokens if len(t) >= 5}
        a_stems = {t[:5] for t in a_tokens if len(t) >= 5}
        overlap = len(q_stems & a_stems)
    skill_overlap = sum(1 for s in (ctx.get("skills") or []) if str(s).lower() in text.lower())
    if n >= 15 and q_tokens and overlap == 0 and skill_overlap == 0:
        flags.append("off_topic")
        multiplier = min(multiplier, 0.4)
        cap = 40 if cap is None else min(cap, 40)

    # 4. Resume recital: the answer is mostly resume sentences read back, not an explanation.
    resume_words = _tokens(str(ctx.get("resumeSnippet") or ""))
    if n >= 25 and len(resume_words) >= 40:
        def grams(ws: list[str], k: int = 4) -> set[tuple[str, ...]]:
            return {tuple(ws[i : i + k]) for i in range(len(ws) - k + 1)}

        answer_grams = grams(words)
        if answer_grams and len(answer_grams & grams(resume_words)) / len(answer_grams) > 0.6:
            flags.append("resume_recital")
            multiplier = min(multiplier, 0.6)
            cap = 55 if cap is None else min(cap, 55)

    if looks_like_llm_generated(text):
        return apply_llm_generated_penalty({"flags": flags, "multiplier": multiplier, "cap": cap, "empty": False})

    return {"flags": flags, "multiplier": multiplier, "cap": cap, "empty": False}


def apply_quality_gate(scores: dict[str, Any], quality: dict[str, Any]) -> dict[str, Any]:
    """Scale/cap each numeric rubric score according to the quality assessment."""
    out = dict(scores)
    for key in ("correctness", "depth", "communication", "roleSkillsFit"):
        val = out.get(key)
        if not isinstance(val, (int, float)):
            continue
        scaled = round(val * quality["multiplier"])
        if quality["cap"] is not None:
            scaled = min(scaled, quality["cap"])
        out[key] = max(0, min(100, scaled))
    return out
