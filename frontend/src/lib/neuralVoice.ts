/**
 * Plays the interviewer's neural voice (server-side text-to-speech) as it streams in.
 *
 * The server sends raw 16-bit PCM, mono, 24 kHz. Chunks are decoded and scheduled back to back on one
 * AudioContext, so the first words play about a second after the request and the rest follows without gaps.
 *
 * Every request goes through an in-memory clip cache keyed by the exact text, so a line can be fetched BEFORE it is
 * needed (prefetchNeuralSpeech: the next question while the candidate answers, the short acknowledgements once in
 * the lobby) and then starts instantly. Text over TTS_MAX_CHARS is split into sentences and played as consecutive
 * clips instead of being cut off by the server (B8).
 *
 * If the voice cannot start (no key, quota used up, offline, no audio within FIRST_AUDIO_TIMEOUT_MS) `speakNeural`
 * resolves `false` and the caller uses the browser's own voice instead; after a failure the neural path rests
 * briefly so the next question is not delayed by another doomed request. The lobby decides the voice path once
 * (chooseNeuralVoicePath): when the neural voice does not work there, the whole interview uses the device voice.
 */
import { apiFetch } from './api'
import { SPEECH_WATCHDOG_MARGIN_MS } from './speech'

const SAMPLE_RATE = 24_000
/** Wait this long for the first audio before giving up and using the device voice (was 6 s). */
export const FIRST_AUDIO_TIMEOUT_MS = 2_500
/** After a failed start, skip the neural voice for this long (it was 60 s: a single blip cost minutes of robot voice). */
export const REST_AFTER_FAILURE_MS = 20_000
/** While on the device voice, try the neural voice again in the background at most this often. */
export const NEURAL_PROBE_INTERVAL_MS = 30_000
/** Pause before the lobby's one retry of a failed first clip. */
const LOBBY_RETRY_PAUSE_MS = 600
/** Audio buffered before playback starts, so a slow network chunk does not cause a stutter. */
const PREROLL_SECONDS = 0.25
/** The server truncates longer text (backend services/tts.py MAX_CHARS); longer text is split client-side. */
export const TTS_MAX_CHARS = 700
/** Clips kept in memory (~48 KB per second of speech; pinned clips are not counted against this). */
const CACHE_LIMIT = 12
/** Volume while the candidate talks over the interviewer (before they stop). */
export const DUCK_GAIN = 0.2

let restUntil = 0
let sharedContext: AudioContext | null = null
let masterGain: GainNode | null = null
/** Side tap on the master gain (no output): the interviewer avatar reads the voice's loudness from it. */
let levelAnalyser: AnalyserNode | null = null
let levelData: Float32Array<ArrayBuffer> | null = null
let freqData: Uint8Array<ArrayBuffer> | null = null

export type NeuralVoicePath = 'unknown' | 'neural' | 'device'
let voicePath: NeuralVoicePath = 'unknown'
/** The lobby's acknowledgement lines: fetched again (pinned) when the neural voice comes back. */
let decisionLines: readonly string[] = []
let nextProbeAt = 0

export function neuralVoicePath(): NeuralVoicePath {
  return voicePath
}

/** Tests / a new interview: forget the lobby decision and any rest period. */
export function resetNeuralVoiceState(): void {
  voicePath = 'unknown'
  restUntil = 0
  decisionLines = []
  nextProbeAt = 0
  clearNeuralSpeechCache({ keepPinned: false })
  voiceSession = null
}

function neuralSupported(): boolean {
  if (typeof window === 'undefined') return false
  if (import.meta.env.VITE_NEURAL_VOICE === 'false') return false
  return Boolean(window.AudioContext || (window as unknown as { webkitAudioContext?: unknown }).webkitAudioContext)
}

export function isNeuralVoiceEnabled(): boolean {
  if (!neuralSupported() || voicePath === 'device') return false
  return Date.now() >= restUntil
}

