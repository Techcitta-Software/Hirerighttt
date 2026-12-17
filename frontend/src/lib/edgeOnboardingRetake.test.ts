import { createElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { initialFormData, type ProfileFormData } from '../data/wizard'
import type { RetakeStatus } from './retakePayment'

type HookHarness = {
  states: unknown[]
  stateIndex: number
  effectRan: boolean
  pendingEffects: Array<() => void | (() => void)>
  cleanups: Array<() => void>
}

let activeHarness: HookHarness | null = null

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  return {
    ...actual,
    useState: <T,>(initial: T | (() => T)) => {
      if (!activeHarness) return actual.useState(initial)
      const h = activeHarness
      const idx = h.stateIndex++
      if (!(idx in h.states)) {
        h.states[idx] = typeof initial === 'function' ? (initial as () => T)() : initial
      }
      const setState = (next: T | ((prev: T) => T)) => {
        h.states[idx] = typeof next === 'function' ? (next as (prev: T) => T)(h.states[idx] as T) : next
      }
      return [h.states[idx] as T, setState] as const
    },
    useCallback: <T extends (...args: never[]) => unknown>(fn: T, deps: unknown[]) => {
      if (!activeHarness) return actual.useCallback(fn, deps)
      return fn
    },
    useEffect: (fn: () => void | (() => void), deps?: unknown[]) => {
      if (!activeHarness) return actual.useEffect(fn, deps)
      const h = activeHarness
      if (!h.effectRan) {
        h.effectRan = true
        h.pendingEffects.push(fn)
      }
    },
  }
})

const mockNavigate = vi.fn()

vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>()
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  }
})

const mockEnsureApiSession = vi.fn()
vi.mock('./apiSession', () => ({
  ensureApiSession: (...args: unknown[]) => mockEnsureApiSession(...args),
}))

const mockFetchRetakeStatus = vi.fn()
const mockResumePendingRetakeVerification = vi.fn()
const mockPayForRetake = vi.fn()

vi.mock('./retakePayment', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./retakePayment')>()
  return {
    ...actual,
    fetchRetakeStatus: (...args: unknown[]) => mockFetchRetakeStatus(...args),
    resumePendingRetakeVerification: (...args: unknown[]) => mockResumePendingRetakeVerification(...args),
    payForRetake: (...args: unknown[]) => mockPayForRetake(...args),
  }
})

import { getProfile, saveProfile } from './store'
import { InterviewRetakePricingPage } from '../pages/InterviewRetakePricingPage'

function memoryStorage(): Storage {
  const map = new Map<string, string>()
  return {
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => void map.set(k, String(v)),
    removeItem: (k: string) => {
      map.delete(k)
    },
    clear: () => map.clear(),
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    get length() {
      return map.size
    },
  }
}

function makeHarness(): HookHarness {
  return {
    states: [],
    stateIndex: 0,
    effectRan: false,
    pendingEffects: [],
    cleanups: [],
  }
}

function renderWithHarness(harness: HookHarness): { tree: ReactElement; html: string } {
  harness.stateIndex = 0
  activeHarness = harness
  let tree: ReactElement
  try {
    tree = InterviewRetakePricingPage()
  } finally {
    activeHarness = null
  }
  while (harness.pendingEffects.length > 0) {
    const eff = harness.pendingEffects.shift()!
    const cleanup = eff()
    if (typeof cleanup === 'function') harness.cleanups.push(cleanup)
  }
  const html = renderToStaticMarkup(createElement(MemoryRouter, null, tree))
  return { tree, html }
}

async function flushMicrotasks(rounds = 6): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await Promise.resolve()
  }
}

