import type { SavedProfile } from './store'
import type { WizardStep } from '../data/wizard'

/** Persisted profile progress still uses legacy 1–5; UI shows 3 steps. */
export const ONBOARDING_STEP_COUNT = 5

export const INTERVIEW_STARTED_KEY = 'hireright.interviewStarted'
export const ONBOARDING_PENDING_KEY = 'hireright.onboardingPendingEmail'
export const EXISTING_LOGIN_KEY = 'hireright.existingLoginEmail'

function normalizeEmail(email?: string | null): string {
  return String(email ?? '').trim().toLowerCase()
}

/**
 * Drops transient per-browser onboarding / interview session state (across sign-out, account switch,
 * or fresh signup) so one account's interview or login state never leaks into another user's flow.
 * Shared job links (`hireright.pendingJob`) and emailed invite return links (`hireright.inviteReturn`) are kept.
 */
export function clearCrossAccountSessionFlags(): void {
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem(INTERVIEW_STARTED_KEY)
      sessionStorage.removeItem('hireright.interviewImmediate')
      sessionStorage.removeItem('hireright.interviewInvite')
      sessionStorage.removeItem('hireright.wizardStep')
      sessionStorage.removeItem('hireright.returnToWizard')
      sessionStorage.removeItem(ONBOARDING_PENDING_KEY)
      sessionStorage.removeItem(EXISTING_LOGIN_KEY)
    }
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem('hireright.interviewInvite.backup')
    }
  } catch {
    // ignore storage errors
  }
}

export function markNewSignupSession(email: string): void {
  clearCrossAccountSessionFlags()
  const norm = normalizeEmail(email)
  if (!norm) return
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(ONBOARDING_PENDING_KEY, norm)
    }
  } catch {
    // ignore storage errors
  }
}

export function isNewSignupOnboardingPending(email?: string | null): boolean {
  const norm = normalizeEmail(email)
  if (!norm) return false
  try {
    if (typeof sessionStorage === 'undefined') return false
    return sessionStorage.getItem(ONBOARDING_PENDING_KEY) === norm
  } catch {
    return false
  }
}

export function markExistingUserLoginSession(email: string): void {
  const norm = normalizeEmail(email)
  try {
    if (typeof sessionStorage === 'undefined') return
    sessionStorage.removeItem(ONBOARDING_PENDING_KEY)
    if (norm) sessionStorage.setItem(EXISTING_LOGIN_KEY, norm)
    else sessionStorage.removeItem(EXISTING_LOGIN_KEY)
  } catch {
    // ignore storage errors
  }
}

export function hasExistingUserLoginSession(email?: string | null): boolean {
  const norm = normalizeEmail(email)
  if (!norm) return false
  try {
    if (typeof sessionStorage === 'undefined') return false
    return sessionStorage.getItem(EXISTING_LOGIN_KEY) === norm
  } catch {
    return false
  }
}

const UI_STEP_LEGACY_COMPLETE: Record<WizardStep, number> = {
  1: 3,
  2: 4,
  3: 5,
}

export function isOnboardingComplete(
  profile?: Pick<SavedProfile, 'completedSteps' | 'interviewNotes'> | null,
): boolean {
  if ((profile?.completedSteps ?? 0) >= ONBOARDING_STEP_COUNT) return true
  return Boolean(profile?.interviewNotes?.startsWith('Scheduled:'))
}

/**
 * Pure storage check (safe alongside tests mocking ./store partially):
 * true when onboarding was completed, a slot was booked, or an interview is started / active.
 */
export function hasInterviewStartedOrBooked(
  profile?: Pick<SavedProfile, 'completedSteps' | 'interviewNotes'> | null,
  userEmail?: string | null,
): boolean {
  if (isOnboardingComplete(profile)) return true
  try {
    if (typeof sessionStorage !== 'undefined') {
      if (sessionStorage.getItem(INTERVIEW_STARTED_KEY) === '1') return true
      if (sessionStorage.getItem('hireright.interviewImmediate') === '1') return true
      if (sessionStorage.getItem('hireright.interviewInvite')) return true
    }
    if (typeof localStorage !== 'undefined') {
      const backupRaw = localStorage.getItem('hireright.interviewInvite.backup')
      if (backupRaw) {
        const parsed = JSON.parse(backupRaw) as { scheduledStart?: string; scheduledEnd?: string } | null
        const end = parsed?.scheduledEnd ? Date.parse(parsed.scheduledEnd) : NaN
        if (parsed?.scheduledStart && Number.isFinite(end) && end > Date.now()) return true
      }
      if (userEmail && localStorage.getItem(`hireright.interviewResult.${userEmail}`)) return true
    }
  } catch {
    // ignore storage errors
  }
  return false
}

/** UI stepper “completed through” index (0–3) from stored progress. */
export function uiCompletedThrough(completedSteps: number | undefined): number {
  const done = completedSteps ?? 0
  if (done >= 5) return 3
  if (done >= 4) return 2
  if (done >= 3) return 1
  return 0
}

/** First incomplete UI step (1–3). */
export function onboardingResumeStep(
  profile?: Pick<SavedProfile, 'completedSteps'> | null,
): WizardStep {
  const done = profile?.completedSteps ?? 0
  if (done >= ONBOARDING_STEP_COUNT) return 3
  if (done >= 4) return 3
  if (done >= 3) return 2
  return 1
}

/** Legacy completedSteps to set when the user finishes a UI step. */
export function legacyCompletedAfterUiStep(step: WizardStep): number {
  return UI_STEP_LEGACY_COMPLETE[step]
}

/** Parse ?step= from URL (supports legacy 4–5). */
export function parseOnboardingStepParam(raw: number): WizardStep {
  if (raw === 4) return 2
  if (raw === 5) return 3
  if (raw >= 1 && raw <= 3) return raw as WizardStep
  return 1
}