function audioContext(): AudioContext {
  if (sharedContext && sharedContext.state !== 'closed') return sharedContext
  const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
  try {
    sharedContext = new Ctor({ sampleRate: SAMPLE_RATE })
  } catch {
    sharedContext = new Ctor()
  }
  masterGain = null
  levelAnalyser = null
  levelData = null
  freqData = null
  return sharedContext
}

/** Everything the interviewer says goes through one gain node, so barge-in can duck the voice instantly. */
function output(ctx: AudioContext): AudioNode {
  if (masterGain) return masterGain
  if (typeof (ctx as Partial<AudioContext>).createGain !== 'function') return ctx.destination
  masterGain = ctx.createGain()
  masterGain.gain.value = 1
  masterGain.connect(ctx.destination)
  if (typeof (ctx as Partial<AudioContext>).createAnalyser === 'function') {
    try {
      levelAnalyser = ctx.createAnalyser()
      levelAnalyser.fftSize = 512
      levelAnalyser.smoothingTimeConstant = 0
      masterGain.connect(levelAnalyser)
      levelData = new Float32Array(levelAnalyser.fftSize)
      freqData =
        typeof levelAnalyser.frequencyBinCount === 'number' && levelAnalyser.frequencyBinCount > 0
          ? new Uint8Array(levelAnalyser.frequencyBinCount)
          : null
    } catch {
      levelAnalyser = null
      levelData = null
      freqData = null
    }
  }
  return masterGain
}

export type SpeechVisemeMetrics = { rms: number; open: number; wide: number; round: number }

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0
  return value <= 0 ? 0 : value >= 1 ? 1 : value
}

function computeRms(samples: Float32Array): number {
  if (!samples || samples.length === 0) return 0
  let sum = 0
  for (let i = 0; i < samples.length; i += 1) {
    const s = samples[i]
    sum += s * s
  }
  const rms = Math.sqrt(sum / samples.length)
  return Number.isFinite(rms) ? rms : 0
}

function rmsAttenuation(rms: number): number {
  if (!Number.isFinite(rms) || rms <= 0.002) return 0
  if (rms >= 0.01) return 1
  const t = (rms - 0.002) / 0.008
  return t * t
}

function bandEnergy(freqData: Uint8Array, binHz: number, lowHz: number, highHz: number): number {
  const n = freqData.length
  if (n === 0 || !Number.isFinite(binHz) || binHz <= 0) return 0
  const start = Math.max(0, Math.round(lowHz / binHz))
  if (start >= n) return 0
  const end = Math.min(n - 1, Math.max(start, Math.round(highHz / binHz)))
  let sum = 0
  let peak = 0
  const count = end - start + 1
  for (let i = start; i <= end; i += 1) {
    const raw = freqData[i]
    const v = raw > 0 ? (raw >= 255 ? 1 : raw / 255) : 0
    sum += v
    if (v > peak) peak = v
  }
  const avg = sum / count
  return clamp01((0.45 * avg + 0.55 * peak) * 1.3)
}

/**
 * Pure zero-allocation formant viseme extractor from time-domain + FFT magnitude bins.
 * Combines vowel F1 jaw opening (280-900 Hz), front/spread F2+consonant (1100-2800 Hz),
 * and back-vowel/fundamental (120-550 Hz) vs upper-band contrast so wide and round naturally oppose.
 */
export function computeFormantMetrics(
  timeData: Float32Array,
  freqData: Uint8Array,
  sampleRate: number,
): SpeechVisemeMetrics {
  const rms = computeRms(timeData)
  const gate = rmsAttenuation(rms)
  if (gate === 0 || !freqData || freqData.length === 0 || !Number.isFinite(sampleRate) || sampleRate <= 0) {
    return { rms, open: 0, wide: 0, round: 0 }
  }
  const binHz = sampleRate / (freqData.length * 2)
  const f1 = bandEnergy(freqData, binHz, 280, 900)
  const f2 = bandEnergy(freqData, binHz, 1100, 2800)
  const low = bandEnergy(freqData, binHz, 120, 550)

  const lowRatio = low / (low + f2 + 0.05)
  const roundRaw = clamp01(low * clamp01((lowRatio - 0.32) / 0.43))
  const wideRaw = clamp01(f2 * (1 - roundRaw * 0.85))
  return {
    rms,
    open: clamp01(f1 * gate),
    wide: clamp01(wideRaw * gate),
    round: clamp01(roundRaw * gate),
  }
}

