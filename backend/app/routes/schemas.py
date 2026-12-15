"""Pydantic request models for native FastAPI endpoints.

Models use ``extra='allow'`` where clients may supply auxiliary metadata while validating
field types cleanly and publishing typed request schemas in OpenAPI.
"""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel, ConfigDict


class FlexibleBody(BaseModel):
    model_config = ConfigDict(extra="allow")


class ContactRequestBody(FlexibleBody):
    name: str | None = None
    email: str | None = None
    message: str | None = None
    type: str | None = None


class OrganizationRequestBody(FlexibleBody):
    name: str | None = None
    companyName: str | None = None
    email: str | None = None
    phone: str | None = None
    teamSize: str | None = None
    notes: str | None = None


class OrgProvisionBody(FlexibleBody):
    requestId: str | None = None
    email: str | None = None
    name: str | None = None
    companyName: str | None = None
    phone: str | None = None
    tempPassword: str | None = None
    permissions: dict[str, Any] | None = None


class OrgPermissionsBody(FlexibleBody):
    organizationId: str | None = None
    status: str | None = None
    permissions: dict[str, Any] | None = None


class OrgIdBody(FlexibleBody):
    organizationId: str | None = None


class RequestIdBody(FlexibleBody):
    requestId: str | None = None


class ContactStatusBody(FlexibleBody):
    id: str | None = None
    status: str | None = None
    adminRead: bool | None = None


class ContactDeleteBody(FlexibleBody):
    id: str | None = None


class AdminNotificationsReadBody(FlexibleBody):
    all: bool = False
    ids: list[str] | None = None


class PublicJobApplyBody(FlexibleBody):
    candidateEmail: str | None = None
    candidateName: str | None = None
    candidatePhone: str | None = None
    candidateRole: str | None = None
    experienceYears: str | None = None
    resumeName: str | None = None
    resumeText: str | None = None
    attachInterviewReport: bool | None = None
    source: str | None = None
    match: Any = None


class VendorJobBody(FlexibleBody):
    title: str | None = None
    company: str | None = None
    location: str | None = None
    roleTrack: str | None = None
    experienceLevel: str | None = None
    jobDescription: str | None = None
    requiredSkills: list[str] | None = None
    status: str | None = None


class ApplicationAlertsReadBody(FlexibleBody):
    ids: list[str] | None = None


class ApplicantPatchBody(FlexibleBody):
    status: str | None = None


class ApplicantInviteBody(FlexibleBody):
    scheduledStart: str | None = None
    scheduledAt: str | None = None
    durationMinutes: float | int | None = None


class OpenInviteSendBody(FlexibleBody):
    candidates: list[dict[str, Any]] | None = None
    email: str | None = None
    name: str | None = None
    jobId: str | None = None
    jobTitle: str | None = None
    jobDescription: str | None = None
    roleTrack: str | None = None
    experienceLevel: str | None = None
    primarySkills: list[str] | None = None
    expiresInDays: int | None = None


class ApplicationCreateBody(FlexibleBody):
    id: Any = None
    appliedAt: str | None = None


class ResumeUploadBody(FlexibleBody):
    filename: str | None = None
    file_base64: str | None = None
    fileBase64: str | None = None
    contentType: str | None = None


class ConfidentialCandidateBody(FlexibleBody):
    name: str | None = None
    email: str | None = None
    phone: str | None = None
    currentRole: str | None = None
    experienceYears: str | None = None
    location: str | None = None
    skills: list[str] | None = None
    resumeName: str | None = None
    resumeText: str | None = None
    summary: str | None = None
    interviewScore: float | int | None = None
    interviewResult: Any = None
    status: str | None = None
    source: str | None = None


class ConfidentialStatusBody(FlexibleBody):
    status: str | None = None


class InterviewStartBody(FlexibleBody):
    sessionId: str | None = None
    inviteToken: str | None = None
    applicationId: str | None = None
    jobId: str | None = None
    role: str | None = None
    level: str | None = None
    jobDescription: str | None = None
    explicitRoleTrack: bool | None = None
    questionMode: str | None = None
    primarySkills: list[str] | None = None
    profile: dict[str, Any] | None = None
    consent: Any = None


class InterviewSessionIdBody(FlexibleBody):
    sessionId: str | None = None


class InterviewAnswerBody(FlexibleBody):
    sessionId: str | None = None
    questionIndex: Any = None
    question: Any = None
    answer: str | None = None
    advanceReason: str | None = None


class InterviewNextBody(FlexibleBody):
    sessionId: str | None = None
    questionIndex: Any = None
    lastQuestion: Any = None
    lastAnswer: str | None = None
    advanceReason: str | None = None
    history: list[Any] | None = None
    profile: dict[str, Any] | None = None
    role: str | None = None
    level: str | None = None
    jobDescription: str | None = None
    varietySeed: str | None = None


class InterviewScoreBody(FlexibleBody):
    sessionId: str | None = None
    questions: list[Any] | None = None
    answers: list[Any] | None = None
    integrity: dict[str, Any] | None = None


class InterviewIntegrityBody(FlexibleBody):
    sessionId: str | None = None
    faceCount: Any = None


class InterviewReviewEventPatchBody(FlexibleBody):
    sessionId: str | None = None
    eventId: str | None = None
    explanation: str | None = None


class InterviewConfirmationBody(FlexibleBody):
    scheduledStart: str | None = None
    scheduledAt: str | None = None
    durationMinutes: float | int | None = None
    jobId: str | None = None
    jobTitle: str | None = None


class RecordingUploadUrlBody(FlexibleBody):
    sessionId: str | None = None
    filename: str | None = None
    contentType: str | None = None
    fileSize: Any = None


class RecordingCompleteBody(FlexibleBody):
    recordingId: str | None = None
    sessionId: str | None = None
    durationSeconds: Any = None


class ArtifactReportBody(FlexibleBody):
    sessionId: str | None = None
    file_base64: str | None = None


class RetakeVerifyBody(FlexibleBody):
    razorpay_order_id: str | None = None
    razorpay_payment_id: str | None = None
    razorpay_signature: str | None = None


class RescheduleBody(FlexibleBody):
    scheduledStart: str | None = None
