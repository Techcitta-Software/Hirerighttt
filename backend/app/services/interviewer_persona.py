"""The AI interviewer's persona: Ava, using the warm Erinome voice for every session.

Name and voice always match for the whole session (reloads and resumes included): the persona id is stored on
the session, every interviewer line the server writes uses "Ava", and /api/interview/tts speaks with "Erinome"
(derived on the server from the session, so a client cannot pick an arbitrary voice).
"""

from __future__ import annotations

import os
from collections import OrderedDict
from contextlib import contextmanager
from contextvars import ContextVar
import threading
from typing import Any, Callable, Iterator

PERSONAS: dict[str, dict[str, str]] = {
    "female": {"id": "female", "name": "Ava", "gender": "female", "voice": "Erinome"},
}
DEFAULT_PERSONA_ID = "female"

_ENV = "INTERVIEWER_PERSONA"


def persona_mode(env: dict[str, str] | None = None) -> str:
    raw = str((env if env is not None else os.environ).get(_ENV) or "").strip().lower()
    return "female" if raw in ("", "female", "ava", "random", "male") else "female"


def choose_persona_id(
    *,
    env: dict[str, str] | None = None,
    rand: Callable[[], float] | None = None,
    avoid_name: str | None = None,
) -> str:
    """Always returns the single Ava ('female') persona."""
    _ = env, rand, avoid_name
    return DEFAULT_PERSONA_ID


def get_persona(persona_id: Any) -> dict[str, str]:
    _ = persona_id
    return dict(PERSONAS[DEFAULT_PERSONA_ID])


def session_persona(session: dict | None) -> dict[str, str]:
    return get_persona((session or {}).get("interviewerPersona"))


def ensure_session_persona(session: dict) -> dict[str, str]:
    """Always normalize legacy or active session personas to Ava ('female')."""
    session["interviewerPersona"] = DEFAULT_PERSONA_ID
    return get_persona(DEFAULT_PERSONA_ID)


def public_persona(persona: dict[str, str]) -> dict[str, str]:
    """What the browser gets: {id, name, gender, voice}."""
    return {k: persona[k] for k in ("id", "name", "gender", "voice")}


# --- The name used in prompts / lines written while handling one request --------------------------------------

_current_name: ContextVar[str | None] = ContextVar("interviewer_name", default=None)


def interviewer_name() -> str:
    return _current_name.get() or PERSONAS[DEFAULT_PERSONA_ID]["name"]


@contextmanager
def use_interviewer_name(name: Any) -> Iterator[str]:
    """Everything generated inside (LLM prompts, greetings) speaks as `name`."""
    value = str(name or "").strip() or None
    token = _current_name.set(value)
    try:
        yield interviewer_name()
    finally:
        _current_name.reset(token)


# --- Session -> persona, remembered for /api/interview/tts (one lookup per session, not per sentence) ----------

_SESSION_CACHE_MAX = 4096
_session_cache: OrderedDict[str, tuple[str, str]] = OrderedDict()
_session_lock = threading.Lock()


def remember_session_persona(session_id: str, email: str, persona_id: str) -> None:
    if not session_id:
        return
    normalized_id = persona_id if persona_id in PERSONAS else DEFAULT_PERSONA_ID
    with _session_lock:
        _session_cache[session_id] = (str(email or ""), normalized_id)
        _session_cache.move_to_end(session_id)
        while len(_session_cache) > _SESSION_CACHE_MAX:
            _session_cache.popitem(last=False)


def cached_session_persona(session_id: str, email: str) -> str | None:
    with _session_lock:
        hit = _session_cache.get(session_id)
    if not hit or hit[0] != str(email or ""):
        return None
    return hit[1]


def clear_session_cache() -> None:
    with _session_lock:
        _session_cache.clear()
