"""GET /api/interview/artifacts/{id}/report/download?format=json returns the scored report."""

from __future__ import annotations

from fastapi.testclient import TestClient

from app.main import app
from app.server import runtime
from app.services.report_dimensions import REPORT_PILLARS


def test_report_download_format_json_returns_the_report_payload(monkeypatch):
    report = {
        "overall": 81,
        "role": "Backend Developer",
        "categories": [{"label": "Communication", "score": 70}],
    }
    db = {
        "interviewSessions": {"sess-9": {"email": "ada@example.com", "result": report}},
    }

    async def email(_request):
        return "ada@example.com"

    monkeypatch.setattr(runtime, "require_auth_email", email)
    monkeypatch.setattr(runtime, "load_db", lambda: db)

    with TestClient(app) as client:
        res = client.get(
            "/api/interview/artifacts/sess-9/report/download?format=json",
            headers={"authorization": "Bearer t"},
        )
    assert res.status_code == 200
    payload = res.json()
    assert payload["overall"] == report["overall"]
    assert payload["role"] == report["role"]
    assert [category["label"] for category in payload["categories"]] == [
        pillar["label"] for pillar in REPORT_PILLARS
    ]
    assert all(category["score"] == report["overall"] for category in payload["categories"])
    assert all(category["label"] != "Communication" for category in payload["categories"])
