/**
 * Silero VAD (@ricky0123/vad-web) + on-device Moonshine Tiny (Transformers.js WASM).
 */

import { MicVAD } from '@ricky0123/vad-web'
import { moonshineStt } from './moonshineStt'
import {
  GeminiSttUnavailableError,
  isGeminiSttEnabled,
  transcribeWithGemini,
  type GeminiSttContext,
} from './geminiStt'
import { VAD_REDEMPTION_MS, lastVoicedAt } from './answerTiming'
import {
  AI_SPEAKING_SPEECH_PROB,
  createBargeInGate,
  createSegmentEchoTracker,
  frameRms,
  type BargeInAction,
} from './bargeInGate'

const VAD_PKG_VERSION = '0.0.31'
const ORT_WASM_VERSION = '1.30.0'
/** Match moonshineStt / Silero VAD output (16 kHz); ~300 ms minimum voiced speech. */
const MIN_VAD_SAMPLES = 4800
/** Minimum RMS and peak energy to treat a VAD segment as real speech (blocks fan hum and clicks). */
const MIN_SPEECH_RMS = 0.0045
const MIN_SPEECH_PEAK = 0.015
/** Keep the echo guard briefly active right after TTS stops to absorb laptop speaker reverberation. */
const POST_TTS_ECHO_GUARD_MS = 350
/** Padding preserved around trimmed audible edges (~160 ms at 16 kHz). */
const TRIM_EDGE_PAD_SAMPLES = 2560
const TRIM_SAMPLE_THRESHOLD = 0.004
/** Split extra-long monologues into <=45 s WAV chunks (~1.44 MB each) for reliable upload. */
const MAX_GEMINI_CHUNK_SAMPLES = 45 * 16_000
/** Tuned Silero VAD thresholds: filter room hum/sighs at rest, and stricter thresholds while Ava speaks. */
/** No audio frame within this long after start(): the VAD is re-armed. */
export const VAD_FRAME_WATCHDOG_MS = 1_500
const SPEECH_THRESHOLDS = { positiveSpeechThreshold: 0.55, negativeSpeechThreshold: 0.35 }
const AI_SPEAKING_THRESHOLDS = { positiveSpeechThreshold: AI_SPEAKING_SPEECH_PROB, negativeSpeechThreshold: 0.65 }
/** Silero legacy model: 1536 samples per frame at 16 kHz. */
const FRAME_MS = 96

export { VAD_REDEMPTION_MS, lastVoicedAt }

export function hasAudibleSpeech(audio: Float32Array): boolean {
  if (!audio?.length || audio.length < MIN_VAD_SAMPLES) return false
  let sumSq = 0
  let peak = 0
  for (let i = 0; i < audio.length; i += 1) {
    const s = audio[i]
    const abs = s < 0 ? -s : s
    if (abs > peak) peak = abs
    sumSq += s * s
  }
  const rms = Math.sqrt(sumSq / audio.length)
  return rms >= MIN_SPEECH_RMS && peak >= MIN_SPEECH_PEAK
}

/** Trim long leading/trailing silence padding before uploading WAV audio so Gemini processes less dead air. */
export function trimSilentEdges(audio: Float32Array): Float32Array {
  if (!audio?.length || audio.length <= MIN_VAD_SAMPLES) return audio
  let first = -1
  let last = -1
  for (let i = 0; i < audio.length; i += 1) {
    const abs = audio[i] < 0 ? -audio[i] : audio[i]
    if (abs >= TRIM_SAMPLE_THRESHOLD) {
      first = i
      break
    }
  }
  if (first < 0) return audio
  for (let i = audio.length - 1; i >= first; i -= 1) {
    const abs = audio[i] < 0 ? -audio[i] : audio[i]
    if (abs >= TRIM_SAMPLE_THRESHOLD) {
      last = i
      break
    }
  }
  const start = Math.max(0, first - TRIM_EDGE_PAD_SAMPLES)
  const end = Math.min(audio.length, last + 1 + TRIM_EDGE_PAD_SAMPLES)
  if (end - start < MIN_VAD_SAMPLES) return audio
  if (start === 0 && end === audio.length) return audio
  return audio.subarray(start, end)
}

