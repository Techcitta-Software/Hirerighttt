/**
 * Pure helpers for Ava's on-screen face (InterviewerAvatar): which state she shows for the room's real state,
 * what the status says, how the mouth follows her voice, and when she animates at all. No DOM here, so the
 * mapping is unit-tested on its own.
 */

export type AvatarState = 'idle' | 'speaking' | 'listening' | 'thinking' | 'paused' | 'ended'

/** How much the face moves: everything, nothing but the status ring/label (reduced motion), or frozen (tab hidden). */
export type AvatarMotion = 'full' | 'static' | 'paused'

export type AvatarRoomInput = {
  stage: 'setup' | 'interview' | 'analyzing' | 'results'
  /** Ava's voice is playing (question, nudge or acknowledgement; neural or device voice). */
  aiSpeaking: boolean
  /** The microphone / speech recogniser is listening for the answer. */
  listening: boolean
  sttPhase: 'idle' | 'capturing' | 'transcribing'
  /** The answer is being saved and the next question loaded. */
  advancing: boolean
  /** "Moving on… keep talking to continue": Ava is still listening. */
  endingCountdown: boolean
  interviewBanned: boolean
  micOn: boolean
}

/**
 * Room state -> avatar state. Order matters: an ended interview wins, then Ava's own voice (a nudge or the closing
 * line is still speech), then work between questions, then a muted mic, then listening.
 */
export function avatarStateFromRoom(input: AvatarRoomInput): AvatarState {
  if (input.interviewBanned || input.stage === 'analyzing' || input.stage === 'results') return 'ended'
  if (input.stage === 'setup') return 'idle'
  if (input.aiSpeaking) return 'speaking'
  if (input.advancing || input.sttPhase === 'transcribing') return 'thinking'
  if (!input.micOn) return 'paused'
  if (input.endingCountdown || input.listening || input.sttPhase === 'capturing') return 'listening'
  return 'idle'
}

/** Short visible status next to "Ava · AI interviewer". */
export function avatarStatusLabel(state: AvatarState): string {
  switch (state) {
    case 'speaking':
      return 'Speaking'
    case 'listening':
      return 'Listening'
    case 'thinking':
      return 'Thinking'
    case 'paused':
      return 'Mic muted'
    case 'ended':
      return 'Ended'
    default:
      return 'On call'
  }
}

/**
 * What a screen reader hears. Only the turn changes are announced (the room's call status already narrates the
 * details), so brief "thinking" / idle flickers between turns stay silent.
 */
export function avatarAnnouncement(state: AvatarState, name = 'Ava'): string {
  switch (state) {
    case 'speaking':
      return `${name} is speaking`
    case 'listening':
      return `${name} is listening`
    case 'ended':
      return 'The interview has ended'
    default:
      return ''
  }
}

export function avatarMotion(prefersReducedMotion: boolean, documentHidden: boolean): AvatarMotion {
  if (prefersReducedMotion) return 'static'
  if (documentHidden) return 'paused'
  return 'full'
}

/** The analyser loop runs only while Ava is speaking with the face fully animated. */
export function shouldReadVoiceLevel(state: AvatarState, motion: AvatarMotion): boolean {
  return state === 'speaking' && motion === 'full'
}

/** Below this RMS the voice is treated as silence (breaths, the tail of a word). */
export const MOUTH_NOISE_FLOOR = 0.012
/** RMS at which the mouth is fully open (speech peaks around 0.15-0.3). */
export const MOUTH_FULL_RMS = 0.16

/**
 * Voice level (RMS) -> mouth opening 0..1, smoothed against the previous value: opens fast (attack) and closes a
 * little slower (release) so syllables read as speech instead of flicker.
 */
