/**
 * Auth session helpers (local session + API Bearer token verified via /api/me).
 */
import type { NavigateFunction } from 'react-router-dom'
import { consumeInviteReturn, peekInviteReturn, rememberInviteReturn } from './inviteReturn'
import { apiMe, getApiToken, hasApiSession, markCookieSession, setApiToken } from './api'
import { isNetworkFailure } from './networkFailure'
import { initialFormData, type ProfileFormData } from '../data/wizard'
import {
  hasExistingUserLoginSession,
  hasInterviewStartedOrBooked,
  isOnboardingComplete,
  onboardingResumeStep,
  ONBOARDING_STEP_COUNT,
} from './onboardingProgress'
import { getProfile, getUser, logout, saveProfile, type User } from './store'

export const AUTH_INVALID_MSG_KEY = 'hireright.authInvalidMessage'
export const OPEN_AUTH_INVALID_EVENT = 'hireright-auth-invalid'

export function setAuthInvalidMessage(message: string) {
  sessionStorage.setItem(AUTH_INVALID_MSG_KEY, message)
  window.dispatchEvent(new CustomEvent(OPEN_AUTH_INVALID_EVENT, { detail: { message } }))
}

export function consumeAuthInvalidMessage(): string | null {
  const msg = sessionStorage.getItem(AUTH_INVALID_MSG_KEY)
  if (msg) sessionStorage.removeItem(AUTH_INVALID_MSG_KEY)
  return msg
}

const SESSION_VALID_CACHE_MS = 45_000
let sessionValidCache: { email: string; ok: boolean; at: number } | null = null

export function clearSessionValidationCache() {
  sessionValidCache = null
}

/** True when a recent `/api/me` check succeeded for the current local user. */
export function sessionRecentlyValidated(): boolean {
  const user = getUser()
  if (!user?.email?.trim()) return false
  const expected = user.email.trim().toLowerCase()
  const now = Date.now()
  return Boolean(
    sessionValidCache &&
      sessionValidCache.email === expected &&
      sessionValidCache.ok &&
      now - sessionValidCache.at < SESSION_VALID_CACHE_MS,
  )
}

export function clearStoredAuth() {
  setApiToken(null)
  logout()
  clearSessionValidationCache()
}

export function hasLocalSession(): boolean {
  return Boolean(getUser())
}

/** True when Bearer token is valid and matches the locally stored user email. */
export async function isApiSessionValid(): Promise<boolean> {
  return (await apiSessionStatus()) === 'valid'
}

/**
 * 'valid' / 'invalid' as the API answered, or 'offline' when no answer came (network down, timeout, or the request
 * was aborted because the page is navigating away). Only 'invalid' may sign the person out.
 */
export async function apiSessionStatus(): Promise<'valid' | 'invalid' | 'offline'> {
  const user = getUser()
  if (!user?.email?.trim()) return 'invalid'
  const expected = user.email.trim().toLowerCase()
  const now = Date.now()
  if (
    sessionValidCache &&
    sessionValidCache.email === expected &&
    sessionValidCache.ok &&
    now - sessionValidCache.at < SESSION_VALID_CACHE_MS
  ) {
    return 'valid'
  }
  try {
    const me = (await apiMe()) as { user?: { email?: string } }
    const tokenEmail = me.user?.email?.trim().toLowerCase()
    if (!tokenEmail || tokenEmail !== expected) {
      if (tokenEmail && getApiToken()) {
        const { syncSessionFromApi } = await import('./apiSync')
        const synced = await syncSessionFromApi()
        const aligned = synced?.email?.trim().toLowerCase()
        if (aligned && aligned === tokenEmail) {
          sessionValidCache = { email: tokenEmail, ok: true, at: now }
          return 'valid'
        }
      }
      setApiToken(null)
      sessionValidCache = { email: expected, ok: false, at: now }
      return 'invalid'
    }
    if (!getApiToken()) markCookieSession()
    sessionValidCache = { email: expected, ok: true, at: now }
    return 'valid'
  } catch (err) {
    // No answer (offline, timeout, or aborted by a page navigation) is not a rejected token: keep the session.
    if (isNetworkFailure(err)) return 'offline'
    setApiToken(null)
    sessionValidCache = { email: expected, ok: false, at: now }
    return 'invalid'
  }
}

/**
 * A candidate who already finished their interview must never see onboarding again — even on a new
 * browser/device where local storage is empty. Restore completion from the server record.
 */
export async function restoreOnboardingFromServer(): Promise<void> {
  try {
    const user = getUser()
    if (!user || user.role === 'employer' || !hasApiSession()) return
    if (isOnboardingComplete(getProfile())) return
    const me = (await apiMe()) as {
      profile?: { completedSteps?: number; interviewNotes?: string } | null
      interview?: unknown
      hasStartedInterview?: boolean
      hasBookedInterview?: boolean
    }
    const serverDone =
      (me.profile?.completedSteps ?? 0) >= ONBOARDING_STEP_COUNT ||
      Boolean(me.profile?.interviewNotes?.startsWith('Scheduled:')) ||
      Boolean(me.hasStartedInterview) ||
      Boolean(me.hasBookedInterview) ||
      Boolean(me.interview)
    if (!serverDone) return
    const merged = { ...initialFormData, ...(me.profile || {}), ...(getProfile() || {}), resumeFile: null }
    saveProfile(merged as ProfileFormData, ONBOARDING_STEP_COUNT)
  } catch {
    // offline / unauthorized — fall back to local state
  }
}

