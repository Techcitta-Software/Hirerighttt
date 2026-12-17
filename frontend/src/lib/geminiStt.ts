/**
 * Candidate speech-to-text via the backend Gemini STT endpoint (`POST /api/interview/stt`),
 * sharing the exact same Gemini API environment as neural TTS (`POST /api/interview/tts`).
 */
import { apiFetch } from './api'

const SAMPLE_RATE = 16_000
const MIN_SAMPLES = 4000
const STT_REQUEST_TIMEOUT_MS = 22_000
const STT_STATUS_TIMEOUT_MS = 4_000
/** Brief rest after a 503/network outage so segments fall back immediately instead of stalling. */
export const GEMINI_STT_REST_MS = 20_000

export type GeminiSttPath = 'unknown' | 'gemini' | 'unavailable'

export type SttWsConfig = {
  enabled: boolean
  provider: string
  streamPath: string
  wsUrl?: string | null
  token?: string | null
}

export type GeminiSttContext = {
  role?: string
  question?: string
  topic?: string
  keywords?: readonly string[]
  skills?: readonly string[]
}

export class GeminiSttUnavailableError extends Error {
  constructor(message = 'Gemini voice transcription is unavailable.') {
    super(message)
    this.name = 'GeminiSttUnavailableError'
  }
}

let sttPath: GeminiSttPath = 'unknown'
let sttUnavailableAt = 0
let restUntil = 0

export function geminiSttPath(): GeminiSttPath {
  return sttPath
}

export function resetGeminiSttState(): void {
  sttPath = 'unknown'
  sttUnavailableAt = 0
  restUntil = 0
}

function geminiSttSupported(): boolean {
  if (typeof window === 'undefined') return false
  if (import.meta.env.VITE_GEMINI_STT === 'false') return false
  return typeof FormData !== 'undefined' && typeof Blob !== 'undefined'
}

export function isGeminiSttEnabled(): boolean {
  if (!geminiSttSupported()) return false
  if (sttPath === 'unavailable') {
    if (Date.now() - sttUnavailableAt >= GEMINI_STT_REST_MS) {
      sttPath = 'unknown'
    } else {
      return false
    }
  }
  return Date.now() >= restUntil
}

function writeAscii(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i += 1) {
    view.setUint8(offset + i, text.charCodeAt(i))
  }
}

/** Encode mono 16 kHz Float32 PCM samples into a 16-bit RIFF WAV byte array. */
export function encodeFloat32WavBytes(samples: Float32Array, sampleRate = SAMPLE_RATE): Uint8Array {
  const dataBytes = samples.length * 2
  const buffer = new ArrayBuffer(44 + dataBytes)
  const view = new DataView(buffer)

  writeAscii(view, 0, 'RIFF')
  view.setUint32(4, 36 + dataBytes, true)
  writeAscii(view, 8, 'WAVE')
  writeAscii(view, 12, 'fmt ')
  view.setUint32(16, 16, true) // PCM chunk size
  view.setUint16(20, 1, true) // PCM format
  view.setUint16(22, 1, true) // mono
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true) // byte rate
  view.setUint16(32, 2, true) // block align
  view.setUint16(34, 16, true) // bits per sample
  writeAscii(view, 36, 'data')
  view.setUint32(40, dataBytes, true)

  let offset = 44
  for (let i = 0; i < samples.length; i += 1) {
    const s = Math.max(-1, Math.min(1, samples[i]))
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true)
    offset += 2
  }
  return new Uint8Array(buffer)
}

export function encodeFloat32Wav(samples: Float32Array, sampleRate = SAMPLE_RATE): Blob {
  const bytes = encodeFloat32WavBytes(samples, sampleRate)
  return new Blob([bytes.buffer as ArrayBuffer], { type: 'audio/wav' })
}

/** Fetch short-lived WebSocket auth & endpoint metadata for Path A streaming STT. */
export async function fetchSttWsConfig(): Promise<SttWsConfig | null> {
  if (!isGeminiSttEnabled()) return null
  const timeoutSig = () =>
    typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(STT_STATUS_TIMEOUT_MS) : undefined
  try {
    const res = await apiFetch('/api/interview/stt/ws-token', {
      background: true,
      signal: timeoutSig(),
    })
    if (!res.ok) return null
    const data = (await res.json().catch(() => null)) as SttWsConfig | null
    if (!data || typeof data.enabled !== 'boolean') return null
    return data
  } catch {
    return null
  }
}

