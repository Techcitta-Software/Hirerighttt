"""Row <-> DTO mapping helpers shared by the repositories (design §5.2).

The API and the frontend keep today's camelCase JSON shapes; repositories read typed `hr` rows (snake_case, uuid,
timestamptz) and map them here. Conventions that must match the legacy DTOs byte-for-byte:

- timestamps: `iso()` is identical to app.db.store._iso for datetimes: isoformat() with "+00:00" written as "Z";
  naive datetimes are treated as UTC.
- ids: str(uuid) for new ids; `legacy_id` when the API still expects the old id (D13 window).
- None-valued optional fields are omitted only where the legacy DTO omitted them (mapper-specific).
"""

from __future__ import annotations

import re
import uuid
from collections.abc import Iterable, Mapping
from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Any

__all__ = ["iso", "snake_to_camel", "camel_to_snake", "jsonable", "row_to_dto", "dto_to_row"]

_CAMEL_RE = re.compile(r"(?<!^)(?=[A-Z])")


def iso(value: Any) -> str | None:
    """Same output as app.db.store._iso for datetimes ("...Z" for UTC); dates as YYYY-MM-DD; None stays None."""
    if value is None:
        return None
    if isinstance(value, datetime):
        if value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        return value.isoformat().replace("+00:00", "Z")
    if isinstance(value, date):
        return value.isoformat()
    return str(value)


def snake_to_camel(name: str) -> str:
    head, *rest = name.split("_")
    return head + "".join(part[:1].upper() + part[1:] for part in rest)


def camel_to_snake(name: str) -> str:
    return _CAMEL_RE.sub("_", name).lower()


def jsonable(value: Any) -> Any:
    """Make a DB value JSON-serialisable the way the API returns it (uuid -> str, Decimal -> int/float, dates -> ISO)."""
    if isinstance(value, uuid.UUID):
        return str(value)
    if isinstance(value, (datetime, date)):
        return iso(value)
    if isinstance(value, Decimal):
        return int(value) if value == value.to_integral_value() else float(value)
    if isinstance(value, Mapping):
        return {k: jsonable(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [jsonable(v) for v in value]
    return value


def row_to_dto(row: Mapping[str, Any], fields: Iterable[str] | Mapping[str, str] | None = None) -> dict[str, Any]:
    """snake_case row -> camelCase dict. `fields` limits/renames columns ({column: dtoKey} or an iterable of columns)."""
    if fields is None:
        mapping = {k: snake_to_camel(k) for k in row}
    elif isinstance(fields, Mapping):
        mapping = dict(fields)
    else:
        mapping = {k: snake_to_camel(k) for k in fields}
    return {dto_key: jsonable(row.get(col)) for col, dto_key in mapping.items()}


def dto_to_row(dto: Mapping[str, Any], fields: Iterable[str] | Mapping[str, str] | None = None) -> dict[str, Any]:
    """camelCase dict -> snake_case column dict (only keys present in `dto`). `fields` is {dtoKey: column} or keys."""
    if fields is None:
        mapping = {k: camel_to_snake(k) for k in dto}
    elif isinstance(fields, Mapping):
        mapping = dict(fields)
    else:
        mapping = {k: camel_to_snake(k) for k in fields}
    return {col: dto[key] for key, col in mapping.items() if key in dto}