export type MoonshineVadSttHandlers = {
  getStream: () => MediaStream | null
  /** Optional unlocked AudioContext (from a user gesture) so MicVAD never starts suspended. */
  getAudioContext?: () => AudioContext | undefined
  /** `captureEndedAt` is the segment's last voiced time; `captureStartedAt` matches `onSpeechStart(startedAt)`. */
  onSegmentText: (text: string, captureEndedAt?: number, captureStartedAt?: number) => void
  onSpeechCaptureStart?: () => void
  onSpeechCaptureEnd?: () => void
  onTranscribing?: (active: boolean) => void
  onSpeechStart?: (startedAt?: number) => void
  /** A speech segment ended that was not the interviewer's echo (whether or not it transcribes to text). */
  onVoiceActivity?: (endedAt: number) => void
  /** The VAD's first voiced frame turned out to be noise (shorter than minSpeechMs). */
  onSpeechMisfire?: () => void
  /** Used for the echo gate: while true, the VAD needs louder, more certain speech and drops echo-only segments. */
  isAiSpeaking: () => boolean
  /** Candidate speech over Ava: 'duck' her voice, 'stop' her, or 'release' (it faded; restore her volume). */
  onBargeIn?: (action: Exclude<BargeInAction, null>) => void
  /** A segment that was only Ava's own voice was dropped (not transcribed). */
  onEchoDropped?: () => void
  onError?: (message: string) => void
  /** STT failed or returned no text — UI can fall back to keyboard / Web Speech. */
  onTranscriptionMiss?: (reason: string) => void
  /** Prefer Gemini server STT in the same environment as TTS when available. */
  preferGeminiStt?: () => boolean
  /** Local Moonshine WASM is ready as a fallback when Gemini STT is unavailable. */
  allowLocalSttFallback?: () => boolean
  /** Current interview context (role, question, skills) for accurate technical transcription. */
  getTranscriptionContext?: () => GeminiSttContext | undefined
  onTranscriptionProvider?: (provider: 'gemini' | 'deepgram' | 'moonshine') => void
}

export type MoonshineVadSttController = {
  start: () => Promise<void>
  stop: () => Promise<void>
  /** Flush any in-progress VAD speech segment (via submitUserSpeechOnPause) before submitting an answer. */
  flush: () => Promise<void>
  dispose: () => Promise<void>
  /** Wait for the in-flight transcribeAudio, or resolve immediately when there is none. Gives up at maxMs. */
  joinTranscript: (maxMs: number) => Promise<void>
  transcribeInFlight: () => boolean
  /** The VAD is inside a speech segment right now (first voiced frame seen, segment not ended). */
  isSpeaking: () => boolean
}

async function transcribeWithGeminiChunks(
  audio: Float32Array,
  context: GeminiSttContext | undefined,
): Promise<{ text: string; provider: 'gemini' | 'deepgram' }> {
  if (audio.length <= MAX_GEMINI_CHUNK_SAMPLES) {
    const res = await transcribeWithGemini(audio, context)
    return { text: res.text, provider: res.provider }
  }
  const parts: string[] = []
  let resolvedProvider: 'gemini' | 'deepgram' = 'gemini'
  for (let offset = 0; offset < audio.length; offset += MAX_GEMINI_CHUNK_SAMPLES) {
    const slice = audio.subarray(offset, Math.min(audio.length, offset + MAX_GEMINI_CHUNK_SAMPLES))
    if (slice.length < MIN_VAD_SAMPLES && parts.length > 0) break
    const res = await transcribeWithGemini(slice, context)
    resolvedProvider = res.provider
    if (res.text.trim()) parts.push(res.text.trim())
  }
  return { text: parts.join(' ').replace(/\s+/g, ' ').trim(), provider: resolvedProvider }
}

