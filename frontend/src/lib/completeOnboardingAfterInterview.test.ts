import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

let completedSteps = 0
let interviewNotes = ''
let mockUser: { id: string; name: string; email: string; role: string } | null = null
let savedProfileCalls: Array<{ data: unknown; completed: number }> = []
let apiMePayload: Record<string, unknown> = {}

vi.mock('./store', () => ({
  getProfile: () => ({
    completedSteps,
    interviewNotes,
    resumeName: 'Resume.pdf',
    resumeText: 'Software Engineer building React and Python applications.',
  }),
  getUser: () => mockUser,
  saveProfile: (data: unknown, steps = 0) => {
    savedProfileCalls.push({ data, completed: steps })
    completedSteps = Math.max(completedSteps, steps)
    return { ...(data as object), completedSteps }
  },
  logout: () => undefined,
}))

vi.mock('./api', () => ({
  apiHealth: async () => false,
  apiSaveProfile: async () => undefined,
  apiMe: async () => apiMePayload,
  apiLogout: async () => undefined,
  hasApiSession: () => true,
  getApiToken: () => 'tok-123',
  markCookieSession: () => undefined,
  setApiToken: () => undefined,
}))

import {
  getCandidateInterviewExitPath,
  leaveInterviewRoom,
  markCandidateOnboardingCompleteAfterInterview,
} from './completeOnboardingAfterInterview'
import { resolveAuthenticatedDestination, restoreOnboardingFromServer } from './authSession'
import { beginImmediateInterview } from './interviewTestMode'
import {
  hasInterviewStartedOrBooked,
  INTERVIEW_STARTED_KEY,
  isOnboardingComplete,
} from './onboardingProgress'

function memoryStorage() {
  const store = new Map<string, string>()
  return {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
  }
}

describe('onboarding bypass once an interview is started or a slot is booked', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', memoryStorage())
    vi.stubGlobal('sessionStorage', memoryStorage())
    completedSteps = 3
    interviewNotes = ''
    savedProfileCalls = []
    apiMePayload = {}
    mockUser = { id: 'u1', name: 'Asha', email: 'asha@example.com', role: 'jobseeker' }
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('treats a saved scheduled interview slot as onboarding complete', () => {
    expect(isOnboardingComplete({ completedSteps: 3, interviewNotes: '' })).toBe(false)
    expect(isOnboardingComplete({ completedSteps: 3, interviewNotes: 'Scheduled: 2027-01-01T10:00:00Z' })).toBe(true)
  })

  it('marks onboarding complete and sends candidate directly to /interview with replace when starting immediately', () => {
    const navigate = vi.fn()
    beginImmediateInterview(navigate)

    expect(sessionStorage.getItem(INTERVIEW_STARTED_KEY)).toBe('1')
    expect(sessionStorage.getItem('hireright.returnToWizard')).toBeNull()
    expect(navigate).toHaveBeenCalledWith('/interview', { replace: true })
    expect(hasInterviewStartedOrBooked({ completedSteps: 3, interviewNotes: '' })).toBe(true)
    expect(resolveAuthenticatedDestination(mockUser as never)).toBe('/dashboard')
  })

  it('never routes exit from interview back to onboarding once interview started or slot is booked', async () => {
    sessionStorage.setItem('hireright.returnToWizard', '1')
    await markCandidateOnboardingCompleteAfterInterview()

    expect(completedSteps).toBe(5)
    expect(savedProfileCalls.at(-1)?.completed).toBe(5)
    expect(sessionStorage.getItem('hireright.returnToWizard')).toBeNull()
    expect(getCandidateInterviewExitPath()).toBe('/dashboard')

    const navigate = vi.fn()
    leaveInterviewRoom(navigate)
    expect(navigate).toHaveBeenCalledWith('/dashboard', { replace: true })
  })

  it('redirects a candidate with a booked invite backup directly to /dashboard', () => {
    localStorage.setItem(
      'hireright.interviewInvite.backup',
      JSON.stringify({
        scheduledStart: new Date(Date.now() + 3600_000).toISOString(),
        scheduledEnd: new Date(Date.now() + 7200_000).toISOString(),
      }),
    )
    expect(hasInterviewStartedOrBooked({ completedSteps: 3 })).toBe(true)
    expect(resolveAuthenticatedDestination(mockUser as never)).toBe('/dashboard')
    expect(getCandidateInterviewExitPath()).toBe('/dashboard')
  })

  it('restores onboarding completion from server when server reports active interview or scheduled slot', async () => {
    localStorage.setItem('hireright.token', 'tok-123')
    apiMePayload = {
      profile: { completedSteps: 3 },
      hasStartedInterview: true,
    }
    await restoreOnboardingFromServer()
    expect(completedSteps).toBe(5)
    expect(resolveAuthenticatedDestination(mockUser as never)).toBe('/dashboard')
  })
})
