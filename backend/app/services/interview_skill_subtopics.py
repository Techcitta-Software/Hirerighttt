"""Checks on AI-written technical questions. The AI chooses the sub-topic and writes the question; nothing here
supplies question text.

- `is_too_broad`: rejects textbook-overview questions ("why would you use machine learning?", "what is React?") so a
  theory turn always lands on a specific concept inside the skill (for example L1 vs L2 regularisation).
- `similar_to_any`: rejects a question already asked in the candidate's earlier interviews, exact or lightly reworded.
"""

from __future__ import annotations

import re
from collections.abc import Iterable

_WS = re.compile(r"\s+")
_PUNCT = re.compile(r"[^a-z0-9+#]+")


def _norm(text: str) -> str:
    return _WS.sub(" ", _PUNCT.sub(" ", str(text or "").lower())).strip()


_BROAD_PATTERNS = (
    r"\bwhy (?:would|do|does|should|did|might|is|are|can)?\s*(?:you|we|one|companies|teams|people|someone|it)?\s*(?:use|choose|need|prefer|learn|pick)\b",
    r"\bwhy is .{0,40}\b(?:important|useful|popular|used|needed)\b",
    r"\bwhat (?:are|is) the (?:main |key )?(?:benefits?|advantages?|uses?|importance|purpose|role)\b",
    r"^\s*what (?:is|are|do you mean by) [a-z0-9+#./ -]{1,40}\??\s*$",
    r"^\s*(?:can you )?(?:explain|describe|define)(?: what)? [a-z0-9+#./ -]{1,40}(?: is)?[.?]?\s*$",
    r"\bhow does [a-z0-9+#./ -]{1,30} work in practice\b",
    r"\bwhat do you (?:know|understand) (?:about|by)\b",
)
_BROAD_RE = [re.compile(p, re.I) for p in _BROAD_PATTERNS]
_STOP = {"and", "the", "vs", "with", "for", "of", "in", "a", "an"}


def is_too_broad(text: str, skill: str = "", subtopic: str = "") -> bool:
    """True for a textbook-overview question that does not reach a specific concept inside the skill.

    `subtopic` is the sub-topic the AI says it chose. It only counts when it is narrower than the skill itself and
    the question actually mentions it."""
    t = str(text or "").strip()
    if not t:
        return True
    norm_t = _norm(t)
    norm_skill = _norm(skill)
    norm_sub = _norm(subtopic)
    if norm_sub and norm_sub != norm_skill:
        words = [w for w in norm_sub.split() if len(w) > 1 and w not in _STOP and w not in norm_skill.split()]
        if words and sum(1 for w in words if w in norm_t) >= max(1, (len(words) + 1) // 2):
            return any(rx.search(t) for rx in _BROAD_RE[:3])
    if any(rx.search(t) for rx in _BROAD_RE):
        return True
    if norm_skill:
        # Only the skill name wrapped in a generic frame ("Tell me about Python.").
        rest = norm_t.replace(norm_skill, " ").split()
        if len(rest) <= 4:
            return True
    return False


def similar_to_any(text: str, previous: Iterable[str], threshold: float = 0.6) -> bool:
    """Word-overlap check for a question already asked in an earlier interview (exact or lightly reworded)."""
    a = {w for w in _norm(text).split() if len(w) > 2}
    if not a:
        return False
    for p in previous:
        b = {w for w in _norm(p).split() if len(w) > 2}
        if b and len(a & b) / len(a | b) >= threshold:
            return True
    return False
