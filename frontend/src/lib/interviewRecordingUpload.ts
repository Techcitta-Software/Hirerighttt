import { apiFetch } from './api'
import { ensureApiSession } from './apiSession'

export type RecordingUploadOutcome =
  | { ok: true; recordingId: string; objectKey: string }
  | { ok: false; error: string; skipped?: boolean }

export type InterviewRecordingPlayback = {
  playbackUrl: string
  durationSeconds?: number | null
  contentType?: string
}

export function interviewRecordingFilename(sessionId: string, blob: Blob): string {
  const base = `interview_${sessionId.slice(0, 8)}`
  const type = (blob.type || '').toLowerCase()
  if (type.includes('mp4')) return `${base}.mp4`
  return `${base}.webm`
}

/**
 * Upload the interview video. First choice: straight to S3 with a presigned PUT (the server signs the exact size,
 * then confirms the object), so 20+ MB never passes through Vercel and the API. If that path is unavailable (old
 * server, bucket CORS not set, network error) the file goes through the API as before.
 */
export async function uploadInterviewRecordingToS3(opts: {
  sessionId: string
  blob: Blob
  durationMs: number
  filename?: string
}): Promise<RecordingUploadOutcome> {
  if (!(await ensureApiSession())) {
    return { ok: false, error: 'Sign in is required to save your interview recording.' }
  }
  const filename = opts.filename || interviewRecordingFilename(opts.sessionId, opts.blob)
  const direct = await uploadDirectToS3(opts, filename).catch(() => null)
  if (direct) return direct
  return uploadThroughApi(opts, filename)
}

type UploadAuthorization = {
  error?: string
  skipped?: boolean
  recordingId?: string
  objectKey?: string
  uploadUrl?: string
  uploadMethod?: string
  contentType?: string
}

/** null = the direct path is not available here; the caller falls back to the API upload. */
async function uploadDirectToS3(
  opts: { sessionId: string; blob: Blob; durationMs: number },
  filename: string,
): Promise<RecordingUploadOutcome | null> {
  const authRes = await apiFetch('/api/interview/recordings/upload-url', {
    method: 'POST',
    background: true,
    body: JSON.stringify({
      sessionId: opts.sessionId,
      filename,
      contentType: opts.blob.type || '',
      fileSize: opts.blob.size,
    }),
  })
  const auth = (await authRes.json().catch(() => ({}))) as UploadAuthorization
  if (authRes.status === 503 && auth.skipped) {
    return { ok: false, error: auth.error || 'Cloud recording storage is not configured.', skipped: true }
  }
  // Too large / not found are final answers: the API upload would refuse them the same way.
  if (authRes.status === 413 || authRes.status === 404) {
    return { ok: false, error: auth.error || `Could not save recording (${authRes.status}).` }
  }
  if (!authRes.ok || !auth.uploadUrl || !auth.recordingId) return null
  const complete = () =>
    apiFetch('/api/interview/recordings/complete', {
      method: 'POST',
      background: true,
      body: JSON.stringify({
        recordingId: auth.recordingId,
        sessionId: opts.sessionId,
        durationSeconds: Math.round(opts.durationMs / 1000),
      }),
    })
  let put: Response
  try {
    put = await fetch(auth.uploadUrl, {
      method: auth.uploadMethod || 'PUT',
      // Content-Length is set by the browser from the blob; it must equal the size the server signed.
      headers: { 'Content-Type': auth.contentType || opts.blob.type || 'video/webm' },
      body: opts.blob,
      signal: typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(300_000) : undefined,
    })
  } catch {
    // Network error or the bucket's CORS does not allow this site yet: mark the reserved slot failed, use the API.
    void complete().catch(() => undefined)
    return null
  }
  if (!put.ok) {
    void complete().catch(() => undefined)
    return null
  }
  const doneRes = await complete()
  const done = (await doneRes.json().catch(() => ({}))) as { error?: string; objectKey?: string }
  if (!doneRes.ok) return { ok: false, error: done.error || `Could not save recording (${doneRes.status}).` }
  return { ok: true, recordingId: auth.recordingId, objectKey: done.objectKey || auth.objectKey || '' }
}

async function uploadThroughApi(
  opts: { sessionId: string; blob: Blob; durationMs: number },
  filename: string,
): Promise<RecordingUploadOutcome> {
  const form = new FormData()
  form.append('sessionId', opts.sessionId)
  form.append('filename', filename)
  form.append('durationSeconds', String(Math.round(opts.durationMs / 1000)))
  form.append('file', opts.blob, filename)
  const initRes = await apiFetch('/api/interview/recordings/upload', {
    method: 'POST',
    body: form,
    // Uploads after the candidate has left the room.
    background: true,
    signal: typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(120_000) : undefined,
  })
  const init = (await initRes.json().catch(() => ({}))) as {
    error?: string
    skipped?: boolean
    recordingId?: string
    objectKey?: string
  }
  if (initRes.status === 503 && init.skipped) {
    return { ok: false, error: init.error || 'Cloud recording storage is not configured.', skipped: true }
  }
  if (!initRes.ok || !init.recordingId) {
    return { ok: false, error: init.error || `Could not save recording (${initRes.status}).` }
  }
  return {
    ok: true,
    recordingId: init.recordingId,
    objectKey: init.objectKey || '',
  }
}

/** Presigned GET for the candidate’s own full interview video (S3). */
export async function fetchInterviewRecordingPlayback(
  sessionId: string,
): Promise<InterviewRecordingPlayback | null> {
  if (!(await ensureApiSession()) || !sessionId.trim()) return null
  const res = await apiFetch(
    `/api/interview/recordings/playback?sessionId=${encodeURIComponent(sessionId)}`,
  )
  const data = (await res.json().catch(() => ({}))) as {
    playbackUrl?: string
    viewUrl?: string
    durationSeconds?: number
    contentType?: string
    error?: string
    skipped?: boolean
  }
  if (res.status === 403 || res.status === 404 || (res.status === 503 && data.skipped)) return null
  if (!res.ok) {
    throw new Error(data.error || `Could not load recording (${res.status}).`)
  }
  const playbackUrl = data.playbackUrl || data.viewUrl
  if (!playbackUrl) return null
  return {
    playbackUrl,
    durationSeconds: data.durationSeconds,
    contentType: data.contentType,
  }
}