/**
 * The interviewer's current output loudness (RMS, roughly 0..0.5) while the neural voice is playing, or `null` when no neural
 * playback has started (nothing playing, or the device voice is speaking instead). Cheap: one 512-sample read.
 */
export function neuralSpeechLevel(): number | null {
  if (!active || !activeStarted || !levelAnalyser || !levelData) return null
  try {
    levelAnalyser.getFloatTimeDomainData(levelData)
  } catch {
    return null
  }
  return computeRms(levelData)
}

/**
 * Real-time formant + loudness viseme metrics while the neural voice is playing, or `null` when idle.
 * Reuses preallocated `levelData` and `freqData` buffers (zero per-frame heap allocations).
 */
export function neuralSpeechMetrics(): SpeechVisemeMetrics | null {
  if (!active || !activeStarted || !levelAnalyser || !levelData) return null
  try {
    levelAnalyser.getFloatTimeDomainData(levelData)
  } catch {
    return null
  }
  if (freqData && freqData.length > 0 && typeof levelAnalyser.getByteFrequencyData === 'function') {
    try {
      levelAnalyser.getByteFrequencyData(freqData)
      const sampleRate = sharedContext?.sampleRate || SAMPLE_RATE
      return computeFormantMetrics(levelData, freqData, sampleRate)
    } catch {
      // Fall through to RMS-only metrics if the analyser does not support frequency reads.
    }
  }
  const rms = computeRms(levelData)
  const gate = rmsAttenuation(rms)
  const openFromRms = rms < 0.01 ? 0 : clamp01(Math.sqrt(Math.min(1, (rms - 0.01) / 0.15)))
  return {
    rms,
    open: clamp01(openFromRms * gate),
    wide: 0.25 * gate,
    round: 0.15 * gate,
  }
}

function setGain(value: number): void {
  if (!masterGain || !sharedContext) return
  try {
    masterGain.gain.cancelScheduledValues?.(sharedContext.currentTime)
    masterGain.gain.setTargetAtTime?.(value, sharedContext.currentTime, 0.03)
    if (typeof masterGain.gain.setTargetAtTime !== 'function') masterGain.gain.value = value
  } catch {
    masterGain.gain.value = value
  }
}

/** The candidate started talking over the interviewer: lower the voice at once (barge-in stops it shortly after). */
export function duckNeuralSpeech(level = DUCK_GAIN): void {
  setGain(level)
}

export function restoreNeuralSpeech(): void {
  setGain(1)
}

/**
 * Call synchronously inside the "Enter interview room" click (B11): iOS Safari only lets audio start from a user
 * gesture, and the context used to be created later, after async work, where resume() could be refused.
 */
export function unlockNeuralAudio(): void {
  if (!neuralSupported()) return
  try {
    const ctx = audioContext()
    output(ctx)
    if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined)
    // A one-sample silent buffer started inside the gesture unlocks output on older iOS versions.
    const buffer = ctx.createBuffer(1, 1, SAMPLE_RATE)
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.connect(ctx.destination)
    source.start(0)
  } catch {
    /* no audio output: the device voice is used */
  }
}

/** 16-bit little-endian PCM bytes -> floats in [-1, 1]. `bytes.length` must be even. */
export function pcm16ToFloat32(bytes: Uint8Array): Float32Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const out = new Float32Array(bytes.byteLength >> 1)
  for (let i = 0; i < out.length; i += 1) out[i] = view.getInt16(i * 2, true) / 32768
  return out
}

