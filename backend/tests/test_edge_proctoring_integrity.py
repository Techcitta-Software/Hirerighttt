"""Comprehensive edge-case tests for Proctoring, Camera Gaze & Integrity."""

from __future__ import annotations

import copy

from app.proctoring.strip_proctoring import strip_interview_result_for_candidate
from app.services.proctoring.review_events import merge_review_events
from app.services.proctoring.score_penalty import (
    FACE_DEVIATION_SCORE_PENALTY,
    MAX_PROCTOR_SCORE_PENALTY,
    PENALTY_MIN_DURATION_SEC,
    apply_face_deviation_penalty_to_result,
    count_face_proctor_deviations,
)


def _log(event_id: str, event_type: str, duration_sec: float | None = 5.0, **extra) -> dict:
    base = {
        "id": event_id,
        "eventType": event_type,
        "startOffsetSec": 10.0,
        "timestamp": "2026-12-16T09:00:00Z",
        "formattedTime": "0:10",
        "message": f"{event_type} event",
    }
    if duration_sec is not None:
        base["durationSec"] = duration_sec
    base.update(extra)
    return base


def _base_result(overall: int = 70) -> dict:
    return {
        "overall": overall,
        "interviewScore": overall,
        "compositeScore": overall,
        "improvements": ["Provide more concrete metrics."],
        "categories": [
            {"id": "tech", "label": "Technical Depth", "caption": "Core", "score": overall},
            {"id": "comm", "label": "Communication", "caption": "Clarity", "score": overall},
            {"id": "prob", "label": "Problem Solving", "caption": "Logic", "score": overall},
            {"id": "fit", "label": "Role Fit", "caption": "Alignment", "score": overall},
        ],
        "scorecard": {
            "overallInterviewScore": overall,
            "sessionStats": {"overallInterviewScore": overall},
            "bandInterpretation": f"Candidate scored {overall}/100 overall.",
            "coachNotes": f"Strong attempt at {overall}/100.",
            "radarAxes": [{"label": "Overall", "val": overall}],
        },
    }


# ---------------------------------------------------------------------------
# 1. Short side-gaze (< 3.0s) vs sustained side-gaze (>= 3.0s)
# ---------------------------------------------------------------------------


def test_short_side_gaze_below_threshold_deducts_zero_marks():
    assert PENALTY_MIN_DURATION_SEC == 3.0
    assert FACE_DEVIATION_SCORE_PENALTY == 5

    # flaggedSections: LOOKING_SIDE and SIDE_GAZE_LOOKING_AWAY below 3.0s
    integrity_sections = {
        "flaggedSections": [
            {"type": "LOOKING_SIDE", "durationSec": 0.0},
            {"type": "LOOKING_SIDE", "durationSec": 2.99},
            {"type": "SIDE_GAZE_LOOKING_AWAY", "startSec": 10.0, "endSec": 12.9},
        ]
    }
    assert count_face_proctor_deviations(integrity_sections) == 0

    # logs: SIDE_GAZE_LOOKING_AWAY below 3.0s
    integrity_logs = {
        "logs": [
            _log("g1", "SIDE_GAZE_LOOKING_AWAY", duration_sec=1.5),
            _log("g2", "SIDE_GAZE_LOOKING_AWAY", duration_sec=2.99),
        ]
    }
    assert count_face_proctor_deviations(integrity_logs) == 0

    # Applying 0 deviations leaves result completely untouched
    result = _base_result(70)
    out = apply_face_deviation_penalty_to_result(result, 0)
    assert out["overall"] == 70
    assert out["interviewScore"] == 70
    assert out["compositeScore"] == 70
    assert "proctorDeviationCount" not in out
    assert "proctorScorePenalty" not in out
    assert "scoreBeforeProctorPenalty" not in out
    assert len(out["improvements"]) == 1


