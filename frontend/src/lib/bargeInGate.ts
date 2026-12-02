/**
 * Barge-in while Ava speaks, decided per VAD frame (no transcript needed), and the echo gate that keeps Ava's own
 * voice (leaking from laptop speakers past the browser's echo cancellation) from counting as the candidate.
 *
 * While Ava speaks a frame only counts as the candidate when the VAD is confident (AI_SPEAKING_SPEECH_PROB) AND it
 * is clearly louder than the echo level measured during her speech (ECHO_RMS_RATIO x the running echo floor, never
 * below MIN_BARGE_RMS). Sustained candidate speech first ducks her voice (BARGE_IN_DUCK_MS), then stops her
 * (BARGE_IN_STOP_MS). If the "speech" fades before the stop, her volume comes back ('release').
 */

/** Sustained candidate speech over Ava before her voice is lowered. */
export const BARGE_IN_DUCK_MS = 250
/** Sustained candidate speech over Ava before she stops. */
export const BARGE_IN_STOP_MS = 450
/** Quiet this long (no loud frame) resets the count, and un-ducks her if she was not stopped. */
export const BARGE_IN_RELEASE_MS = 200
/** VAD speech probability needed while Ava speaks (the normal threshold is 0.3). */
export const AI_SPEAKING_SPEECH_PROB = 0.8
/** Absolute RMS floor for a frame to count as the candidate while Ava speaks. */
export const MIN_BARGE_RMS = 0.012
/** A candidate frame must be this many times louder than the running echo floor. */
export const ECHO_RMS_RATIO = 2.5
/** Weight of each new frame in the echo-floor running average. */
const ECHO_FLOOR_ALPHA = 0.1

export type BargeInAction = 'duck' | 'stop' | 'release' | null

export type BargeInFrame = {
  /** Silero speech probability for the frame. */
  prob: number
  /** Root-mean-square level of the frame (samples in [-1, 1]). */
  rms: number
  /** Ava is speaking right now. */
  aiSpeaking: boolean
  /** Frame length in ms (96 for Silero legacy at 16 kHz). */
  frameMs: number
}

export function frameRms(frame: ArrayLike<number>): number {
  if (!frame || !frame.length) return 0
  let sum = 0
  for (let i = 0; i < frame.length; i += 1) sum += frame[i] * frame[i]
  return Math.sqrt(sum / frame.length)
}

export type BargeInGate = {
  /** Feed one frame; returns what to do with Ava's voice now (null = nothing). */
  frame: (f: BargeInFrame) => BargeInAction
  /** True when this frame counted as the candidate (loud enough above the echo while Ava speaks). */
  lastFrameWasCandidate: () => boolean
  reset: () => void
}

export function createBargeInGate(): BargeInGate {
  let speechMs = 0
  let quietMs = 0
  let ducked = false
  let stopped = false
  let echoFloor = 0
  let lastCandidate = false

  const reset = () => {
    speechMs = 0
    quietMs = 0
    ducked = false
    stopped = false
    lastCandidate = false
  }

  return {
    reset: () => {
      reset()
      echoFloor = 0
    },
    lastFrameWasCandidate: () => lastCandidate,
    frame: ({ prob, rms, aiSpeaking, frameMs }) => {
      if (!aiSpeaking) {
        const release = ducked && !stopped
        reset()
        return release ? 'release' : null
      }
      const threshold = Math.max(MIN_BARGE_RMS, echoFloor * ECHO_RMS_RATIO)
      const candidate = prob >= AI_SPEAKING_SPEECH_PROB && rms >= threshold
      lastCandidate = candidate
      // The echo floor learns from everything Ava's voice produces until the candidate takes over.
      if (!ducked && !candidate) echoFloor = echoFloor ? echoFloor + (rms - echoFloor) * ECHO_FLOOR_ALPHA : rms
      if (!candidate) {
        quietMs += frameMs
        if (quietMs >= BARGE_IN_RELEASE_MS) {
          speechMs = 0
          if (ducked && !stopped) {
            ducked = false
            return 'release'
          }
          // A 'stop' that did not end Ava's speech (it was ignored during an acknowledgement that runs straight
          // into the next question, or hit the page's barge-in cooldown) must not disable barge-in for the rest of
          // that speech: re-arm after the quiet gap, and let the echo floor learn again.
          if (stopped) {
            ducked = false
            stopped = false
          }
        }
        return null
      }
      quietMs = 0
      speechMs += frameMs
      if (!ducked && speechMs >= BARGE_IN_DUCK_MS) {
        ducked = true
        return speechMs >= BARGE_IN_STOP_MS ? 'stop' : 'duck'
      }
      if (ducked && !stopped && speechMs >= BARGE_IN_STOP_MS) {
        stopped = true
        return 'stop'
      }
      return null
    },
  }
}

/**
 * Per VAD segment: was it only Ava's echo? A segment that began while Ava spoke, never had a frame the gate counted
 * as the candidate, and never had a speech frame after she stopped is dropped before transcription, so her words
 * never land in the answer (B3).
 */
export type SegmentEchoTracker = {
  /** Call for every speech frame (VAD probability above its current threshold). */
  speechFrame: (aiSpeaking: boolean, candidate: boolean) => void
  /** Call when the segment ends (speech end or misfire). Returns true when it was only echo. */
  end: () => boolean
}

export function createSegmentEchoTracker(): SegmentEchoTracker {
  let frames = 0
  let startedDuringAi = false
  let candidateHeard = false
  let speechAfterAi = false
  return {
    speechFrame: (aiSpeaking, candidate) => {
      if (frames === 0) startedDuringAi = aiSpeaking
      frames += 1
      if (!aiSpeaking) speechAfterAi = true
      if (candidate) candidateHeard = true
    },
    end: () => {
      const echoOnly = frames > 0 && startedDuringAi && !candidateHeard && !speechAfterAi
      frames = 0
      startedDuringAi = false
      candidateHeard = false
      speechAfterAi = false
      return echoOnly
    },
  }
}