/**
 * Text the server would truncate (over `max` characters) as consecutive parts, split at sentence ends (then commas,
 * then spaces) so every word is spoken. Short text comes back as one part.
 */
export function splitTextForTts(text: string, max = TTS_MAX_CHARS): string[] {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (!clean) return []
  if (clean.length <= max) return [clean]
  const pieces: string[] = []
  const sentences = clean.match(/[^.!?]+(?:[.!?]+|$)/g) ?? [clean]
  const pushLong = (piece: string) => {
    let rest = piece.trim()
    while (rest.length > max) {
      const window = rest.slice(0, max)
      let cut = Math.max(window.lastIndexOf(', '), window.lastIndexOf('; '))
      if (cut < max * 0.4) cut = window.lastIndexOf(' ')
      if (cut <= 0) cut = max
      else cut += 1
      pieces.push(rest.slice(0, cut).trim())
      rest = rest.slice(cut).trim()
    }
    if (rest) pieces.push(rest)
  }
  for (const sentence of sentences) {
    const s = sentence.trim()
    if (s) pushLong(s)
  }
  const parts: string[] = []
  for (const piece of pieces) {
    const last = parts[parts.length - 1]
    if (last && last.length + 1 + piece.length <= max) parts[parts.length - 1] = `${last} ${piece}`
    else parts.push(piece)
  }
  return parts
}

// ---------------------------------------------------------------------------------------------------------------
// Clip cache: one streaming download per exact text, shared by prefetch and playback.
// ---------------------------------------------------------------------------------------------------------------

type Clip = {
  /** Cache key: the voice session + the text (the same words in another persona's voice are another clip). */
  key: string
  text: string
  chunks: Float32Array[]
  done: boolean
  failed: boolean
  controller: AbortController
  waiters: Set<() => void>
  pinned: boolean
  users: number
  lastUsed: number
}

const clips = new Map<string, Clip>()

/**
 * The interview session whose persona voice the server uses (POST /api/interview/tts derives the voice from it; the
 * client never names a voice). null = the default voice.
 */
let voiceSession: string | null = null

function clipKey(text: string, session: string | null = voiceSession): string {
  return `${session ?? ''}|${text}`
}

/**
 * The interview session whose persona voice the server uses (POST /api/interview/tts). Since all sessions use Ava's
 * Erinome voice, pinned lobby clips are moved directly to the new session key instead of re-fetching identical audio.
 */
export function setNeuralVoiceSession(sessionId: string | null): void {
  const next = sessionId || null
  if (next === voiceSession) return
  voiceSession = next
  const prefix = `${next ?? ''}|`
  const pinned = [...clips.values()].filter((c) => c.pinned && !c.failed && !c.key.startsWith(prefix))
  for (const clip of pinned) {
    const targetKey = clipKey(clip.text, next)
    if (!clips.has(targetKey)) {
      clips.delete(clip.key)
      clip.key = targetKey
      clips.set(targetKey, clip)
      continue
    }
    if (!isNeuralVoiceEnabled()) break
    startClip(clip.text, true)
  }
}

export function neuralVoiceSession(): string | null {
  return voiceSession
}

function wake(clip: Clip): void {
  const waiters = [...clip.waiters]
  clip.waiters.clear()
  for (const w of waiters) w()
}

function evictClip(key: string): void {
  const clip = clips.get(key)
  if (!clip) return
  clips.delete(key)
  if (!clip.done) {
    clip.failed = true
    clip.controller.abort()
    wake(clip)
  }
}

function trimCache(): void {
  const unpinned = [...clips.values()].filter((c) => !c.pinned && c.users === 0).sort((a, b) => a.lastUsed - b.lastUsed)
  let excess = [...clips.values()].filter((c) => !c.pinned).length - CACHE_LIMIT
  for (const clip of unpinned) {
    if (excess <= 0) break
    evictClip(clip.key)
    excess -= 1
  }
}