def test_sustained_side_gaze_at_or_above_threshold_deducts_five_per_deviation():
    # Exact boundary 3.0s and > 3.0s, plus startSec/endSec derived duration >= 3.0s
    integrity = {
        "flaggedSections": [
            {"type": "LOOKING_SIDE", "durationSec": 3.0},
            {"type": "SIDE_GAZE_LOOKING_AWAY", "durationSec": 4.5},
            {"type": "LOOKING_SIDE", "startSec": 20.0, "endSec": 23.0},
            {"type": "LOOKING_SIDE", "durationSec": 2.5},  # ignored
        ]
    }
    deviations = count_face_proctor_deviations(integrity)
    assert deviations == 3

    out = apply_face_deviation_penalty_to_result(_base_result(70), deviations)
    assert out["proctorDeviationCount"] == 3
    assert out["proctorScorePenalty"] == 15
    assert out["scoreBeforeProctorPenalty"] == 70
    assert out["overall"] == 55
    assert out["interviewScore"] == 55
    assert out["compositeScore"] == 55
    assert out["scorecard"]["overallInterviewScore"] == 55
    assert out["scorecard"]["sessionStats"]["overallInterviewScore"] == 55
    assert "55/100" in out["scorecard"]["bandInterpretation"]
    assert "55/100" in out["scorecard"]["coachNotes"]
    assert out["scorecard"]["radarAxes"][0]["val"] == 55


def test_sustained_side_gaze_in_logs_and_missing_duration_fallback():
    integrity = {
        "logs": [
            _log("g1", "SIDE_GAZE_LOOKING_AWAY", duration_sec=3.0),
            _log("g2", "SIDE_GAZE_LOOKING_AWAY", duration_sec=2.99),
            _log("g3", "SIDE_GAZE_LOOKING_AWAY", duration_sec=None),  # no duration -> treated as sustained
        ]
    }
    assert count_face_proctor_deviations(integrity) == 2


# ---------------------------------------------------------------------------
# 2. Penalty cap at -20 marks (MAX_PROCTOR_SCORE_PENALTY)
# ---------------------------------------------------------------------------


def test_multiple_deviations_cap_at_minus_twenty_never_below_fifty_from_seventy():
    assert MAX_PROCTOR_SCORE_PENALTY == 20

    # 4 deviations = exact cap (20)
    out_4 = apply_face_deviation_penalty_to_result(_base_result(70), 4)
    assert out_4["proctorScorePenalty"] == 20
    assert out_4["overall"] == 50

    # 5, 10, 25 deviations all cap at -20, never turning 70 into < 50
    for count in (5, 10, 25):
        out = apply_face_deviation_penalty_to_result(_base_result(70), count)
        assert out["proctorDeviationCount"] == count
        assert out["proctorScorePenalty"] == 20
        assert out["scoreBeforeProctorPenalty"] == 70
        assert out["overall"] == 50
        assert out["interviewScore"] == 50
        assert out["compositeScore"] == 50
        assert out["scorecard"]["overallInterviewScore"] == 50
        assert out["scorecard"]["sessionStats"]["overallInterviewScore"] == 50
        assert "50/100" in out["scorecard"]["bandInterpretation"]
        assert "50/100" in out["scorecard"]["coachNotes"]


def test_penalty_never_drops_score_below_zero():
    out = apply_face_deviation_penalty_to_result(_base_result(12), 10)
    assert out["proctorScorePenalty"] == 20
    assert out["scoreBeforeProctorPenalty"] == 12
    assert out["overall"] == 0
    assert out["interviewScore"] == 0
    assert out["compositeScore"] == 0
    assert out["scorecard"]["overallInterviewScore"] == 0


# ---------------------------------------------------------------------------
# 3. MULTI_FACE / MULTIPLE_FACES_DETECTED counts regardless of duration
# ---------------------------------------------------------------------------


