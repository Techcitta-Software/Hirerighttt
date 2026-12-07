"""The AI interviewer's persona: one of two Indian interviewers, chosen once per interview session.

Face, name and voice always match for the whole session (reloads and resumes included): the persona id is stored on
the session, every interviewer line the server writes uses its name, and /api/interview/tts speaks with its voice
(derived on the server from the session, so a client cannot pick an arbitrary voice).

Change names / voices here; the browser has the same table in frontend/src/lib/interviewerPersona.ts (photos too).

    INTERVIEWER_PERSONA=random|male|female   (default random)
"""

from __future__ import annotations

import os
import random
import threading
from collections import OrderedDict
from contextlib import contextmanager
from contextvars import ContextVar
from typing import Any, Callable, Iterator

PERSONAS: dict[str, dict[str, str]] = {
    "male": {"id": "male", "name": "Arjun", "gender": "male", "voice": "Charon"},
    "female": {"id": "female", "name": "Ananya", "gender": "female", "voice": "Erinome"},
}
# Sessions created before personas existed (and offline / unknown sessions) keep the voice they always had.
DEFAULT_PERSONA_ID = "female"

_ENV = "INTERVIEWER_PERSONA"


def persona_mode(env: dict[str, str] | None = None) -> str:
    raw = str((env if env is not None else os.environ).get(_ENV) or "").strip().lower()
    return raw if raw in ("random", "male", "female") else "random"


def choose_persona_id(
    *,
    env: dict[str, str] | None = None,
    rand: Callable[[], float] | None = None,
    avoid_name: str | None = None,
) -> str:
    """A new session's persona: the env override when set, otherwise 50/50. Never the candidate's own first name
    ("Hi Arjun, meet your interviewer Arjun"): then the other persona is used, whatever the override says."""
    mode = persona_mode(env)
    if mode in PERSONAS:
        chosen = mode
    else:
        roll = (rand or random.random)()
        chosen = "male" if roll < 0.5 else "female"
    first = str(avoid_name or "").strip().split(" ")[0].lower()
    if first and PERSONAS[chosen]["name"].lower() == first:
        chosen = next(pid for pid in PERSONAS if pid != chosen)
    return chosen


def get_persona(persona_id: Any) -> dict[str, str]:
    return dict(PERSONAS.get(str(persona_id or ""), PERSONAS[DEFAULT_PERSONA_ID]))


def session_persona(session: dict | None) -> dict[str, str]:
    return get_persona((session or {}).get("interviewerPersona"))


def ensure_session_persona(session: dict) -> dict[str, str]:
    """The session's persona, stored on it. An older session without one keeps the default (its voice never changes)."""
    pid = session.get("interviewerPersona")
    if pid not in PERSONAS:
        pid = DEFAULT_PERSONA_ID
        session["interviewerPersona"] = pid
    return get_persona(pid)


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
    if not session_id or persona_id not in PERSONAS:
        return
    with _session_lock:
        _session_cache[session_id] = (str(email or ""), persona_id)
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
