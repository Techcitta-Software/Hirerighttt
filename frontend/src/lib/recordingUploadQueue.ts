const DB_NAME = 'hireright.recordingQueue'
const STORE_NAME = 'pending'
const DB_VERSION = 1

export type PendingRecording = {
  sessionId: string
  blob: Blob
  mimeType: string
  createdAt: string
}

const memoryQueue = new Map<string, PendingRecording>()

function hasIndexedDb(): boolean {
  try {
    return typeof indexedDB !== 'undefined' && indexedDB !== null
  } catch {
    return false
  }
}

function openQueueDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!hasIndexedDb()) {
      reject(new Error('IndexedDB unavailable'))
      return
    }
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION)
      request.onupgradeneeded = () => {
        const db = request.result
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'sessionId' })
        }
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error || new Error('Failed to open recording queue IndexedDB'))
    } catch (err) {
      reject(err instanceof Error ? err : new Error('Failed to open recording queue IndexedDB'))
    }
  })
}

async function withStore<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openQueueDb()
  return new Promise((resolve, reject) => {
    let result: T
    const tx = db.transaction(STORE_NAME, mode)
    const store = tx.objectStore(STORE_NAME)
    const req = run(store)
    req.onsuccess = () => {
      result = req.result
    }
    req.onerror = () => {
      reject(req.error || new Error('IndexedDB request failed'))
    }
    tx.oncomplete = () => {
      db.close()
      resolve(result)
    }
    tx.onerror = () => {
      db.close()
      reject(tx.error || new Error('IndexedDB transaction failed'))
    }
    tx.onabort = () => {
      db.close()
      reject(tx.error || new Error('IndexedDB transaction aborted'))
    }
  })
}

/** Queue a recording locally so an interrupted upload can be retried later. */
export async function enqueuePendingRecording(item: PendingRecording): Promise<void> {
  if (!item.sessionId) return
  if (!hasIndexedDb()) {
    memoryQueue.set(item.sessionId, item)
    return
  }
  try {
    await withStore('readwrite', (store) => store.put(item))
  } catch {
    memoryQueue.set(item.sessionId, item)
  }
}

/** List all pending recordings waiting to be uploaded. */
export async function listPendingRecordings(): Promise<PendingRecording[]> {
  if (!hasIndexedDb()) {
    return Array.from(memoryQueue.values())
  }
  try {
    const items = await withStore<PendingRecording[]>('readonly', (store) => store.getAll())
    return Array.isArray(items) ? items : []
  } catch {
    return Array.from(memoryQueue.values())
  }
}

/** Remove a pending recording after it has been uploaded or discarded. */
export async function removePendingRecording(sessionId: string): Promise<void> {
  if (!sessionId) return
  memoryQueue.delete(sessionId)
  if (!hasIndexedDb()) return
  try {
    await withStore('readwrite', (store) => store.delete(sessionId))
  } catch {
    // Already removed from memory fallback.
  }
}

/** Attempt to upload all queued recordings, removing each item only when uploadFn resolves. */
export async function flushPendingRecordings(
  uploadFn: (item: { sessionId: string; blob: Blob; mimeType: string }) => Promise<void>,
): Promise<{ uploaded: number; remaining: number }> {
  const pending = await listPendingRecordings()
  let uploaded = 0
  let remaining = 0

  for (const item of pending) {
    try {
      await uploadFn({
        sessionId: item.sessionId,
        blob: item.blob,
        mimeType: item.mimeType,
      })
      await removePendingRecording(item.sessionId)
      uploaded += 1
    } catch {
      remaining += 1
    }
  }

  return { uploaded, remaining }
}