function extractText(node: ReactNode): string {
  if (node == null || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(extractText).join('')
  if (typeof node === 'object' && 'props' in node) {
    return extractText((node as ReactElement<{ children?: ReactNode }>).props?.children)
  }
  return ''
}

function findButtons(node: ReactNode, out: ReactElement<{ onClick?: () => void; children?: ReactNode }>[] = []) {
  if (!node || typeof node !== 'object') return out
  if (Array.isArray(node)) {
    for (const child of node) findButtons(child, out)
    return out
  }
  const el = node as ReactElement<{ children?: ReactNode; onClick?: () => void }>
  if (el.type === 'button') out.push(el)
  if (el.props?.children) findButtons(el.props.children, out)
  return out
}

const makeStatus = (over: Partial<RetakeStatus> = {}): RetakeStatus => ({
  completedInterviews: 1,
  freeInterviewAvailable: false,
  retakeCredits: 0,
  canStartCareerInterview: false,
  priceInr: 89,
  paymentsConfigured: true,
  razorpayKeyId: 'rzp_test_123',
  ...over,
})

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage())
  vi.stubGlobal('sessionStorage', memoryStorage())
  mockNavigate.mockReset()
  mockEnsureApiSession.mockReset().mockResolvedValue(undefined)
  mockFetchRetakeStatus.mockReset()
  mockResumePendingRetakeVerification.mockReset().mockResolvedValue(null)
  mockPayForRetake.mockReset()
})

afterEach(() => {
  activeHarness = null
  vi.unstubAllGlobals()
})

describe('saveProfile resume removal and preservation edge cases', () => {
  it('clears all resume fields when saved with null / empty values instead of resurrecting old values', () => {
    localStorage.setItem(
      'hireright.users',
      JSON.stringify([{ id: 'u1', name: 'Asha', email: 'asha@example.com', role: 'jobseeker', createdAt: '2026-12-01T00:00:00Z' }]),
    )
    localStorage.setItem('hireright.session', 'asha@example.com')

    const withResume: ProfileFormData = {
      ...initialFormData,
      currentRole: 'Backend Engineer',
      resumeName: 'asha_resume.pdf',
      resumeText: 'Built distributed APIs in Python and PostgreSQL.',
      resumeUrl: 'https://cdn.example.com/resumes/asha_resume.pdf',
      resumeStoragePath: 'resumes/u1/asha_resume.pdf',
      resumeFileId: 'file_123',
      storageProvider: 'supabase',
    }
    const first = saveProfile(withResume, 1)
    expect(first.resumeName).toBe('asha_resume.pdf')
    expect(first.resumeText).toContain('distributed APIs')
    expect(first.resumeUrl).toBe('https://cdn.example.com/resumes/asha_resume.pdf')
    expect(first.resumeStoragePath).toBe('resumes/u1/asha_resume.pdf')
    expect(first.resumeFileId).toBe('file_123')
    expect(first.storageProvider).toBe('supabase')

    const cleared = saveProfile(
      {
        ...withResume,
        resumeFile: null,
        resumeName: null,
        resumeText: '',
        resumeUrl: null,
        resumeStoragePath: null,
        resumeFileId: null,
        storageProvider: null,
      },
      1,
    )

    expect(cleared.resumeName).toBeNull()
    expect(cleared.resumeText).toBe('')
    expect(cleared.resumeUrl).toBeNull()
    expect(cleared.resumeStoragePath).toBeNull()
    expect(cleared.resumeFileId).toBeNull()
    expect(cleared.storageProvider).toBeNull()

    const reloaded = getProfile()
    expect(reloaded).not.toBeNull()
    expect(reloaded?.resumeName).toBeNull()
    expect(reloaded?.resumeText).toBe('')
    expect(reloaded?.resumeUrl).toBeNull()
    expect(reloaded?.resumeStoragePath).toBeNull()
    expect(reloaded?.resumeFileId).toBeNull()
    expect(reloaded?.storageProvider).toBeNull()
  })

  it('preserves existing saved resume fields when saveProfile receives undefined for those fields', () => {
    localStorage.setItem(
      'hireright.users',
      JSON.stringify([{ id: 'u2', name: 'Rohan', email: 'rohan@example.com', role: 'jobseeker', createdAt: '2026-12-01T00:00:00Z' }]),
    )
    localStorage.setItem('hireright.session', 'rohan@example.com')

    saveProfile(
      {
        ...initialFormData,
        currentRole: 'Frontend Engineer',
        resumeName: 'rohan_cv.pdf',
        resumeText: 'React, TypeScript, and Vite performance tuning.',
        resumeUrl: 'https://cdn.example.com/resumes/rohan_cv.pdf',
        resumeStoragePath: 'resumes/u2/rohan_cv.pdf',
        resumeFileId: 'file_456',
        storageProvider: 's3',
      },
      1,
    )

    const partialUpdate = {
      ...initialFormData,
      currentRole: 'Senior Frontend Engineer',
      resumeFile: null,
      resumeName: undefined,
      resumeText: undefined as unknown as string,
      resumeUrl: undefined,
      resumeStoragePath: undefined,
      resumeFileId: undefined,
      storageProvider: undefined,
    }

    const updated = saveProfile(partialUpdate, 2)
    expect(updated.currentRole).toBe('Senior Frontend Engineer')
    expect(updated.resumeName).toBe('rohan_cv.pdf')
    expect(updated.resumeText).toBe('React, TypeScript, and Vite performance tuning.')
    expect(updated.resumeUrl).toBe('https://cdn.example.com/resumes/rohan_cv.pdf')
    expect(updated.resumeStoragePath).toBe('resumes/u2/rohan_cv.pdf')
    expect(updated.resumeFileId).toBe('file_456')
    expect(updated.storageProvider).toBe('s3')

    const reloaded = getProfile()
    expect(reloaded?.resumeName).toBe('rohan_cv.pdf')
    expect(reloaded?.resumeText).toBe('React, TypeScript, and Vite performance tuning.')
    expect(reloaded?.resumeUrl).toBe('https://cdn.example.com/resumes/rohan_cv.pdf')
    expect(reloaded?.resumeStoragePath).toBe('resumes/u2/rohan_cv.pdf')
    expect(reloaded?.resumeFileId).toBe('file_456')
    expect(reloaded?.storageProvider).toBe('s3')
  })
})

