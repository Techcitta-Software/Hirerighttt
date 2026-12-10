const DRAFT_KEY_PREFIX = 'hireright.answerDraft.'

function getSafeSessionStorage(): Storage | null {
  try {
    if (typeof sessionStorage === 'undefined') return null
    return sessionStorage
  } catch {
    return null
  }
}

function buildDraftKey(sessionId: string, turnIndex: number): string | null {
  if (!sessionId || !Number.isFinite(turnIndex) || turnIndex < 0) return null
  return `${DRAFT_KEY_PREFIX}${sessionId}.${Math.floor(turnIndex)}`
}

/** Persist the candidate's in-progress answer draft for a given session turn. */
export function saveAnswerDraft(sessionId: string, turnIndex: number, text: string): void {
  const storage = getSafeSessionStorage()
  const key = buildDraftKey(sessionId, turnIndex)
  if (!storage || !key) return
  try {
    if (text === '') {
      storage.removeItem(key)
    } else {
      storage.setItem(key, text)
    }
  } catch {
    // Ignore storage quota or security errors.
  }
}

/** Load any saved answer draft for a given session turn, or return empty string. */
export function loadAnswerDraft(sessionId: string, turnIndex: number): string {
  const storage = getSafeSessionStorage()
  const key = buildDraftKey(sessionId, turnIndex)
  if (!storage || !key) return ''
  try {
    return storage.getItem(key) ?? ''
  } catch {
    return ''
  }
}

/** Clear either a single turn draft or all drafts belonging to a session. */
export function clearAnswerDraft(sessionId: string, turnIndex?: number): void {
  const storage = getSafeSessionStorage()
  if (!storage || !sessionId) return
  try {
    if (turnIndex !== undefined) {
      const key = buildDraftKey(sessionId, turnIndex)
      if (key) storage.removeItem(key)
      return
    }
    const prefix = `${DRAFT_KEY_PREFIX}${sessionId}.`
    const keysToRemove: string[] = []
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i)
      if (key && key.startsWith(prefix)) {
        keysToRemove.push(key)
      }
    }
    for (const key of keysToRemove) {
      storage.removeItem(key)
    }
  } catch {
    // Ignore storage access errors.
  }
}
