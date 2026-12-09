import type { NavigateFunction } from 'react-router-dom'
import { initialFormData, type ProfileFormData } from '../data/wizard'
import { apiHealth, apiSaveProfile } from './api'
import {
  clearImmediateInterviewFlag,
  isImmediateInterviewAllowed,
} from './interviewInviteGate'
import {
  hasInterviewStartedOrBooked,
  INTERVIEW_STARTED_KEY,
  isOnboardingComplete,
  onboardingResumeStep,
  ONBOARDING_STEP_COUNT,
} from './onboardingProgress'
import { getProfile, getUser, saveProfile, type SavedProfile } from './store'

const RETURN_TO_WIZARD_KEY = 'hireright.returnToWizard'

export function markInterviewStartedFlag(): void {
  try {
    if (typeof sessionStorage === 'undefined') return
    sessionStorage.setItem(INTERVIEW_STARTED_KEY, '1')
    sessionStorage.removeItem(RETURN_TO_WIZARD_KEY)
    sessionStorage.removeItem('hireright.wizardStep')
  } catch {
    // ignore storage errors
  }
}

/**
 * Where to send a candidate who exits the interview room:
 * Once they started an interview or booked a slot, never send them back to onboarding — go directly to /dashboard.
 */
export function getCandidateInterviewExitPath(): string {
  const profile = getProfile()
  const email = getUser()?.email
  if (hasInterviewStartedOrBooked(profile, email)) {
    return '/dashboard'
  }
  if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem(RETURN_TO_WIZARD_KEY) === '1') {
    return `/onboarding?step=${onboardingResumeStep(profile)}`
  }
  if (!isOnboardingComplete(profile)) {
    return `/onboarding?step=${onboardingResumeStep(profile)}`
  }
  return '/dashboard'
}

export function leaveInterviewRoom(navigate: NavigateFunction): void {
  const profile = getProfile()
  const email = getUser()?.email
  if (hasInterviewStartedOrBooked(profile, email) && !isOnboardingComplete(profile)) {
    void markCandidateOnboardingCompleteAfterInterview()
  }
  navigate(getCandidateInterviewExitPath(), { replace: true })
}

export type PostInterviewReportState = {
  fromInterview?: boolean
  /** “Interview immediately” flow — auto-continue to workspace after the report. */
  autoContinueDashboard?: boolean
}

export const PENDING_REPORT_UPLOAD_KEY = 'hireright.pendingReportUpload'

/** Right after scoring — show the interview-complete page (details + Dashboard button). */
export function goToInterviewReportAfterCompletion(
  navigate: NavigateFunction,
  options?: { uploadReport?: boolean },
): void {
  markInterviewStartedFlag()
  if (options?.uploadReport) {
    sessionStorage.setItem(PENDING_REPORT_UPLOAD_KEY, '1')
  }
  const immediateFlow = isImmediateInterviewAllowed()
  clearImmediateInterviewFlag()
  const state: PostInterviewReportState = {
    fromInterview: true,
    autoContinueDashboard: immediateFlow,
  }
  navigate('/interview/complete', { replace: true, state })
}

/** From the report — continue to the candidate workspace (SaaS home). */
export function goToCandidateDashboardAfterInterview(navigate: NavigateFunction): void {
  markInterviewStartedFlag()
  navigate('/dashboard', { replace: true })
}

/** Step 5 (interview started/booked/completed) — unlocks /dashboard directly without returning to onboarding. */
export async function markCandidateOnboardingCompleteAfterInterview(
  profileOverride?: ProfileFormData | null,
): Promise<SavedProfile | null> {
  markInterviewStartedFlag()
  const current = getProfile()
  if ((current?.completedSteps ?? 0) >= ONBOARDING_STEP_COUNT && !profileOverride) {
    return current
  }
  const merged: ProfileFormData = {
    ...initialFormData,
    ...(current || {}),
    ...(profileOverride || {}),
    resumeFile: null,
    resumeName: profileOverride?.resumeName ?? current?.resumeName ?? null,
  }
  const saved = saveProfile(merged, ONBOARDING_STEP_COUNT)
  try {
    // Runs on start/booking/finish: never raise the full-page loading veil.
    if (await apiHealth()) await apiSaveProfile(saved, { background: true })
  } catch {
    // local profile still marks onboarding complete
  }
  return saved
}
