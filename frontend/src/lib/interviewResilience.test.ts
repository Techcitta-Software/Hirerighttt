import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearAnswerDraft, loadAnswerDraft, saveAnswerDraft } from './answerDraftStore'
import {
  enqueuePendingRecording,
  flushPendingRecordings,
  listPendingRecordings,
  removePendingRecording,
} from './recordingUploadQueue'

function createMemoryStorage(): Storage {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    clear: () => map.clear(),
    getItem: (key: string) => (map.has(key) ? map.get(key)! : null),
    key: (index: number) => Array.from(map.keys())[index] ?? null,
    removeItem: (key: string) => {
      map.delete(key)
    },
    setItem: (key: string, value: string) => {
      map.set(key, String(value))
    },
  }
}

describe('answerDraftStore', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('is a safe no-op when sessionStorage is undefined', () => {
    vi.stubGlobal('sessionStorage', undefined)
    expect(() => saveAnswerDraft('sess-ssr', 0, 'hello')).not.toThrow()
    expect(loadAnswerDraft('sess-ssr', 0)).toBe('')
    expect(() => clearAnswerDraft('sess-ssr', 0)).not.toThrow()
    expect(() => clearAnswerDraft('sess-ssr')).not.toThrow()
  })

  it('saves, loads, and clears single or all drafts for a session', () => {
    const storage = createMemoryStorage()
    vi.stubGlobal('sessionStorage', storage)

    saveAnswerDraft('sess-1', 0, 'First turn draft')
    saveAnswerDraft('sess-1', 1, 'Second turn draft')
    saveAnswerDraft('sess-2', 0, 'Other session draft')

    expect(storage.getItem('hireright.answerDraft.sess-1.0')).toBe('First turn draft')
    expect(loadAnswerDraft('sess-1', 0)).toBe('First turn draft')
    expect(loadAnswerDraft('sess-1', 1)).toBe('Second turn draft')
    expect(loadAnswerDraft('sess-2', 0)).toBe('Other session draft')

    clearAnswerDraft('sess-1', 0)
    expect(loadAnswerDraft('sess-1', 0)).toBe('')
    expect(loadAnswerDraft('sess-1', 1)).toBe('Second turn draft')

    clearAnswerDraft('sess-1')
    expect(loadAnswerDraft('sess-1', 1)).toBe('')
    expect(loadAnswerDraft('sess-2', 0)).toBe('Other session draft')
  })
})

describe('recordingUploadQueue', () => {
  beforeEach(async () => {
    vi.stubGlobal('indexedDB', undefined)
    const existing = await listPendingRecordings()
    for (const item of existing) {
      await removePendingRecording(item.sessionId)
    }
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('enqueues, lists, and removes pending recordings in fallback mode', async () => {
    const blob = new Blob(['video-bytes'], { type: 'video/webm' })
    await enqueuePendingRecording({
      sessionId: 'sess-q1',
      blob,
      mimeType: 'video/webm',
      createdAt: '2026-12-09T10:00:00Z',
    })

    const listed = await listPendingRecordings()
    expect(listed).toHaveLength(1)
    expect(listed[0]?.sessionId).toBe('sess-q1')
    expect(listed[0]?.mimeType).toBe('video/webm')

    await removePendingRecording('sess-q1')
    expect(await listPendingRecordings()).toHaveLength(0)
  })

  it('retains items on upload failure and removes them on retry success', async () => {
    const blobA = new Blob(['a'], { type: 'video/webm' })
    const blobB = new Blob(['b'], { type: 'video/mp4' })

    await enqueuePendingRecording({
      sessionId: 'sess-fail-then-pass',
      blob: blobA,
      mimeType: 'video/webm',
      createdAt: '2026-12-09T10:01:00Z',
    })
    await enqueuePendingRecording({
      sessionId: 'sess-pass-first',
      blob: blobB,
      mimeType: 'video/mp4',
      createdAt: '2026-12-09T10:02:00Z',
    })

    const firstAttempt = vi.fn(async (item: { sessionId: string }) => {
      if (item.sessionId === 'sess-fail-then-pass') {
        throw new Error('Network interrupted')
      }
    })

    const res1 = await flushPendingRecordings(firstAttempt)
    expect(res1).toEqual({ uploaded: 1, remaining: 1 })
    expect(firstAttempt).toHaveBeenCalledTimes(2)

    const stillPending = await listPendingRecordings()
    expect(stillPending.map((r) => r.sessionId)).toEqual(['sess-fail-then-pass'])

    const retryAttempt = vi.fn(async () => undefined)
    const res2 = await flushPendingRecordings(retryAttempt)
    expect(res2).toEqual({ uploaded: 1, remaining: 0 })
    expect(retryAttempt).toHaveBeenCalledTimes(1)
    expect(await listPendingRecordings()).toHaveLength(0)
  })
})
