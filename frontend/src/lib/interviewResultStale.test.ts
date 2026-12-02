import { afterEach, describe, expect, it, vi } from 'vitest'

const meResponse: { interview: unknown } = { interview: null }

vi.mock('./api', async (orig) => ({
  ...(await orig<typeof import('./api')>()),
  apiMe: vi.fn(async () => meResponse),
}))
vi.mock('./apiSession', () => ({ ensureApiSession: vi.fn(async () => true) }))

function memoryStorage() {
  const map = new Map<string, string>()
  return {
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => void map.set(k, String(v)),
    removeItem: (k: string) => void map.delete(k),
    clear: () => map.clear(),
    get length() {
      return map.size
    },
    key: (i: number) => [...map.keys()][i] ?? null,
  }
}

function signIn(email: string) {
  localStorage.setItem('hireright.users', JSON.stringify([{ email, name: 'Me', role: 'jobseeker' }]))
  localStorage.setItem('hireright.session', email)
}

const STALE = { role: 'Technical Recruiter', level: '3–6 years', overall: 0, date: '2026-11-20T00:00:00Z', sessionId: 'old' }

afterEach(() => {
  vi.unstubAllGlobals()
  meResponse.interview = null
})

describe('candidate dashboard interview result', () => {
  it('is empty when the server has no interview, even if the browser cached an old one', async () => {
    vi.stubGlobal('localStorage', memoryStorage())
    vi.stubGlobal('sessionStorage', memoryStorage())
    signIn('me@example.com')
    localStorage.setItem('hireright.interviewResult.me@example.com', JSON.stringify(STALE))

    const { pullInterviewFromApi } = await import('./apiSync')
    const { getInterviewResult } = await import('./store')
    expect(await pullInterviewFromApi()).toBeNull()
    expect(getInterviewResult()).toBeNull()
  })

  it("shows the server's result for this account once the interview is completed", async () => {
    vi.stubGlobal('localStorage', memoryStorage())
    vi.stubGlobal('sessionStorage', memoryStorage())
    signIn('me@example.com')
    meResponse.interview = { role: 'Product Analyst', level: '1–3 years', overall: 74, date: '2026-12-01T00:00:00Z', sessionId: 'new' }

    const { pullInterviewFromApi } = await import('./apiSync')
    const got = await pullInterviewFromApi()
    expect(got?.role).toBe('Product Analyst')
    expect(got?.overall).toBe(74)
  })
})