export function mouthOpenFromLevel(rms: number, previous: number): number {
  const level = Number.isFinite(rms) ? rms : 0
  const gated = Math.max(0, level - MOUTH_NOISE_FLOOR) / (MOUTH_FULL_RMS - MOUTH_NOISE_FLOOR)
  // A soft curve: quiet speech still moves the lips visibly, loud speech does not gape.
  const target = Math.min(1, Math.sqrt(Math.min(1, gated)))
  const rate = target > previous ? 0.6 : 0.28
  const next = previous + (target - previous) * rate
  return next < 0.02 ? 0 : Math.min(1, next)
}

/**
 * The slow "emphasis" behind the voice (0..1): a low-passed mouth opening (~0.4 s), so the portrait leans with the
 * phrasing of her speech instead of pumping on every syllable (no fake lip sync on the photo).
 */
export function emphasisFromOpen(open: number, previous: number): number {
  const target = Number.isFinite(open) ? Math.max(0, Math.min(1, open)) : 0
  const rate = target > previous ? 0.09 : 0.05
  const next = previous + (target - previous) * rate
  return next < 0.005 ? 0 : Math.min(1, next)
}

/** A slow side-to-side weave (-1..1) for the speaking lean: two incommensurate sines, so it never visibly loops. */
export function speakingWeave(nowMs: number): number {
  const t = nowMs / 1000
  return 0.65 * Math.sin(t * 0.83) + 0.35 * Math.sin(t * 2.17 + 1.3)
}

export type SpeechSimulator = {
  /** A voice-like level (RMS units, 0..~0.22) for this moment; call with increasing timestamps. */
  level(nowMs: number): number
}

/**
 * For the device voice (no audio graph to read): a natural speaking rhythm instead of a fixed loop. Phrases of
 * 0.9-2.6 s separated by short pauses; inside a phrase, syllables of 140-260 ms with varied stress.
 */
export function createSpeechSimulator(random: () => number = Math.random): SpeechSimulator {
  let phraseEnd = -1
  let pauseEnd = -1
  let sylStart = 0
  let sylLen = 200
  let sylPeak = 0.1
  const newSyllable = (now: number) => {
    sylStart = now
    sylLen = 140 + random() * 120
    // Most syllables are light; every few is stressed.
    sylPeak = random() < 0.25 ? 0.15 + random() * 0.07 : 0.05 + random() * 0.08
  }
  return {
    level(now: number) {
      if (phraseEnd < 0) {
        phraseEnd = now + 900 + random() * 1_700
        newSyllable(now)
      }
      if (now < pauseEnd) return 0
      if (now >= phraseEnd) {
        // Breath between phrases, then the next phrase.
        pauseEnd = now + 180 + random() * 340
        phraseEnd = pauseEnd + 900 + random() * 1_700
        newSyllable(pauseEnd)
        return 0
      }
      if (now - sylStart >= sylLen) newSyllable(now)
      const phase = Math.max(0, Math.min(1, (now - sylStart) / sylLen))
      return sylPeak * Math.pow(Math.sin(Math.PI * phase), 1.5)
    },
  }
}

/** Natural blink spacing: 2.5-6.5 s, occasionally a quick double blink. */
export function nextBlinkDelayMs(random: () => number = Math.random): number {
  return 2_500 + Math.floor(random() * 4_000)
}

/** Total duration of one asymmetric organic eyelid blink in milliseconds. */
export const BLINK_DURATION_MS = 185

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0
  return value <= 0 ? 0 : value >= 1 ? 1 : value
}

function clampRange(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return value <= min ? min : value >= max ? max : value
}

/**
 * Asymmetric natural blink envelope (0..1 closure): fast 65 ms downward close, 25 ms closed dwell,
 * and gentle 95 ms opening recovery.
 */
export function blinkEnvelope(elapsedMs: number): number {
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0 || elapsedMs >= BLINK_DURATION_MS) return 0
  if (elapsedMs < 65) return 1 - Math.pow(1 - elapsedMs / 65, 2.2)
  if (elapsedMs <= 90) return 1
  return Math.pow(1 - (elapsedMs - 90) / 95, 1.6)
}

