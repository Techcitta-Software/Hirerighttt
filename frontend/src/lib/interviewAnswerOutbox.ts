import { recordInterviewAnswerDetailed } from './interviewAgentClient'
import type { Question } from './interviewEngine'

export interface PendingAnswerOutboxItem {
  id: string
  sessionId: string
  questionIndex: number
  question: Question
  answer: string
  advanceReason?: string
  enqueuedAt: number
  attempts: number
}

const STORAGE_PREFIX = 'hireright:iv-answer-outbox:'
const MAX_BACKOFF_MS = 12_000

const inFlightSessions = new Set<string>()
const waitingFlushes = new Map<string, Promise<boolean>>()
let onlineHooked = false

function storageKey(sessionId: string): string {
  return `${STORAGE_PREFIX}${sessionId}`
}

function readQueue(sessionId: string): PendingAnswerOutboxItem[] {
  if (!sessionId || typeof window === 'undefined') return []
  try {
    const raw = window.sessionStorage.getItem(storageKey(sessionId))
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed.filter((item) => item && typeof item.sessionId === 'string') as PendingAnswerOutboxItem[]) : []
  } catch {
    return []
  }
}

function writeQueue(sessionId: string, items: PendingAnswerOutboxItem[]): void {
  if (!sessionId || typeof window === 'undefined') return
  try {
    if (!items.length) {
      window.sessionStorage.removeItem(storageKey(sessionId))
    } else {
      window.sessionStorage.setItem(storageKey(sessionId), JSON.stringify(items))
    }
  } catch {
    // sessionStorage full or unavailable; in-memory flush still attempted immediately
  }
}

function ensureOnlineListener(): void {
  if (onlineHooked || typeof window === 'undefined') return
  onlineHooked = true
  window.addEventListener('online', () => {
    try {
      for (let i = 0; i < window.sessionStorage.length; i += 1) {
        const key = window.sessionStorage.key(i)
        if (key && key.startsWith(STORAGE_PREFIX)) {
          const sid = key.slice(STORAGE_PREFIX.length)
          if (sid) void drainSessionOutbox(sid)
        }
      }
    } catch {
      // ignore storage inspection failure
    }
  })
}

export function getPendingAnswerCount(sessionId: string): number {
  return readQueue(sessionId).length
}

export function getQueuedAnswersMap(sessionId: string): Map<number, string> {
  const out = new Map<number, string>()
  for (const item of readQueue(sessionId)) {
    if (typeof item.questionIndex === 'number' && item.questionIndex >= 0) {
      out.set(item.questionIndex, item.answer)
    }
  }
  return out
}

export function clearAnswerOutbox(sessionId: string): void {
  writeQueue(sessionId, [])
}

function coalesceEnqueue(
  queue: PendingAnswerOutboxItem[],
  item: PendingAnswerOutboxItem,
): PendingAnswerOutboxItem[] {
  const next = [...queue]
  const existingIdx = next.findIndex(
    (q) => q.sessionId === item.sessionId && q.questionIndex === item.questionIndex,
  )
  if (existingIdx >= 0) {
    const existing = next[existingIdx]
    // Preserve non-empty answer if a later trailing enqueue is blank; otherwise replace in-place.
    if (!item.answer.trim() && existing.answer.trim()) {
      return next
    }
    next[existingIdx] = {
      ...item,
      advanceReason: item.advanceReason || existing.advanceReason,
    }
    return next
  }
  next.push(item)
  next.sort((a, b) => a.questionIndex - b.questionIndex)
  return next
}

async function sendItemOnce(item: PendingAnswerOutboxItem): Promise<'ok' | 'fatal' | 'retry'> {
  const res = await recordInterviewAnswerDetailed({
    sessionId: item.sessionId,
    questionIndex: item.questionIndex,
    question: item.question,
    answer: item.answer,
    advanceReason: item.advanceReason,
  })
  if (res.ok) return 'ok'
  if (res.terminal) return 'fatal'
  return 'retry'
}

function retryDelayMs(attempts: number): number {
  return Math.min(MAX_BACKOFF_MS, 500 * Math.pow(2, Math.max(0, Math.min(attempts, 5))))
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export async function drainSessionOutbox(
  sessionId: string,
  options?: { maxRetries?: number; onTerminal?: (detail: { ended?: boolean }) => void },
): Promise<boolean> {
  if (!sessionId) return true
  const existing = waitingFlushes.get(sessionId)
  if (existing) return existing

  const run = (async () => {
    if (inFlightSessions.has(sessionId)) return true
    inFlightSessions.add(sessionId)
    try {
      const maxRetries = options?.maxRetries ?? 4
      while (true) {
        const queue = readQueue(sessionId)
        if (!queue.length) return true
        const head = queue[0]
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          return false
        }
        const outcome = await sendItemOnce(head)
        if (outcome === 'ok') {
          const remaining = readQueue(sessionId).filter((q) => q.id !== head.id)
          writeQueue(sessionId, remaining)
          continue
        }
        if (outcome === 'fatal') {
          writeQueue(sessionId, [])
          options?.onTerminal?.({ ended: true })
          return false
        }
        const updatedQueue = readQueue(sessionId)
        const idx = updatedQueue.findIndex((q) => q.id === head.id)
        const attempts = (idx >= 0 ? updatedQueue[idx].attempts : head.attempts) + 1
        if (idx >= 0) {
          updatedQueue[idx] = { ...updatedQueue[idx], attempts }
          writeQueue(sessionId, updatedQueue)
        }
        if (attempts > maxRetries) {
          return false
        }
        await waitMs(retryDelayMs(attempts - 1))
      }
    } finally {
      inFlightSessions.delete(sessionId)
    }
  })()

  waitingFlushes.set(sessionId, run)
  try {
    return await run
  } finally {
    if (waitingFlushes.get(sessionId) === run) {
      waitingFlushes.delete(sessionId)
    }
  }
}

export function enqueueInterviewAnswer(
  input: Omit<PendingAnswerOutboxItem, 'id' | 'enqueuedAt' | 'attempts'>,
  options?: { onTerminal?: (detail: { ended?: boolean }) => void },
): void {
  if (!input.sessionId) return
  ensureOnlineListener()
  const item: PendingAnswerOutboxItem = {
    ...input,
    id: `${input.sessionId}:${input.questionIndex}`,
    enqueuedAt: Date.now(),
    attempts: 0,
  }
  const next = coalesceEnqueue(readQueue(input.sessionId), item)
  writeQueue(input.sessionId, next)
  void drainSessionOutbox(input.sessionId, { onTerminal: options?.onTerminal })
}

export async function flushInterviewAnswerOutbox(
  sessionId: string,
  options?: { maxRetries?: number; onTerminal?: (detail: { ended?: boolean }) => void },
): Promise<boolean> {
  if (!sessionId) return true
  if (inFlightSessions.has(sessionId)) {
    const running = waitingFlushes.get(sessionId)
    if (running) await running
  }
  if (!readQueue(sessionId).length) return true
  return drainSessionOutbox(sessionId, { maxRetries: options?.maxRetries ?? 3, onTerminal: options?.onTerminal })
}