def test_multi_face_counts_regardless_of_short_duration():
    # flaggedSections with MULTI_FACE and MULTIPLE_FACES_DETECTED < 3.0s (even 0.0s / 0.1s)
    sections_integrity = {
        "flaggedSections": [
            {"type": "MULTI_FACE", "durationSec": 0.0},
            {"type": "MULTI_FACE", "durationSec": 0.25},
            {"type": "MULTIPLE_FACES_DETECTED", "durationSec": 1.5},
            {"type": "LOOKING_SIDE", "durationSec": 2.5},  # short side-gaze ignored
        ]
    }
    assert count_face_proctor_deviations(sections_integrity) == 3

    # logs with MULTIPLE_FACES_DETECTED < 3.0s
    logs_integrity = {
        "logs": [
            _log("m1", "MULTIPLE_FACES_DETECTED", duration_sec=0.1),
            _log("m2", "MULTIPLE_FACES_DETECTED", duration_sec=2.9),
            _log("s1", "SIDE_GAZE_LOOKING_AWAY", duration_sec=2.9),  # short side-gaze ignored
        ]
    }
    assert count_face_proctor_deviations(logs_integrity) == 2


# ---------------------------------------------------------------------------
# 4. UNABLE_TO_ASSESS is excluded from penalties
# ---------------------------------------------------------------------------


def test_unable_to_assess_is_accepted_on_timeline_but_excluded_from_penalties():
    # Accepted by merge_review_events
    merged = merge_review_events([], [_log("u1", "UNABLE_TO_ASSESS", duration_sec=45.0)])
    assert len(merged) == 1
    assert merged[0]["eventType"] == "UNABLE_TO_ASSESS"

    # Excluded from penalty counting in both flaggedSections and logs
    assert count_face_proctor_deviations(
        {
            "flaggedSections": [
                {"type": "UNABLE_TO_ASSESS", "durationSec": 60.0},
            ]
        }
    ) == 0
    assert count_face_proctor_deviations(
        {
            "logs": [
                _log("u1", "UNABLE_TO_ASSESS", duration_sec=60.0),
                _log("b1", "EXCESSIVE_MOVEMENT", duration_sec=30.0),
                _log("b2", "PHONE_DETECTED", duration_sec=15.0),
            ]
        }
    ) == 0

    # Mixed with a real deviation: only the real deviation counts
    assert count_face_proctor_deviations(
        {
            "logs": [
                _log("u1", "UNABLE_TO_ASSESS", duration_sec=60.0),
                _log("g1", "SIDE_GAZE_LOOKING_AWAY", duration_sec=4.0),
            ]
        }
    ) == 1


# ---------------------------------------------------------------------------
# 5. cameraOffByChoice=True excludes NO_FACE / NO_FACE_SEEN, keeps MULTI_FACE
# ---------------------------------------------------------------------------


def test_camera_off_by_choice_excludes_no_face_while_counting_multi_face():
    sections = [
        {"type": "NO_FACE", "durationSec": 120.0},
        {"type": "NO_FACE_SEEN", "durationSec": 45.0},
        {"type": "MULTI_FACE", "durationSec": 0.5},
        {"type": "MULTIPLE_FACES_DETECTED", "durationSec": 1.0},
    ]
    # Without cameraOffByChoice: all 4 count
    assert count_face_proctor_deviations({"flaggedSections": sections, "cameraOffByChoice": False}) == 4
    # With cameraOffByChoice=True: NO_FACE & NO_FACE_SEEN excluded, both multi-face entries count
    assert count_face_proctor_deviations({"flaggedSections": sections, "cameraOffByChoice": True}) == 2

    # Logs path with cameraOffByChoice=True
    logs = [
        _log("n1", "NO_FACE_SEEN", duration_sec=30.0),
        _log("m1", "MULTIPLE_FACES_DETECTED", duration_sec=0.4),
    ]
    assert count_face_proctor_deviations({"logs": logs, "cameraOffByChoice": True}) == 1
    assert count_face_proctor_deviations({"logs": logs, "cameraOffByChoice": False}) == 2

    # Only NO_FACE_SEEN + summary counts fallback must still return 0 when cameraOffByChoice=True
    only_no_face = {
        "flaggedSections": [{"type": "NO_FACE", "durationSec": 10.0}],
        "logs": [_log("n1", "NO_FACE_SEEN", duration_sec=10.0)],
        "cameraOffByChoice": True,
    }
    assert count_face_proctor_deviations(only_no_face, {"counts": {"total": 7}}) == 0


