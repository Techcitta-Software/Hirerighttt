"""Feature flags for the `hr` migration (design §4.1). Every flag defaults OFF: legacy `public.*` stays the only source.

- HR_DUAL_WRITE=1           P3: the unit of work writes legacy AND hr in the same transaction.
- HR_READ_<AGGREGATE>=1     P4: that aggregate reads from hr (switch in the order of AGGREGATES).

Flags are read from the environment on every call (cheap), so tests can flip them with monkeypatch.setenv and an
operator can roll back by changing the env var and restarting. Nothing in the app consults these flags yet (P3/P4).
"""

from __future__ import annotations

import os

# P4 switch order (design §4.1). The names are the suffixes of the HR_READ_* variables.
AGGREGATES: tuple[str, ...] = (
    "IDENTITY",  # users, auth sessions, reset/verification tokens, login failures
    "ORGANIZATIONS",  # organizations, members, invitations, plans, subscriptions
    "JOBS",
    "CANDIDATES",  # candidate profiles, resumes, files, talent search / pool
    "APPLICATIONS",
    "INVITATIONS",  # interview invitations + reminders
    "INTERVIEWS",  # interviews, reports, proctoring, recordings
    "PAYMENTS",  # payments + interview credits
    "NOTIFICATIONS",  # notifications + audit
)

_TRUE = {"1", "true", "yes", "on"}


def _enabled(name: str) -> bool:
    return (os.environ.get(name) or "").strip().lower() in _TRUE


def dual_write_enabled() -> bool:
    return _enabled("HR_DUAL_WRITE")


def read_from_hr(aggregate: str) -> bool:
    """True when HR_READ_<AGGREGATE> is on. Unknown aggregate names are a programming error."""
    key = str(aggregate or "").strip().upper()
    if key not in AGGREGATES:
        raise ValueError(f"Unknown hr aggregate {aggregate!r}; expected one of {', '.join(AGGREGATES)}")
    return _enabled(f"HR_READ_{key}")


def snapshot() -> dict[str, bool]:
    """All flags (for /api/health-style diagnostics and logs). No secrets."""
    out = {"HR_DUAL_WRITE": dual_write_enabled()}
    out.update({f"HR_READ_{a}": _enabled(f"HR_READ_{a}") for a in AGGREGATES})
    return out