/** Below this level a sample counts as silence (the voice's own padding, not a quiet word). */
const SILENCE_LEVEL = 0.012
/** Silence kept before the first / after the last word, so speech never starts or stops abruptly. */
const KEEP_SILENCE_SAMPLES = Math.round(SAMPLE_RATE * 0.06)
/** Never trim more than this from either end. */
const MAX_TRIM_SAMPLES = Math.round(SAMPLE_RATE * 0.8)

export function firstLoudSample(samples: Float32Array): number {
  for (let i = 0; i < samples.length; i++) if (Math.abs(samples[i]) >= SILENCE_LEVEL) return i
  return -1
}

/**
 * Shortens the silence after the last word (in place). The acknowledgement's trailing pause and the next question's
 * leading pause used to add up to a noticeable gap between "Got it." and the question.
 */
export function trimTrailingSilence(chunks: Float32Array[]): void {
  let trimmed = 0
  for (let c = chunks.length - 1; c >= 0 && trimmed < MAX_TRIM_SAMPLES; c--) {
    const chunk = chunks[c]
    let last = -1
    for (let i = chunk.length - 1; i >= 0; i--) {
      if (Math.abs(chunk[i]) >= SILENCE_LEVEL) {
        last = i
        break
      }
    }
    if (last >= 0) {
      const keepTo = Math.min(chunk.length, last + 1 + KEEP_SILENCE_SAMPLES)
      const cut = Math.min(chunk.length - keepTo, MAX_TRIM_SAMPLES - trimmed)
      if (cut > 0) chunks[c] = chunk.subarray(0, chunk.length - cut)
      return
    }
    if (c === 0 || trimmed + chunk.length > MAX_TRIM_SAMPLES) return // all silent so far: keep the rest as it is
    trimmed += chunk.length
    chunks.pop()
  }
}

function startClip(text: string, pinned = false): Clip {
  const session = voiceSession
  const key = clipKey(text, session)
  const existing = clips.get(key)
  if (existing && !existing.failed) {
    existing.pinned ||= pinned
    existing.lastUsed = Date.now()
    return existing
  }
  if (existing) clips.delete(key)
  const clip: Clip = {
    key,
    text,
    chunks: [],
    done: false,
    failed: false,
    controller: new AbortController(),
    waiters: new Set(),
    pinned,
    users: 0,
    lastUsed: Date.now(),
  }
  clips.set(key, clip)
  trimCache()
  let leadTrimmed = false
  void (async () => {
    try {
      const res = await apiFetch('/api/interview/tts', {
        method: 'POST',
        body: JSON.stringify(session ? { text, sessionId: session } : { text }),
        signal: clip.controller.signal,
        background: true,
      })
      if (!res.ok || !res.body) throw new Error(`tts ${res.status}`)
      const reader = res.body.getReader()
      let carry: Uint8Array | null = null
      for (;;) {
        const { done, value } = await reader.read()
        if (clip.failed) return
        if (done) break
        if (!value || value.length === 0) continue
        let bytes = value
        if (carry) {
          const joined = new Uint8Array(carry.length + bytes.length)
          joined.set(carry, 0)
          joined.set(bytes, carry.length)
          bytes = joined
          carry = null
        }
        if (bytes.length % 2 === 1) {
          carry = bytes.slice(bytes.length - 1)
          bytes = bytes.slice(0, bytes.length - 1)
        }
        if (!bytes.length) continue
        let samples = pcm16ToFloat32(bytes)
        if (!leadTrimmed) {
          // Drop the silence the voice adds before the first word (keeping a short natural lead-in). Only inside
          // the first chunk: audio is never held back waiting for a word, so a slow stream still starts on time.
          leadTrimmed = true
          const first = firstLoudSample(samples)
          const cut = Math.min(first - KEEP_SILENCE_SAMPLES, MAX_TRIM_SAMPLES)
          if (cut > 0) samples = samples.subarray(cut)
        }
        clip.chunks.push(samples)
        wake(clip)
      }
      if (!clip.chunks.length) throw new Error('tts empty')
      trimTrailingSilence(clip.chunks)
      clip.done = true
      if (voicePath === 'device' && neuralSupported()) recoverNeuralVoice()
    } catch {
      clip.failed = true
      // A failed clip is never served from the cache; the next request for this text tries again.
      if (clips.get(clip.key) === clip) clips.delete(clip.key)
    } finally {
      wake(clip)
    }
  })()
  return clip
}

