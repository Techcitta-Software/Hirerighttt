import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RecordAnswerOutcome } from './interviewAgentClient'

const recordMock = vi.fn<() => Promise<RecordAnswerOutcome>>()

vi.mock('./interviewAgentClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./interviewAgentClient')>()
  return {
    ...actual,
    recordInterviewAnswerDetailed: (...args: unknown[]) => recordMock(...(args as [])),
  }
})

import {
  clearAnswerOutbox,
  drainSessionOutbox,
  enqueueInterviewAnswer,
  flushInterviewAnswerOutbox,
  getPendingAnswerCount,
  getQueuedAnswersMap,
} from './interviewAnswerOutbox'

function createMemoryStorage(): Storage {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    clear: () => map.clear(),
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    key: (idx: number) => Array.from(map.keys())[idx] ?? null,
    removeItem: (k: string) => {
      map.delete(k)
    },
    setItem: (k: string, v: string) => {
      map.set(k, v)
    },
  }
}

describe('interviewAnswerOutbox', () => {
  const origWindow = globalThis.window

  beforeEach(() => {
    const store = createMemoryStorage()
    ;(globalThis as unknown as { window: unknown }).window = {
      sessionStorage: store,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }
    recordMock.mockReset()
  })

  afterEach(() => {
    clearAnswerOutbox('sess-1')
    ;(globalThis as unknown as { window: unknown }).window = origWindow
    vi.restoreAllMocks()
  })

  it('persists queued answers in sessionStorage and coalesces updates without overwriting with empty text', async () => {
    let resolveFirst!: (val: RecordAnswerOutcome) => void
    recordMock.mockImplementationOnce(
      () =>
        new Promise<RecordAnswerOutcome>((res) => {
          resolveFirst = res
        }),
    )

    enqueueInterviewAnswer({
      sessionId: 'sess-1',
      questionIndex: 0,
      question: { text: 'Explain event loop' },
      answer: 'Node uses libuv event loop.',
      advanceReason: 'voice-complete',
    })

    // Enqueuing a blank overwrite for index 0 keeps the saved text while index 1 appends sorted
    enqueueInterviewAnswer({
      sessionId: 'sess-1',
      questionIndex: 0,
      question: { text: 'Explain event loop' },
      answer: '',
      advanceReason: 'skip',
    })
    enqueueInterviewAnswer({
      sessionId: 'sess-1',
      questionIndex: 1,
      question: { text: 'How do you scale DBs?' },
      answer: 'Read replicas and sharding.',
      advanceReason: 'submit',
    })

    const map = getQueuedAnswersMap('sess-1')
    expect(map.get(0)).toBe('Node uses libuv event loop.')
    expect(map.get(1)).toBe('Read replicas and sharding.')

    recordMock.mockResolvedValue({ ok: true, status: 200 })
    resolveFirst({ ok: true, status: 200 })

    const flushed = await flushInterviewAnswerOutbox('sess-1')
    expect(flushed).toBe(true)
    expect(getPendingAnswerCount('sess-1')).toBe(0)
    expect(recordMock).toHaveBeenCalledTimes(2)
  })

  it('stops retrying and clears queue on terminal 409/410 session responses', async () => {
    const onTerminal = vi.fn()
    recordMock.mockResolvedValue({ ok: false, status: 409, terminal: true })

    enqueueInterviewAnswer(
      {
        sessionId: 'sess-term',
        questionIndex: 0,
        question: { text: 'Q1' },
        answer: 'Late answer',
        advanceReason: 'submit',
      },
      { onTerminal },
    )

    await flushInterviewAnswerOutbox('sess-term')
    expect(onTerminal).toHaveBeenCalledWith({ ended: true })
    expect(getPendingAnswerCount('sess-term')).toBe(0)
  })

  it('keeps answers queued while offline and drains cleanly once online', async () => {
    let online = false
    const origDesc = Object.getOwnPropertyDescriptor(navigator, 'onLine')
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      get: () => online,
    })
    try {
      recordMock.mockResolvedValue({ ok: true, status: 200 })
      enqueueInterviewAnswer({
        sessionId: 'sess-offline',
        questionIndex: 2,
        question: { text: 'Q3' },
        answer: 'Redis Streams with consumer groups',
        advanceReason: 'voice-complete',
      })

      const okWhileOffline = await drainSessionOutbox('sess-offline')
      expect(okWhileOffline).toBe(false)
      expect(getPendingAnswerCount('sess-offline')).toBe(1)

      online = true
      const okOnline = await flushInterviewAnswerOutbox('sess-offline')
      expect(okOnline).toBe(true)
      expect(getPendingAnswerCount('sess-offline')).toBe(0)
    } finally {
      if (origDesc) Object.defineProperty(navigator, 'onLine', origDesc)
      else delete (navigator as unknown as { onLine?: boolean }).onLine
    }
  })
})