/** Legacy completedSteps value once the profile (resume) step of onboarding is saved. */
const PROFILE_STEP_DONE = 3

export type AuthFlowMode = 'login' | 'signup'

/** Post-login / post-signup route: new signups go to onboarding, existing user logins go to dashboard. */
export function resolveAuthenticatedDestination(
  user: User,
  fromPath?: string | null,
  forcedPath?: string,
  options?: { authMode?: AuthFlowMode },
): string {
  if (forcedPath) return forcedPath
  const authMode = options?.authMode

  const isUploadIntent =
    typeof sessionStorage !== 'undefined' &&
    sessionStorage.getItem('hireright.intent') === 'upload_resume'
  if (isUploadIntent) {
    sessionStorage.removeItem('hireright.intent')
    if (user.role === 'employer') return '/employer/dashboard'
    const profile = getProfile()
    if (authMode === 'login' || isOnboardingComplete(profile)) return '/profile'
    return `/onboarding?step=${onboardingResumeStep(profile)}`
  }

  if (user.role === 'employer') return '/employer/dashboard'

  const profile = getProfile()
  // Came from an emailed interview link (booked slot or recruiter invite). The interview only needs the
  // profile step (resume) — not the whole onboarding — so: profile done -> straight back to the link;
  // otherwise finish the profile first and the wizard brings the candidate back to the link.
  const pendingInvite =
    peekInviteReturn() || (fromPath && fromPath.startsWith('/interview/invite/') ? fromPath : null)
  if (pendingInvite) {
    if ((profile?.completedSteps ?? 0) >= PROFILE_STEP_DONE) {
      consumeInviteReturn()
      return pendingInvite
    }
    rememberInviteReturn(pendingInvite)
    return '/onboarding?step=1'
  }

  // Brand-new candidate signup always starts onboarding from step 1.
  if (authMode === 'signup') {
    return '/onboarding?step=1'
  }

  // A retake purchase must stay on the pricing page even when onboarding is unfinished.
  if (fromPath === '/pricing/retake') return fromPath

  if (
    authMode !== 'login' &&
    !hasInterviewStartedOrBooked(profile, user.email) &&
    !hasExistingUserLoginSession(user.email)
  ) {
    return `/onboarding?step=${onboardingResumeStep(profile)}`
  }

  // Returning jobseekers: workspace home (not interview room, auth pages, landing, or one-time report view).
  const interviewEntry =
    fromPath === '/interview' ||
    fromPath === '/interview/now' ||
    (fromPath?.startsWith('/interview/') && !fromPath.startsWith('/interview/invite'))
  const oneTimeReport = fromPath === '/dashboard/report'
  if (
    fromPath &&
    fromPath !== '/' &&
    fromPath !== '/login' &&
    fromPath !== '/signup' &&
    fromPath !== '/organizations/signup' &&
    fromPath !== '/onboarding' &&
    !fromPath.startsWith('/onboarding?') &&
    !interviewEntry &&
    !oneTimeReport
  ) {
    return fromPath
  }
  return '/dashboard'
}

/** If already logged in with a valid API session, return redirect path; else null. */
export async function tryRedirectIfAlreadyAuthenticated(
  fromPath?: string | null,
): Promise<string | null> {
  if (!hasLocalSession()) return null
  if (!(await isApiSessionValid())) return null
  const user = getUser()
  if (!user) return null
  await restoreOnboardingFromServer()
  return resolveAuthenticatedDestination(user, fromPath)
}

const INVALID_AUTH_MSG =
  'Your saved sign-in could not be verified with the server. Please log in again.'

/**
 * Home / nav “Log in”: validate stored session with backend, then dashboard or login.
 */
/** Nav / marketing “Log in” — always open the login form (no skip to onboarding). */
export async function handleLoginNavigation(navigate: NavigateFunction): Promise<void> {
  navigate('/login', { state: { explicitLogin: true } })
}

/** Nav / marketing “Get started” — always open signup (never resume prior onboarding). */
export async function handleSignupNavigation(
  navigate: NavigateFunction,
  path: string = '/signup',
): Promise<void> {
  navigate(path, { state: { explicitSignup: true } })
}

/** Login/signup mount: redirect if valid; clear and flag message if stale local auth. */
export async function reconcileAuthOnAuthPage(options?: {
  /** User chose “Log in” explicitly — show the form even if a session exists. */
  explicitLogin?: boolean
  /** User chose “Get started” / signup — show the form even if a session exists. */
  explicitSignup?: boolean
}): Promise<
  | { action: 'redirect'; path: string }
  | { action: 'invalid'; message: string }
  | { action: 'none' }
> {
  if (options?.explicitLogin || options?.explicitSignup) {
    return { action: 'none' }
  }
  const user = getUser()

  if (!user && !hasApiSession()) return { action: 'none' }

  if (!user && hasApiSession()) {
    clearStoredAuth()
    return {
      action: 'invalid',
      message: 'Stored auth data is not valid. Please sign in again.',
    }
  }

  const valid = await isApiSessionValid()
  if (!valid) {
    clearStoredAuth()
    return { action: 'invalid', message: INVALID_AUTH_MSG }
  }

  const current = getUser()
  if (!current) return { action: 'none' }
  await restoreOnboardingFromServer()
  return {
    action: 'redirect',
    path: resolveAuthenticatedDestination(
      current,
      undefined,
      undefined,
      hasExistingUserLoginSession(current.email) ? { authMode: 'login' } : undefined,
    ),
  }
}
