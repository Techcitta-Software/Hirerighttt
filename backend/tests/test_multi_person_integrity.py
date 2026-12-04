"""Second-person ("another person on camera") incidents: counts, seconds and max faces reach the stored integrity."""

from __future__ import annotations

import asyncio

from app.services.interview_integrity import MAX_FACES_SEEN, merge_server_integrity
from app.services.proctoring.persist_flags import persist_proctoring_flags


def _flag(start: float, end: float, faces: int = 2) -> dict:
    return {
        "id": f"flag_multi_1_{int(start * 10)}",
        "type": "MULTI_FACE",
        "severity": "high",
        "startSec": start,
        "endSec": end,
        "durationSec": end - start,
        "reason": "Another person in camera frame",
        "peakMetrics": {"faceCount": faces},
    }


def test_client_incidents_are_stored_with_flags_and_timestamps() -> None:
    client = {
        "singlePersonOk": False,
        "maxFacesSeen": 3,
        "multiplePeopleIncidents": 2,
        "multiplePeopleSeconds": 9.5,
        "flaggedSections": [_flag(12.0, 16.5, 3), _flag(40.0, 45.0)],
    }
    merged = merge_server_integrity({}, client)
    assert merged["multiplePeopleIncidents"] == 2
    assert merged["multiplePeopleSeconds"] == 9.5
    assert merged["maxFacesSeen"] == 3
    assert merged["singlePersonOk"] is False
    assert [(f["startSec"], f["endSec"]) for f in merged["flaggedSections"]] == [(12.0, 16.5), (40.0, 45.0)]


def test_counts_derived_from_flags_when_client_omits_them() -> None:
    merged = merge_server_integrity({}, {"singlePersonOk": True, "maxFacesSeen": 1, "flaggedSections": [_flag(5, 8, 2)]})
    assert merged["multiplePeopleIncidents"] == 1
    assert merged["multiplePeopleSeconds"] == 3.0
    assert merged["maxFacesSeen"] == 2
    assert merged["singlePersonOk"] is False


def test_client_cannot_clear_server_recorded_incidents() -> None:
    session = {
        "integrity": {"faceViolations": 1, "singlePersonOk": False, "maxFacesSeen": 2},
        "reviewEvents": [
            {
                "id": "e1",
                "eventType": "MULTIPLE_FACES_DETECTED",
                "startOffsetSec": 30,
                "durationSec": 4,
                "timestamp": "2026-01-01T00:00:00+00:00",
            }
        ],
    }
    merged = merge_server_integrity(
        session, {"singlePersonOk": True, "maxFacesSeen": 1, "multiplePeopleIncidents": 0, "flaggedSections": [], "logs": []}
    )
    assert merged["multiplePeopleIncidents"] == 1
    assert merged["singlePersonOk"] is False
    assert merged["maxFacesSeen"] == 2
    assert merged["flaggedSections"][0]["type"] == "MULTIPLE_FACES_DETECTED"


def test_bad_or_huge_values_are_bounded() -> None:
    merged = merge_server_integrity(
        {},
        {"maxFacesSeen": 99999, "multiplePeopleIncidents": "lots", "multiplePeopleSeconds": float("inf"), "flaggedSections": []},
    )
    assert merged["maxFacesSeen"] == MAX_FACES_SEEN
    assert merged["multiplePeopleIncidents"] == 0
    assert merged["multiplePeopleSeconds"] == 0.0
    clean = merge_server_integrity({}, {"multiplePeopleIncidents": -3, "multiplePeopleSeconds": -1})
    assert clean["multiplePeopleIncidents"] == 0 and clean["multiplePeopleSeconds"] == 0.0
    assert clean["singlePersonOk"] is True and clean["maxFacesSeen"] == 1


def test_proctoring_summary_counts_each_incident_once() -> None:
    summary = asyncio.run(
        persist_proctoring_flags(tenant_id="platform", session_id="s1", flagged_sections=[_flag(1, 3), _flag(10, 14, 3)])
    )
    assert summary["counts"]["multiplePeople"] == 2