/** Waits for a new chunk / the end of the clip, at most `timeoutMs` (resolves false on timeout) or until `stop`. */
function waitForClip(clip: Clip, timeoutMs: number | null, stop: Set<() => void>): Promise<boolean> {
  return new Promise((resolve) => {
    let timer: number | undefined
    const done = (ok: boolean) => {
      if (timer !== undefined) window.clearTimeout(timer)
      clip.waiters.delete(onWake)
      stop.delete(onStop)
      resolve(ok)
    }
    const onWake = () => done(true)
    const onStop = () => done(true)
    clip.waiters.add(onWake)
    stop.add(onStop)
    if (timeoutMs !== null) timer = window.setTimeout(() => done(false), Math.max(0, timeoutMs))
  })
}

/**
 * Start downloading `text` now so it plays instantly later. `pinned` clips (the acknowledgements) are never evicted.
 * Does nothing when the neural voice is off or resting.
 */
export function prefetchNeuralSpeech(text: string, options: { pinned?: boolean } = {}): void {
  if (!isNeuralVoiceEnabled()) {
    probeNeuralVoice(text)
    return
  }
  for (const part of splitTextForTts(text)) startClip(part, Boolean(options.pinned))
}

/** Every part of `text` is fully downloaded: speaking it starts with no network wait. */
export function isNeuralSpeechReady(text: string): boolean {
  if (!isNeuralVoiceEnabled()) return false
  const parts = splitTextForTts(text)
  return parts.length > 0 && parts.every((p) => clips.get(clipKey(p))?.done === true)
}

/** A prefetch that is no longer needed (skipped / replaced question): stop its download. */
export function cancelNeuralPrefetch(text: string): void {
  for (const part of splitTextForTts(text)) {
    const clip = clips.get(clipKey(part))
    if (clip && !clip.pinned && clip.users === 0) evictClip(clip.key)
  }
}

/** The interview ended / the page is closing: abort every download and free the memory. */
export function clearNeuralSpeechCache(options: { keepPinned?: boolean } = {}): void {
  for (const clip of [...clips.values()]) {
    if (options.keepPinned && clip.pinned) continue
    clips.delete(clip.key)
    if (!clip.done) {
      clip.failed = true
      clip.controller.abort()
      wake(clip)
    }
  }
}

/** Number of cached clips (tests / diagnostics). */
export function neuralSpeechCacheSize(): number {
  return clips.size
}

/**
 * Lobby: decide once whether this interview uses the neural voice. Downloads `lines` (the acknowledgements, pinned)
 * one after another; if the first one cannot be fetched within `timeoutMs` the interview uses the device voice, so a
 * broken neural voice never costs dead air during the interview. Resolves the chosen path.
 */
/**
 * The device voice was chosen (the neural voice failed in the lobby): every NEURAL_PROBE_INTERVAL_MS, the next line
 * to prefetch is downloaded in the background. If it arrives, the neural voice is back for the following lines
 * (a probe never plays and never delays anything).
 */
function probeNeuralVoice(text: string): void {
  if (voicePath !== 'device' || !neuralSupported() || Date.now() < nextProbeAt) return
  nextProbeAt = Date.now() + NEURAL_PROBE_INTERVAL_MS
  const [part] = splitTextForTts(text)
  if (part) startClip(part)
}