def test_camera_off_by_choice_still_counts_sustained_side_gaze():
    integrity = {
        "cameraOffByChoice": True,
        "flaggedSections": [
            {"type": "NO_FACE", "durationSec": 50.0},
            {"type": "LOOKING_SIDE", "durationSec": 4.0},
        ],
    }
    assert count_face_proctor_deviations(integrity) == 1


# ---------------------------------------------------------------------------
# 6. strip_interview_result_for_candidate
# ---------------------------------------------------------------------------


def test_strip_interview_result_for_candidate_removes_proctoring_and_preserves_ended_early_and_banned():
    raw = {
        "overall": 60,
        "proctorDeviationCount": 4,
        "proctorScorePenalty": 20,
        "scoreBeforeProctorPenalty": 80,
        "improvements": [
            "Explain time complexity.",
            "Stay centered on camera during the interview. 4 camera proctoring deviation(s) (−20 points on overall score).",
            "CAMERA PROCTORING note in uppercase.",
        ],
        "categories": [
            {"id": "tech", "label": "Technical Depth", "caption": "Core", "score": 60},
            {"id": "comm", "label": "Communication", "caption": "Clarity", "score": 60},
            {"id": "prob", "label": "Problem Solving", "caption": "Logic", "score": 60},
            {"id": "fit", "label": "Role Fit", "caption": "Alignment", "score": 60},
        ],
        "integrity": {
            "endedEarly": True,
            "banned": True,
            "cameraOffByChoice": False,
            "proctoring": {"counts": {"total": 4}},
            "flaggedSections": [{"type": "LOOKING_SIDE", "durationSec": 5.0}],
            "logs": [_log("g1", "SIDE_GAZE_LOOKING_AWAY", duration_sec=5.0)],
            "faceViolations": 4,
            "sideLookWarnings": 3,
            "tooFarWarnings": 1,
            "multiplePeopleIncidents": 1,
            "multiplePeopleSeconds": 2.5,
            "maxFacesSeen": 2,
            "singlePersonOk": False,
        },
    }
    snapshot = copy.deepcopy(raw)
    stripped = strip_interview_result_for_candidate(raw)

    # Does not mutate original input
    assert raw == snapshot

    # Top-level proctor penalty fields stripped
    assert "proctorDeviationCount" not in stripped
    assert "proctorScorePenalty" not in stripped
    assert "scoreBeforeProctorPenalty" not in stripped

    # Proctoring bullets in improvements stripped (case-insensitive)
    assert stripped["improvements"] == ["Explain time complexity."]

    # Raw counters & logs stripped from integrity, while endedEarly & banned preserved
    assert stripped["integrity"] == {
        "endedEarly": True,
        "banned": True,
        "cameraOffByChoice": False,
    }


def test_strip_interview_result_removes_empty_integrity_and_handles_none():
    assert strip_interview_result_for_candidate(None) is None
    assert strip_interview_result_for_candidate({}) == {}

    only_raw_counters = {
        "overall": 75,
        "categories": [
            {"id": "tech", "label": "Technical Depth", "caption": "Core", "score": 75},
            {"id": "comm", "label": "Communication", "caption": "Clarity", "score": 75},
            {"id": "prob", "label": "Problem Solving", "caption": "Logic", "score": 75},
            {"id": "fit", "label": "Role Fit", "caption": "Alignment", "score": 75},
        ],
        "integrity": {
            "faceViolations": 2,
            "sideLookWarnings": 1,
            "tooFarWarnings": 0,
            "logs": [],
        },
    }
    stripped = strip_interview_result_for_candidate(only_raw_counters)
    assert "integrity" not in stripped
