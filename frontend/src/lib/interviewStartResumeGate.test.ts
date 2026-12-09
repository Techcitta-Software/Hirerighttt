import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { apiFetchMock, clientLlmAllowedMock, directQuestionMock } = vi.hoisted(() => ({
  apiFetchMock: vi.fn(),
  clientLlmAllowedMock: vi.fn(() => true),
  directQuestionMock: vi.fn(),
}))
let inviteContextResume: string | undefined

vi.mock('./api', () => ({
  apiFetch: (...args: unknown[]) => apiFetchMock(...args),
}))

vi.mock('./apiSession', () => ({
  ensureApiSession: async () => true,
}))

vi.mock('./clientLlm', () => ({
  clientLlmAllowed: () => clientLlmAllowedMock(),
}))

vi.mock('./interviewQuestionGeneration', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./interviewQuestionGeneration')>()
  return {
    ...actual,
    directAdaptiveQuestion: (...args: unknown[]) => directQuestionMock(...args),
    enrichProfileForAgent: (p: unknown) => p,
    roleAndLevelFromBody: () => ({ role: 'Software Engineer', level: 'Mid' }),
    sanitizeHistoryForAgent: (h: unknown) => h,
  }
})

vi.mock('./interviewInviteGate', () => ({
  readStoredInterviewInvite: () => null,
  readInviteInterviewContext: () => (inviteContextResume ? { resumeText: inviteContextResume } : null),
}))

vi.mock('./store', () => ({
  candidateFullName: () => 'Asha Rao',
  getUser: () => ({
    id: 'u-1',
    name: 'Asha Rao',
    email: 'asha@example.com',
    role: 'jobseeker',
    createdAt: '2026-10-16T00:00:00.000Z',
  }),
  resolveCandidateName: () => 'Asha Rao',
}))

import { initialFormData } from '../data/wizard'
import type { SavedProfile } from './store'
import {
  ONBOARDING_INCOMPLETE_ERROR,
  RESUME_REQUIRED_ERROR,
  startInterviewSession,
} from './interviewAgentClient'

const consent = { acceptedAt: '2026-10-16T00:00:00.000Z', recordingAccepted: true }

function makeProfile(overrides: Partial<SavedProfile> = {}): SavedProfile {
  return {
    ...initialFormData,
    resumeName: null,
    updatedAt: '2026-10-16T00:00:00.000Z',
    completedSteps: 3,
    ...overrides,
  }
}

describe('startInterviewSession resume and onboarding gate', () => {
  beforeEach(() => {
    apiFetchMock.mockReset()
    clientLlmAllowedMock.mockReset().mockReturnValue(true)
    directQuestionMock.mockReset()
    inviteContextResume = undefined
    vi.stubGlobal('sessionStorage', {
      getItem: () => null,
      setItem: () => undefined,
      removeItem: () => undefined,
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('rethrows RESUME_REQUIRED from /api/interview/start without calling client LLM fallback', async () => {
    apiFetchMock.mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({
        code: 'RESUME_REQUIRED',
        error: 'Upload your resume before starting the interview.',
      }),
    })

    await expect(
      startInterviewSession('Software Engineer', 'Mid', makeProfile({ resumeText: '' }), { consent }),
    ).rejects.toMatchObject({ name: RESUME_REQUIRED_ERROR })

    expect(clientLlmAllowedMock).not.toHaveBeenCalled()
    expect(directQuestionMock).not.toHaveBeenCalled()
  })

  it('rethrows ONBOARDING_INCOMPLETE from /api/interview/start without falling back offline', async () => {
    apiFetchMock.mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({
        code: 'ONBOARDING_INCOMPLETE',
        error: 'Complete onboarding before starting.',
      }),
    })

    await expect(
      startInterviewSession(
        'Software Engineer',
        'Mid',
        makeProfile({
          completedSteps: 0,
          resumeText: 'Senior React and Python engineer with 4 years building web platforms.',
        }),
        { consent },
      ),
    ).rejects.toMatchObject({ name: ONBOARDING_INCOMPLETE_ERROR })

    expect(clientLlmAllowedMock).not.toHaveBeenCalled()
    expect(directQuestionMock).not.toHaveBeenCalled()
  })

  it('blocks offline client-LLM and fallback interview creation when resume text is missing or short', async () => {
    apiFetchMock.mockRejectedValue(new Error('Failed to fetch'))

    await expect(
      startInterviewSession('Software Engineer', 'Mid', makeProfile({ resumeText: 'Too short' }), { consent }),
    ).rejects.toMatchObject({ name: RESUME_REQUIRED_ERROR })

    expect(clientLlmAllowedMock).not.toHaveBeenCalled()
    expect(directQuestionMock).not.toHaveBeenCalled()
  })
})