describe('InterviewRetakePricingPage error handling and startRetakeInterview cleanup', () => {
  it('renders error alert and Retry button instead of "Free this time" / start-free when fetchRetakeStatus rejects', async () => {
    mockFetchRetakeStatus.mockRejectedValueOnce(new Error('Network timeout while checking retake status'))

    const harness = makeHarness()
    renderWithHarness(harness)
    await flushMicrotasks()

    const { html, tree } = renderWithHarness(harness)

    expect(html).toContain('role="alert"')
    expect(html).toContain('Network timeout while checking retake status')
    expect(html).toContain('Retry')
    expect(html).not.toContain('Free')
    expect(html).not.toContain('this time')
    expect(html).not.toContain('Start your interview')

    // Clicking Retry re-fetches and recovers once the API succeeds
    mockFetchRetakeStatus.mockResolvedValueOnce(makeStatus({ paymentsConfigured: true, priceInr: 89 }))
    const retryBtn = findButtons(tree).find((b) => extractText(b) === 'Retry')
    expect(retryBtn).toBeDefined()
    retryBtn!.props.onClick?.()
    await flushMicrotasks()

    const recovered = renderWithHarness(harness)
    expect(recovered.html).not.toContain('role="alert"')
    expect(recovered.html).toContain('Pay ₹89 and start retake')
    expect(mockFetchRetakeStatus).toHaveBeenCalledTimes(2)
  })

  it('uses fallback error message when fetchRetakeStatus rejects with a non-Error value', async () => {
    mockFetchRetakeStatus.mockRejectedValueOnce('socket hang up')

    const harness = makeHarness()
    renderWithHarness(harness)
    await flushMicrotasks()

    const { html } = renderWithHarness(harness)
    expect(html).toContain('role="alert"')
    expect(html).toContain('Could not check your retake status. Please try again.')
    expect(html).toContain('Retry')
    expect(html).not.toContain('this time')
  })

  it('startRetakeInterview clears stale interviewInvite, inviteInterviewContext, and targetJob before navigating', async () => {
    sessionStorage.setItem('hireright.interviewInvite', JSON.stringify({ token: 'inv_1', scheduledStart: '2026-12-20T10:00:00Z', scheduledEnd: '2026-12-20T11:00:00Z' }))
    localStorage.setItem('hireright.interviewInvite.backup', JSON.stringify({ token: 'inv_1', scheduledStart: '2026-12-20T10:00:00Z', scheduledEnd: '2026-12-20T11:00:00Z' }))
    sessionStorage.setItem('hireright.inviteInterviewContext', JSON.stringify({ roleTrack: 'Employer Job' }))
    sessionStorage.setItem('hireright.targetJob', JSON.stringify({ title: 'Staff Engineer', company: 'Acme', role: 'Staff Engineer', level: '6 years' }))
    localStorage.setItem('hireright.targetJob.backup', JSON.stringify({ savedAt: Date.now(), email: '', job: { title: 'Staff Engineer' } }))

    mockFetchRetakeStatus.mockResolvedValueOnce(makeStatus({ freeInterviewAvailable: true, canStartCareerInterview: true, completedInterviews: 0 }))

    const harness = makeHarness()
    renderWithHarness(harness)
    await flushMicrotasks()

    const { tree, html } = renderWithHarness(harness)
    expect(html).toContain('Start your interview')

    const startBtn = findButtons(tree).find((b) => extractText(b) === 'Start your interview')
    expect(startBtn).toBeDefined()
    startBtn!.props.onClick?.()
    await flushMicrotasks()

    expect(sessionStorage.getItem('hireright.interviewInvite')).toBeNull()
    expect(localStorage.getItem('hireright.interviewInvite.backup')).toBeNull()
    expect(sessionStorage.getItem('hireright.inviteInterviewContext')).toBeNull()
    expect(sessionStorage.getItem('hireright.targetJob')).toBeNull()
    expect(localStorage.getItem('hireright.targetJob.backup')).toBeNull()
    expect(sessionStorage.getItem('hireright.retakeAcknowledged')).toBeTruthy()
    expect(mockNavigate).toHaveBeenCalledWith('/interview')
  })

  it('clears stale invite and targetJob keys after paid retake checkout succeeds', async () => {
    sessionStorage.setItem('hireright.interviewInvite', JSON.stringify({ token: 'inv_paid', scheduledStart: '2026-12-20T10:00:00Z', scheduledEnd: '2026-12-20T11:00:00Z' }))
    sessionStorage.setItem('hireright.inviteInterviewContext', JSON.stringify({ roleTrack: 'Old Invite' }))
    sessionStorage.setItem('hireright.targetJob', JSON.stringify({ title: 'Old Job', company: 'OldCo', role: 'SWE', level: '3y' }))

    mockFetchRetakeStatus.mockResolvedValueOnce(makeStatus({ freeInterviewAvailable: false, retakeCredits: 0, paymentsConfigured: true, priceInr: 89 }))
    mockPayForRetake.mockResolvedValueOnce(makeStatus({ retakeCredits: 1, canStartCareerInterview: true }))

    const harness = makeHarness()
    renderWithHarness(harness)
    await flushMicrotasks()

    const { tree, html } = renderWithHarness(harness)
    expect(html).toContain('Pay ₹89 and start retake')

    const payBtn = findButtons(tree).find((b) => extractText(b).includes('Pay ₹89'))
    expect(payBtn).toBeDefined()
    payBtn!.props.onClick?.()
    await flushMicrotasks()

    expect(mockPayForRetake).toHaveBeenCalledTimes(1)
    expect(sessionStorage.getItem('hireright.interviewInvite')).toBeNull()
    expect(sessionStorage.getItem('hireright.inviteInterviewContext')).toBeNull()
    expect(sessionStorage.getItem('hireright.targetJob')).toBeNull()
    expect(sessionStorage.getItem('hireright.retakeAcknowledged')).toBeTruthy()
    expect(mockNavigate).toHaveBeenCalledWith('/interview')
  })
})
