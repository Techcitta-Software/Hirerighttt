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
export function avatarAnnouncement(state: AvatarState): string {
  switch (state) {
    case 'speaking':
      return 'Ava is speaking'
    case 'listening':
      return 'Ava is listening'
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

/** Natural blink spacing: 2.5-6.5 s, occasionally a quick double blink. */
export function nextBlinkDelayMs(random: () => number = Math.random): number {
  return 2_500 + Math.floor(random() * 4_000)
}