export type AvaPose = { open: number; emph: number; wide: number; round: number; blink: number }

export const REST_AVA_POSE: AvaPose = { open: 0, emph: 0, wide: 0, round: 0, blink: 0 }

export type VisemeTarget = { open: number; wide: number; round: number }

/**
 * Synthesizes soft alternating horizontal viseme targets (`wide` / `round`) gated by syllable energy
 * when fallback/device voice provides only RMS loudness without `onboundary` events.
 */
export function simulatedVisemeFromLevel(
  rms: number,
  nowMs: number,
): { rms: number; open: number; wide: number; round: number } {
  const safeRms = Number.isFinite(rms) && rms > 0 ? rms : 0
  const safeNow = Number.isFinite(nowMs) ? nowMs : 0
  const gated = Math.max(0, safeRms - MOUTH_NOISE_FLOOR) / (MOUTH_FULL_RMS - MOUTH_NOISE_FLOOR)
  const open = clamp01(Math.sqrt(Math.min(1, gated)))
  if (open <= 0) return { rms: safeRms, open: 0, wide: 0, round: 0 }
  const t = safeNow / 1000
  const osc = 0.58 * Math.sin(t * 3.9 + 0.4) + 0.42 * Math.sin(t * 2.17 + 1.3 + 0.4 * speakingWeave(safeNow))
  const wideMix = clamp01(0.5 + 0.62 * osc)
  const roundMix = clamp01(0.5 - 0.62 * osc)
  return {
    rms: safeRms,
    open,
    wide: clampRange(open * (0.1 + 0.38 * wideMix), 0, 0.48),
    round: clampRange(open * (0.1 + 0.34 * roundMix), 0, 0.44),
  }
}

/**
 * Combines live RMS sensitivity and formant/phoneme jaw opening into a clamped `VisemeTarget`.
 */
export function visemeTargetFromMetrics(metrics: {
  rms: number
  open: number
  wide: number
  round: number
}): VisemeTarget {
  const rms = Number.isFinite(metrics.rms) ? metrics.rms : 0
  const rmsOpen = rms < 0.01 ? 0 : Math.min(1, Math.sqrt((rms - 0.01) / 0.15))
  const metricOpen = clamp01(metrics.open)
  return {
    open: clamp01(Math.max(rmsOpen * 0.85, 0.45 * rmsOpen + 0.55 * metricOpen)),
    wide: clamp01(metrics.wide),
    round: clamp01(metrics.round),
  }
}

function stepVisemeChannel(prev: number, target: number, attack: number, release: number, dt: number): number {
  const p = clamp01(prev)
  const t = clamp01(target)
  const rate = t > p ? attack : release
  const alpha = 1 - Math.pow(1 - rate, dt)
  const next = clamp01(p + (t - p) * alpha)
  return next < 0.004 ? 0 : next
}

/**
 * Frame-rate-independent exponential smoothing for multi-parameter viseme animation, snapping tiny
 * residual tails (`< 0.004`) cleanly to `0`.
 */
export function smoothVisemeState(
  target: VisemeTarget,
  prev: Omit<AvaPose, 'blink'>,
  dtMs: number,
): Omit<AvaPose, 'blink'> {
  const dt = (Number.isFinite(dtMs) ? clampRange(dtMs, 1, 80) : 16.6667) / 16.6667
  const open = stepVisemeChannel(prev.open, target.open, 0.52, 0.26, dt)
  const emphTarget = open > 0.45 ? (open - 0.45) / 0.55 : 0
  return {
    open,
    emph: stepVisemeChannel(prev.emph, emphTarget, 0.24, 0.14, dt),
    wide: stepVisemeChannel(prev.wide, target.wide, 0.36, 0.2, dt),
    round: stepVisemeChannel(prev.round, target.round, 0.36, 0.2, dt),
  }
}