/** A clip downloaded while on the device voice: the neural voice works again. */
function recoverNeuralVoice(): void {
  voicePath = 'neural'
  restUntil = 0
  for (const line of decisionLines) startClip(line, true)
}

export async function chooseNeuralVoicePath(lines: readonly string[], timeoutMs = 8_000): Promise<NeuralVoicePath> {
  decisionLines = [...lines]
  if (voicePath === 'neural') {
    // Already decided (a retake): just make sure the clips are back in memory.
    for (const line of lines) startClip(line, true)
    return voicePath
  }
  if (voicePath === 'device') {
    if (Date.now() < nextProbeAt) return voicePath
    voicePath = 'unknown'
  } else if (voicePath !== 'unknown') {
    return voicePath
  }
  if (!neuralSupported()) {
    voicePath = 'device'
    return voicePath
  }
  const [first, ...rest] = lines
  if (!first) return voicePath
  const deadline = Date.now() + timeoutMs
  const settle = async (c: Clip) => {
    while (!c.done && !c.failed && Date.now() < deadline) await waitForClip(c, deadline - Date.now(), new Set())
  }
  let clip = startClip(first, true)
  await settle(clip)
  // One quick retry inside the same time budget: a single 503 / dropped request no longer means the device voice.
  if (clip.failed && Date.now() + LOBBY_RETRY_PAUSE_MS < deadline) {
    await new Promise((r) => window.setTimeout(r, LOBBY_RETRY_PAUSE_MS))
    clip = startClip(first, true)
    await settle(clip)
  }
  if (!clip.done) {
    if (!clip.failed) evictClip(clip.key)
    voicePath = 'device'
    nextProbeAt = Date.now() + NEURAL_PROBE_INTERVAL_MS
    return voicePath
  }
  voicePath = 'neural'
  for (const line of rest) {
    const next = startClip(line, true)
    while (!next.done && !next.failed) await waitForClip(next, null, new Set())
  }
  return voicePath
}

// ---------------------------------------------------------------------------------------------------------------
// Playback
// ---------------------------------------------------------------------------------------------------------------

export type NeuralPlayback = {
  /** Stops the audio and the download. Safe to call more than once. */
  cancel: () => void
}

type Callbacks = { onStart?: () => void; onEnd?: () => void }

let active: { cancel: () => void } | null = null
/** The active playback has begun producing sound (neuralSpeechLevel reports only then). */
let activeStarted = false

export function cancelNeuralSpeech(): void {
  active?.cancel()
  active = null
}

/**
 * Speak `text` with the neural voice. Resolves `true` once speech has started (callbacks then report the
 * end), or `false` if it could not start, in which case no callback has fired and nothing is playing.
 */