/** Probe `/api/interview/stt/status` (and fall back to `/api/health` if auth isn't synced yet). */
export async function chooseGeminiSttPath(): Promise<GeminiSttPath> {
  if (!geminiSttSupported()) {
    sttPath = 'unavailable'
    sttUnavailableAt = Date.now()
    return sttPath
  }
  if (sttPath === 'gemini') return sttPath
  if (sttPath === 'unavailable' && Date.now() - sttUnavailableAt < GEMINI_STT_REST_MS) {
    return sttPath
  }
  const timeoutSig = () =>
    typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(STT_STATUS_TIMEOUT_MS) : undefined
  try {
    const res = await apiFetch('/api/interview/stt/status', {
      background: true,
      signal: timeoutSig(),
    })
    if (res.ok) {
      const data = (await res.json().catch(() => ({}))) as { enabled?: boolean }
      sttPath = data.enabled ? 'gemini' : 'unavailable'
      sttUnavailableAt = sttPath === 'unavailable' ? Date.now() : 0
      return sttPath
    }
    if (res.status === 404 || res.status === 410 || res.status === 503) {
      sttPath = 'unavailable'
      sttUnavailableAt = Date.now()
      return sttPath
    }
    if (res.status === 401 || res.status === 403) {
      const healthRes = await apiFetch('/api/health', { background: true, signal: timeoutSig() }).catch(() => null)
      if (healthRes?.ok) {
        const health = (await healthRes.json().catch(() => ({}))) as { features?: { geminiStt?: boolean } }
        if (typeof health.features?.geminiStt === 'boolean') {
          sttPath = health.features.geminiStt ? 'gemini' : 'unavailable'
          sttUnavailableAt = sttPath === 'unavailable' ? Date.now() : 0
          return sttPath
        }
      }
    }
  } catch {
    // Transient network error: keep 'unknown' so live turns can still attempt Gemini STT once.
  }
  return sttPath
}

export async function transcribeWithGemini(
  audio: Float32Array | Blob,
  context?: GeminiSttContext,
  signal?: AbortSignal,
): Promise<{ text: string; latencyMs: number; provider: 'gemini' | 'deepgram' }> {
  if (!isGeminiSttEnabled()) {
    throw new GeminiSttUnavailableError()
  }

  let blob: Blob
  if (audio instanceof Float32Array) {
    if (audio.length < MIN_SAMPLES) {
      return { text: '', latencyMs: 0, provider: 'gemini' }
    }
    blob = encodeFloat32Wav(audio, SAMPLE_RATE)
  } else {
    if (!audio || audio.size === 0) {
      return { text: '', latencyMs: 0, provider: 'gemini' }
    }
    blob = audio
  }

  const form = new FormData()
  const filename = blob.type.includes('webm') ? 'segment.webm' : blob.type.includes('ogg') ? 'segment.ogg' : 'segment.wav'
  form.append('audio', blob, filename)
  if (context?.role) form.append('role', context.role)
  if (context?.question) form.append('question', context.question)
  if (context?.topic) form.append('topic', context.topic)
  if (context?.keywords?.length) form.append('keywords', JSON.stringify(context.keywords.slice(0, 20)))
  if (context?.skills?.length) form.append('skills', JSON.stringify(context.skills.slice(0, 20)))

  const timeoutSig =
    typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(STT_REQUEST_TIMEOUT_MS) : undefined
  const combinedSignal =
    signal && timeoutSig && typeof AbortSignal.any === 'function'
      ? AbortSignal.any([signal, timeoutSig])
      : (signal ?? timeoutSig)

  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now()
  let res: Response
  try {
    res = await apiFetch('/api/interview/stt', {
      method: 'POST',
      body: form,
      background: true,
      signal: combinedSignal,
    })
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError' && signal?.aborted) {
      throw err
    }
    restUntil = Date.now() + GEMINI_STT_REST_MS
    throw new GeminiSttUnavailableError(err instanceof Error ? err.message : 'Gemini STT network error')
  }

  if (res.status === 404 || res.status === 410) {
    sttPath = 'unavailable'
    throw new GeminiSttUnavailableError()
  }
  if (res.status === 503 || res.status >= 500) {
    restUntil = Date.now() + GEMINI_STT_REST_MS
    throw new GeminiSttUnavailableError('Gemini voice transcription is temporarily unavailable — retrying locally.')
  }
  if (res.status === 429) {
    restUntil = Date.now() + GEMINI_STT_REST_MS
    throw new GeminiSttUnavailableError('Transcription rate limited — retrying locally.')
  }
  if (res.status === 401 || res.status === 403) {
    restUntil = Date.now() + GEMINI_STT_REST_MS
    throw new GeminiSttUnavailableError('Voice transcription session expired — retrying locally.')
  }
  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string }
    throw new Error(errBody.error || `Transcription failed (${res.status})`)
  }

  const data = (await res.json()) as { text?: string; latencyMs?: number; provider?: string }
  sttPath = 'gemini'
  restUntil = 0
  const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt
  return {
    text: String(data.text || '').trim(),
    latencyMs: typeof data.latencyMs === 'number' ? data.latencyMs : Math.round(elapsed),
    provider: data.provider === 'deepgram' ? 'deepgram' : 'gemini',
  }
}