export async function createMoonshineVadSttController(
  handlers: MoonshineVadSttHandlers,
): Promise<MoonshineVadSttController | null> {
  try {
    const inflight = new Set<Promise<void>>()
    let transcribingCount = 0
    const gate = createBargeInGate()
    const echo = createSegmentEchoTracker()
    let aiSpeakingMode = false
    let prevAiSpeaking = false
    let aiQuietHoldUntil = 0
    let speaking = false
    let positiveThreshold = SPEECH_THRESHOLDS.positiveSpeechThreshold
    let lastFrameAt = 0
    let activeSegmentStartedAt = 0
    // Assigned right after MicVAD.new resolves; frames only arrive after start().
    let setThresholds: (update: typeof SPEECH_THRESHOLDS) => void = () => undefined
    const providedAudioContext = handlers.getAudioContext?.()

    const localReady = () => handlers.allowLocalSttFallback?.() || moonshineStt.getState().status === 'ready'

    const transcribeSegment = async (audio: Float32Array): Promise<string> => {
      if (handlers.preferGeminiStt?.()) {
        if (isGeminiSttEnabled()) {
          try {
            const { text, provider } = await transcribeWithGeminiChunks(audio, handlers.getTranscriptionContext?.())
            handlers.onTranscriptionProvider?.(provider)
            return text
          } catch (err) {
            if (err instanceof GeminiSttUnavailableError && localReady()) {
              const local = await moonshineStt.transcribeAudio(audio)
              handlers.onTranscriptionProvider?.('moonshine')
              return local.text
            }
            throw err
          }
        }
        // Gemini STT is resting briefly (503/429 cooldown): use local WASM only if already warm so we don't block 90 s.
        if (!localReady()) {
          throw new GeminiSttUnavailableError('Voice transcription is temporarily busy — retrying shortly.')
        }
      }
      const { text } = await moonshineStt.transcribeAudio(audio)
      handlers.onTranscriptionProvider?.('moonshine')
      return text
    }

    const vad = await MicVAD.new({
      startOnLoad: false,
      baseAssetPath: `https://cdn.jsdelivr.net/npm/@ricky0123/vad-web@${VAD_PKG_VERSION}/dist/`,
      onnxWASMBasePath: `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_WASM_VERSION}/dist/`,
      ...(providedAudioContext ? { audioContext: providedAudioContext } : {}),
      getStream: async () => {
        const stream = handlers.getStream()
        if (!stream?.getAudioTracks().some((t) => t.readyState === 'live')) {
          throw new Error('Microphone stream is not ready.')
        }
        return stream
      },
      pauseStream: async () => undefined,
      resumeStream: async (stream: MediaStream) => stream,
      redemptionMs: VAD_REDEMPTION_MS,
      submitUserSpeechOnPause: true,
      ...SPEECH_THRESHOLDS,
      onFrameProcessed: (probs: { isSpeech: number }, frame: Float32Array) => {
        const now = Date.now()
        lastFrameAt = now
        const rawAiSpeaking = Boolean(handlers.isAiSpeaking())
        if (prevAiSpeaking && !rawAiSpeaking) {
          aiQuietHoldUntil = now + POST_TTS_ECHO_GUARD_MS
        }
        prevAiSpeaking = rawAiSpeaking
        const aiSpeaking = rawAiSpeaking || now < aiQuietHoldUntil
        if (aiSpeaking !== aiSpeakingMode) {
          aiSpeakingMode = aiSpeaking
          const next = aiSpeaking ? AI_SPEAKING_THRESHOLDS : SPEECH_THRESHOLDS
          positiveThreshold = next.positiveSpeechThreshold
          setThresholds(next)
        }
        const prob = probs?.isSpeech ?? 0
        const action = gate.frame({ prob, rms: frameRms(frame), aiSpeaking, frameMs: FRAME_MS })
        if (prob >= positiveThreshold) echo.speechFrame(aiSpeaking, gate.lastFrameWasCandidate())
        if (action) handlers.onBargeIn?.(action)
      },
      onSpeechStart: () => {
        // The first voiced frame (~0.1 s): the answer loop treats the candidate as speaking from here, so a
        // "Moving on…" countdown is cancelled at once. A misfire puts the phase back.
        speaking = true
        const startedAt = Date.now()
        if (!activeSegmentStartedAt) activeSegmentStartedAt = startedAt
        handlers.onSpeechStart?.(startedAt)
        handlers.onSpeechCaptureStart?.()
      },
      onVADMisfire: () => {
        speaking = false
        activeSegmentStartedAt = 0
        echo.end()
        handlers.onSpeechMisfire?.()
      },
      onSpeechRealStart: () => {
        handlers.onSpeechCaptureStart?.()
      },
      onSpeechEnd: (audio: Float32Array) => {
        speaking = false
        const captureEndedAt = lastVoicedAt(Date.now())
        const segmentStartedAt = activeSegmentStartedAt || captureEndedAt
        activeSegmentStartedAt = 0
        if (echo.end()) {
          // Only Ava's voice leaking into the mic: never transcribe it into the answer.
          if (transcribingCount === 0) handlers.onTranscribing?.(false)
          handlers.onEchoDropped?.()
          return
        }
        // Skip silent or sub-floor hum segments before calling STT or resetting silence timers.
        if (!hasAudibleSpeech(audio)) {
          if (transcribingCount === 0) handlers.onTranscribing?.(false)
          return
        }
        const speechAudio = trimSilentEdges(audio)
        // The candidate made audible sound worth noting, even if it transcribes empty: reset no-answer clock.
        handlers.onVoiceActivity?.(captureEndedAt)
        const work = (async () => {
          transcribingCount += 1
          if (transcribingCount === 1) handlers.onTranscribing?.(true)
          try {
            const text = await transcribeSegment(speechAudio)
            if (text?.trim()) {
              handlers.onSegmentText(text, captureEndedAt, segmentStartedAt)
            } else {
              handlers.onTranscriptionMiss?.('No speech detected in that segment.')
            }
          } catch (err) {
            const message =
              err instanceof Error ? err.message : 'Voice transcription failed.'
            handlers.onError?.(message)
            handlers.onTranscriptionMiss?.(message)
          } finally {
            transcribingCount = Math.max(0, transcribingCount - 1)
            if (transcribingCount === 0) handlers.onTranscribing?.(false)
          }
        })()
        // pause/stop must not abort, drop, or skip a transcription that has already started.
        inflight.add(work)
        void work.finally(() => {
          inflight.delete(work)
        })
      },
    })

    setThresholds = (update) => {
      try {
        vad.setOptions(update)
      } catch {
        // a build without setOptions keeps the default thresholds
      }
    }
    let destroyed = false
    // start/stop are serialised. vad-web's pause() finishes asynchronously: a start() that ran in between was undone
    // by the late pause, leaving the VAD "listening" with its frame processor off, so every later start() was a
    // no-op and the microphone stayed deaf (after a failed save, Retry, or a failed next-question load).
    let chain: Promise<unknown> = Promise.resolve()
    const enqueue = <T,>(fn: () => Promise<T>): Promise<T> => {
      const run = chain.then(fn, fn)
      chain = run.catch(() => undefined)
      return run
    }
    let wantListening = false
    let watchdog: ReturnType<typeof setTimeout> | undefined
    const ensureAudioRunning = async () => {
      const ctx = providedAudioContext ?? handlers.getAudioContext?.()
      if (ctx && ctx.state === 'suspended') {
        await ctx.resume().catch(() => undefined)
      }
    }
    // Frames stopped arriving although the VAD should be listening: pause and start it again.
    const armWatchdog = () => {
      clearTimeout(watchdog)
      const startedAt = Date.now()
      watchdog = setTimeout(() => {
        if (destroyed || !wantListening || lastFrameAt >= startedAt) return
        void enqueue(async () => {
          if (destroyed || !wantListening) return
          await ensureAudioRunning()
          try {
            await vad.pause()
          } catch {
            // already paused
          }
          await vad.start()
          armWatchdog()
        }).catch(() => undefined)
      }, VAD_FRAME_WATCHDOG_MS)
    }
    return {
      start: () =>
        enqueue(async () => {
          wantListening = true
          await ensureAudioRunning()
          await vad.start()
          armWatchdog()
        }),
      joinTranscript: (maxMs: number) => {
        const deadline = Date.now() + Math.max(0, maxMs)
        const wait = async () => {
          while (inflight.size > 0 && Date.now() < deadline) {
            const current = [...inflight]
            const remaining = deadline - Date.now()
            if (remaining <= 0) break
            await new Promise<void>((resolve) => {
              const timer = setTimeout(resolve, remaining)
              Promise.all(current).then(
                () => {
                  clearTimeout(timer)
                  resolve()
                },
                () => {
                  clearTimeout(timer)
                  resolve()
                },
              )
            })
          }
        }
        return wait()
      },
      transcribeInFlight: () => inflight.size > 0,
      isSpeaking: () => speaking,
      flush: () =>
        enqueue(async () => {
          if (destroyed || !speaking) return
          wantListening = false
          clearTimeout(watchdog)
          try {
            speaking = false
            gate.reset()
            await vad.pause()
          } catch {
            // already paused or torn down
          }
        }),
      // pause/destroy throw "MicVAD has null stream, audio context, or processor adapter" when the stream or audio
      // context is already gone (leaving the room). Nothing is left to stop then, so swallow it.
      // stop does not abort or forget an in-flight transcribeAudio promise.
      stop: () =>
        enqueue(async () => {
          wantListening = false
          clearTimeout(watchdog)
          if (destroyed) return
          try {
            speaking = false
            // A segment cut off by the pause never reaches onSpeechEnd: forget its echo / barge-in state so it
            // cannot decide whether the next segment (after the mic reopens) was "only Ava".
            echo.end()
            gate.reset()
            await vad.pause()
          } catch {
            // already torn down
          }
        }),
      dispose: async () => {
        if (destroyed) return
        destroyed = true
        wantListening = false
        clearTimeout(watchdog)
        try {
          await vad.destroy()
        } catch {
          // already torn down
        }
      },
    }
  } catch (err) {
    handlers.onError?.(
      err instanceof Error ? err.message : 'Silero VAD failed to initialize.',
    )
    return null
  }
}

export function moonshineVadSttHint(): string {
  return 'Voice answers — pause when you finish speaking to move on.'
}