export async function speakNeural(text: string, callbacks: Callbacks = {}): Promise<boolean> {
  if (!isNeuralVoiceEnabled() || !text.trim()) return false
  cancelNeuralSpeech()
  const parts = splitTextForTts(text)
  if (!parts.length) return false

  const sources = new Set<AudioBufferSourceNode>()
  const stopWaiting = new Set<() => void>()
  const used: Clip[] = []
  let cancelled = false
  let streamDone = false
  let started = false
  let ended = false
  let nextTime = 0

  const ctx = audioContext()
  const out = output(ctx)
  restoreNeuralSpeech()
  let watchdog: number | undefined
  let lastProgressAt = 0
  const clearWatchdog = () => {
    if (watchdog === undefined) return
    window.clearTimeout(watchdog)
    watchdog = undefined
  }
  const release = () => {
    for (const clip of used) {
      clip.users = Math.max(0, clip.users - 1)
      // A clip that never finished downloading (cancelled, stalled) is not kept: it could not be replayed.
      if (!clip.done && !clip.pinned && clip.users === 0) evictClip(clip.key)
    }
    used.length = 0
    for (const stop of [...stopWaiting]) stop()
  }
  const handle: NeuralPlayback = {
    cancel: () => {
      if (cancelled) return
      cancelled = true
      clearWatchdog()
      for (const s of sources) {
        try {
          s.onended = null
          s.stop()
        } catch {
          /* already stopped */
        }
      }
      sources.clear()
      release()
    },
  }
  const finish = () => {
    if (ended || cancelled) return
    ended = true
    clearWatchdog()
    if (active === handle) active = null
    release()
    callbacks.onEnd?.()
  }
  // One timer: scheduled end (nextTime - currentTime) plus margin, or last progress plus margin when nothing is queued.
  const armWatchdog = () => {
    if (!started || cancelled || ended) return
    clearWatchdog()
    const scheduledMs = Math.max(0, (nextTime - ctx.currentTime) * 1000)
    const delay =
      scheduledMs > 0
        ? scheduledMs + SPEECH_WATCHDOG_MARGIN_MS
        : Math.max(0, lastProgressAt + SPEECH_WATCHDOG_MARGIN_MS - Date.now())
    watchdog = window.setTimeout(() => {
      watchdog = undefined
      if (!cancelled && !ended) finish()
    }, delay)
  }
  active = handle
  activeStarted = false

  const maybeFinish = () => {
    if (!cancelled && streamDone && sources.size === 0) finish()
  }

  const schedule = (samples: Float32Array) => {
    if (cancelled || ended) return
    const buffer = ctx.createBuffer(1, samples.length, SAMPLE_RATE)
    buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, 0)
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.connect(out)
    nextTime = Math.max(nextTime, ctx.currentTime + 0.03)
    source.onended = () => {
      sources.delete(source)
      if (!streamDone && sources.size === 0) armWatchdog()
      maybeFinish()
    }
    sources.add(source)
    source.start(nextTime)
    nextTime += buffer.duration
    lastProgressAt = Date.now()
    armWatchdog()
  }

  let pending: Float32Array[] = []
  let pendingSeconds = 0
  const flushPending = () => {
    for (const samples of pending) schedule(samples)
    pending = []
    pendingSeconds = 0
  }
  const beginPlayback = () => {
    started = true
    if (active === handle) activeStarted = true
    flushPending()
    callbacks.onStart?.()
  }

  const firstAudioDeadline = Date.now() + FIRST_AUDIO_TIMEOUT_MS

  try {
    if (ctx.state === 'suspended') await ctx.resume().catch(() => undefined)
    for (let p = 0; p < parts.length; p += 1) {
      if (cancelled || ended) return started
      const clip = startClip(parts[p])
      clip.users += 1
      clip.lastUsed = Date.now()
      used.push(clip)
      // The next part downloads while this one plays.
      if (p + 1 < parts.length) startClip(parts[p + 1])
      let index = 0
      for (;;) {
        if (cancelled || ended) return started
        if (index < clip.chunks.length) {
          const samples = clip.chunks[index]
          index += 1
          lastProgressAt = Date.now()
          if (!started) {
            pending.push(samples)
            pendingSeconds += samples.length / SAMPLE_RATE
            if (pendingSeconds >= PREROLL_SECONDS) beginPlayback()
          } else {
            schedule(samples)
          }
          continue
        }
        if (clip.done) break
        if (clip.failed) throw new Error('tts failed')
        const ok = await waitForClip(clip, started ? null : firstAudioDeadline - Date.now(), stopWaiting)
        if (!ok && !started) throw new Error('tts first audio timeout')
      }
    }
    streamDone = true
    if (!started) {
      // A short sentence can end before the pre-roll fills: play what arrived.
      if (pending.length) beginPlayback()
      else throw new Error('tts empty')
    }
    maybeFinish()
    return true
  } catch {
    if (cancelled) return started
    if (!started) {
      restUntil = Date.now() + REST_AFTER_FAILURE_MS
      if (active === handle) active = null
      handle.cancel()
      return false
    }
    // The connection dropped after speech began: let what was queued finish, then report the end.
    streamDone = true
    maybeFinish()
    return true
  }
}
