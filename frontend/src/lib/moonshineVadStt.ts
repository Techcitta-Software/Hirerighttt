/**
 * Silero VAD (@ricky0123/vad-web) + on-device Moonshine Tiny (Transformers.js WASM).
 */

import { MicVAD } from '@ricky0123/vad-web'
import { moonshineStt } from './moonshineStt'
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
/** Match moonshineStt / Silero VAD output (16 kHz). */
const MIN_VAD_SAMPLES = 4000
/** Normal VAD thresholds (library defaults), and the raised ones used while Ava speaks (echo gate, B3). */
/** No audio frame within this long after start(): the VAD is re-armed. */
export const VAD_FRAME_WATCHDOG_MS = 1_500
const SPEECH_THRESHOLDS = { positiveSpeechThreshold: 0.3, negativeSpeechThreshold: 0.25 }
const AI_SPEAKING_THRESHOLDS = { positiveSpeechThreshold: AI_SPEAKING_SPEECH_PROB, negativeSpeechThreshold: 0.65 }
/** Silero legacy model: 1536 samples per frame at 16 kHz. */
const FRAME_MS = 96

export { VAD_REDEMPTION_MS, lastVoicedAt }

export type MoonshineVadSttHandlers = {
  getStream: () => MediaStream | null
  /** `captureEndedAt` is the time of the segment's last voiced frame (speech-end time minus VAD_REDEMPTION_MS). */
  onSegmentText: (text: string, captureEndedAt?: number) => void
  onSpeechCaptureStart?: () => void
  onSpeechCaptureEnd?: () => void
  onTranscribing?: (active: boolean) => void
  onSpeechStart?: () => void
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
  /** Moonshine failed or returned no text — UI can fall back to keyboard / Web Speech. */
  onTranscriptionMiss?: (reason: string) => void
}

export type MoonshineVadSttController = {
  start: () => Promise<void>
  stop: () => Promise<void>
  dispose: () => Promise<void>
  /** Wait for the in-flight transcribeAudio, or resolve immediately when there is none. Gives up at maxMs. */
  joinTranscript: (maxMs: number) => Promise<void>
  transcribeInFlight: () => boolean
  /** The VAD is inside a speech segment right now (first voiced frame seen, segment not ended). */
  isSpeaking: () => boolean
}

export async function createMoonshineVadSttController(
  handlers: MoonshineVadSttHandlers,
): Promise<MoonshineVadSttController | null> {
  try {
    const inflight = new Set<Promise<void>>()
    const gate = createBargeInGate()
    const echo = createSegmentEchoTracker()
    let aiSpeakingMode = false
    let speaking = false
    let positiveThreshold = SPEECH_THRESHOLDS.positiveSpeechThreshold
    let lastFrameAt = 0
    // Assigned right after MicVAD.new resolves; frames only arrive after start().
    let setThresholds: (update: typeof SPEECH_THRESHOLDS) => void = () => undefined
    const vad = await MicVAD.new({
      startOnLoad: false,
      baseAssetPath: `https://cdn.jsdelivr.net/npm/@ricky0123/vad-web@${VAD_PKG_VERSION}/dist/`,
      onnxWASMBasePath: `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_WASM_VERSION}/dist/`,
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
      ...SPEECH_THRESHOLDS,
      onFrameProcessed: (probs: { isSpeech: number }, frame: Float32Array) => {
        lastFrameAt = Date.now()
        const aiSpeaking = Boolean(handlers.isAiSpeaking())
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
        handlers.onSpeechStart?.()
        handlers.onSpeechCaptureStart?.()
      },
      onVADMisfire: () => {
        speaking = false
        echo.end()
        handlers.onSpeechMisfire?.()
      },
      onSpeechRealStart: () => {
        handlers.onSpeechCaptureStart?.()
      },
      onSpeechEnd: (audio: Float32Array) => {
        speaking = false
        const captureEndedAt = lastVoicedAt(Date.now())
        if (echo.end()) {
          // Only Ava's voice leaking into the mic: never transcribe it into the answer.
          handlers.onTranscribing?.(false)
          handlers.onEchoDropped?.()
          return
        }
        // The candidate made a sound worth noting, even if it is too short to transcribe or comes back empty
        // ("I'm not sure", "skip"): the no-answer clock restarts instead of telling them it heard nothing.
        handlers.onVoiceActivity?.(captureEndedAt)
        // Too short to transcribe: do not keep a promise, and do not leave the phase on "capturing".
        if (!audio?.length || audio.length < MIN_VAD_SAMPLES) {
          handlers.onTranscribing?.(false)
          return
        }
        const work = (async () => {
          handlers.onTranscribing?.(true)
          try {
            const { text } = await moonshineStt.transcribeAudio(audio)
            if (text?.trim()) {
              handlers.onSegmentText(text, captureEndedAt)
            } else {
              handlers.onTranscriptionMiss?.('No speech detected in that segment.')
            }
          } catch (err) {
            const message =
              err instanceof Error ? err.message : 'Voice transcription failed.'
            handlers.onError?.(message)
            handlers.onTranscriptionMiss?.(message)
          } finally {
            handlers.onTranscribing?.(false)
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
    // Frames stopped arriving although the VAD should be listening: pause and start it again.
    const armWatchdog = () => {
      clearTimeout(watchdog)
      const startedAt = Date.now()
      watchdog = setTimeout(() => {
        if (destroyed || !wantListening || lastFrameAt >= startedAt) return
        void enqueue(async () => {
          if (destroyed || !wantListening) return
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
              const timer = window.setTimeout(resolve, remaining)
              Promise.all(current).then(
                () => {
                  window.clearTimeout(timer)
                  resolve()
                },
                () => {
                  window.clearTimeout(timer)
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
