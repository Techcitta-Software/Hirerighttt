import { createElement, isValidElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Navigate } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

let completedSteps = 0
let mockUser: { id: string; name: string; email: string; role: 'jobseeker' | 'employer' } | null = null
let apiMeResponse: Record<string, unknown> = {}
let apiValid = true

vi.mock('./store', () => ({
  getProfile: () => ({ completedSteps, interviewNotes: '' }),
  getUser: () => mockUser,
  saveProfile: (_data: unknown, steps = 0) => {
    completedSteps = Math.max(completedSteps, steps)
    return { completedSteps }
  },
  logout: () => {
    void import('./onboardingProgress').then(({ clearCrossAccountSessionFlags }) => clearCrossAccountSessionFlags())
  },
}))

vi.mock('./api', () => ({
  apiMe: async () => apiMeResponse,
  getApiToken: () => (apiValid ? 'tok-valid' : null),
  hasApiSession: () => apiValid,
  markCookieSession: () => undefined,
  setApiToken: () => undefined,
}))

import { RequireCandidateOnboardingComplete } from '../components/RequireCandidateOnboardingComplete'
import { reconcileAuthOnAuthPage, resolveAuthenticatedDestination } from './authSession'
import {
  clearCrossAccountSessionFlags,
  hasExistingUserLoginSession,
  INTERVIEW_STARTED_KEY,
  isNewSignupOnboardingPending,
  markExistingUserLoginSession,
  markNewSignupSession,
} from './onboardingProgress'

function memoryStorage() {
  const map = new Map<string, string>()
  return {
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => void map.set(k, String(v)),
    removeItem: (k: string) => void map.delete(k),
    clear: () => map.clear(),
    key: () => null,
    get length() {
      return map.size
    },
  }
}

describe('post-auth navigation: new signup -> onboarding, existing login -> dashboard', () => {
  beforeEach(() => {
    vi.stubGlobal('sessionStorage', memoryStorage())
    vi.stubGlobal('localStorage', memoryStorage())
    completedSteps = 0
    apiValid = true
    mockUser = { id: 'u1', name: 'Priya', email: 'priya@example.com', role: 'jobseeker' }
    apiMeResponse = { user: mockUser, profile: { completedSteps: 0 } }
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('sends a brand-new user after signup directly to /onboarding?step=1 even if stale browser flags exist', () => {
    sessionStorage.setItem(INTERVIEW_STARTED_KEY, '1')
    sessionStorage.setItem('hireright.interviewImmediate', '1')
    localStorage.setItem(
      'hireright.interviewInvite.backup',
      JSON.stringify({ scheduledStart: '2027-01-01T10:00:00Z', scheduledEnd: '2027-01-01T11:00:00Z' }),
    )
    markExistingUserLoginSession('old-user@example.com')

    // Preserve a shared job link while dropping stale cross-account session flags.
    sessionStorage.setItem('hireright.pendingJob', JSON.stringify({ jobId: 'job-9' }))

    markNewSignupSession(mockUser!.email)
    expect(sessionStorage.getItem(INTERVIEW_STARTED_KEY)).toBeNull()
    expect(sessionStorage.getItem('hireright.interviewImmediate')).toBeNull()
    expect(localStorage.getItem('hireright.interviewInvite.backup')).toBeNull()
    expect(sessionStorage.getItem('hireright.pendingJob')).not.toBeNull()
    expect(isNewSignupOnboardingPending(mockUser!.email)).toBe(true)
    expect(hasExistingUserLoginSession('old-user@example.com')).toBe(false)

    expect(
      resolveAuthenticatedDestination(mockUser as never, '/dashboard', undefined, { authMode: 'signup' }),
    ).toBe('/onboarding?step=1')
    expect(
      resolveAuthenticatedDestination(mockUser as never, '/pricing/retake', undefined, { authMode: 'signup' }),
    ).toBe('/onboarding?step=1')
  })

  it('sends new employer signup to /employer/dashboard and admin to /admin', () => {
    const vendor = { id: 'e1', name: 'Sam', email: 'sam@acme.com', role: 'employer' as const }
    expect(
      resolveAuthenticatedDestination(vendor as never, undefined, undefined, { authMode: 'signup' }),
    ).toBe('/employer/dashboard')
    expect(
      resolveAuthenticatedDestination(mockUser as never, undefined, '/admin', { authMode: 'signup' }),
    ).toBe('/admin')
  })

  it('sends an existing user after login straight to /dashboard even with unfinished onboarding', () => {
    completedSteps = 0
    markExistingUserLoginSession(mockUser!.email)
    expect(isNewSignupOnboardingPending(mockUser!.email)).toBe(false)
    expect(hasExistingUserLoginSession(mockUser!.email)).toBe(true)
    expect(hasExistingUserLoginSession('someone-else@example.com')).toBe(false)

    expect(
      resolveAuthenticatedDestination(mockUser as never, undefined, undefined, { authMode: 'login' }),
    ).toBe('/dashboard')
    expect(
      resolveAuthenticatedDestination(mockUser as never, '/onboarding?step=2', undefined, { authMode: 'login' }),
    ).toBe('/dashboard')
    expect(
      resolveAuthenticatedDestination(mockUser as never, '/', undefined, { authMode: 'login' }),
    ).toBe('/dashboard')
  })

  it('sends existing user on login with upload_resume intent to /profile and keeps /pricing/retake', () => {
    markExistingUserLoginSession(mockUser!.email)
    sessionStorage.setItem('hireright.intent', 'upload_resume')
    expect(
      resolveAuthenticatedDestination(mockUser as never, undefined, undefined, { authMode: 'login' }),
    ).toBe('/profile')
    expect(
      resolveAuthenticatedDestination(mockUser as never, '/pricing/retake', undefined, { authMode: 'login' }),
    ).toBe('/pricing/retake')
  })

  it('reconcileAuthOnAuthPage resumes /dashboard for existing login sessions and /onboarding for pending signups', async () => {
    markExistingUserLoginSession(mockUser!.email)
    expect(await reconcileAuthOnAuthPage()).toEqual({ action: 'redirect', path: '/dashboard' })

    clearCrossAccountSessionFlags()
    markNewSignupSession(mockUser!.email)
    expect(await reconcileAuthOnAuthPage()).toEqual({ action: 'redirect', path: '/onboarding?step=1' })
  })

  it('RequireCandidateOnboardingComplete renders /dashboard for existing logged-in users and redirects fresh signups to /onboarding', () => {
    // Brand-new signup without existing login -> <Navigate to="/onboarding?step=1" replace />
    markNewSignupSession(mockUser!.email)
    const freshEl = RequireCandidateOnboardingComplete({
      children: createElement('div', null, 'DASHBOARD_OK'),
    })
    expect(isValidElement(freshEl)).toBe(true)
    expect((freshEl as { type: unknown }).type).toBe(Navigate)
    expect((freshEl as { props: { to: string; replace?: boolean } }).props).toMatchObject({
      to: '/onboarding?step=1',
      replace: true,
    })

    // Existing user login -> renders children (/dashboard) directly without redirecting
    markExistingUserLoginSession(mockUser!.email)
    const html = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        null,
        createElement(
          RequireCandidateOnboardingComplete,
          null,
          createElement('div', null, 'DASHBOARD_OK'),
        ),
      ),
    )
    expect(html).toContain('DASHBOARD_OK')
  })
})
