"""Assessment API router (delegating to app.assessment.service)."""

from __future__ import annotations

from fastapi import APIRouter, Request
from fastapi.responses import Response

from app.assessment.service import handle as handle_assessment
from app.routes._common import ApiJsonRoute, AuthEmail, api_json
from app.server import runtime

router = APIRouter(route_class=ApiJsonRoute)


async def _forward_assessment(request: Request, email: str) -> Response:
    content_type = (request.headers.get("content-type") or "").lower()
    body = {}
    if request.method != "GET" and "application/json" in content_type:
        body = await runtime.read_json_body(request)
    status, payload = await handle_assessment(
        request.method.upper(),
        request.url.path,
        email,
        body,
        dict(request.query_params),
    )
    return api_json(status, payload)


async def assessment_root(request: Request, email: str = AuthEmail) -> Response:
    return await _forward_assessment(request, email)


async def assessment_subpath(request: Request, rest: str, email: str = AuthEmail) -> Response:
    del rest
    return await _forward_assessment(request, email)


for _method in ("GET", "POST", "PUT", "PATCH", "DELETE"):
    router.add_api_route(
        "/assessments",
        assessment_root,
        methods=[_method],
        operation_id=f"assessment_root_{_method.lower()}",
    )
    router.add_api_route(
        "/assessments/{rest:path}",
        assessment_subpath,
        methods=[_method],
        operation_id=f"assessment_subpath_{_method.lower()}",
    )
