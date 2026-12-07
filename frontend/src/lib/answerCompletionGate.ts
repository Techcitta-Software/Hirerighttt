import { type AdvanceReason, type AnswerTickDecision } from './answerTiming'

export type SttActivityPhase = 'idle' | 'capturing' | 'transcribing'

export type CandidateTurnSignals = {
  transcript: string
  lastSpeechAt: number
  sttPhase: SttActivityPhase
  vadSpeaking?: boolean
  transcribeInFlight?: boolean
  typedDraft?: boolean
}

export type InterviewSpeechKind = 'question' | 'nudge' | 'ack' | null

/**
 * Merges live VAD/STT controller flags with the React phase ref so an active speech segment or
 * in-flight transcription is never treated as idle silence.
 */
export function effectiveAnswerSttPhase(input: {
  sttPhase: SttActivityPhase
  vadSpeaking?: boolean
  transcribeInFlight?: boolean
}): SttActivityPhase {
  if (input.vadSpeaking) return 'capturing'
  if (input.transcribeInFlight) return 'transcribing'
  return input.sttPhase
}

/**
 * True once the candidate has started answering the current question (any spoken words,
 * active VAD capture, in-flight STT, accepted speech timestamp, or typed draft).
 */
export function hasCandidateStartedAnswering(signals: CandidateTurnSignals): boolean {
  if (signals.transcript.trim().length > 0) return true
  if (signals.lastSpeechAt > 0) return true
  if (signals.sttPhase !== 'idle') return true
  if (signals.vadSpeaking || signals.transcribeInFlight) return true
  if (signals.typedDraft) return true
  return false
}

/**
 * Never trigger a no-answer warning or skip after the candidate has started answering
 * (even when only a few opening words or an active speech segment are captured so far).
 */
export function shouldSuppressNoAnswerAdvance(
  decision: AnswerTickDecision,
  signals: CandidateTurnSignals,
): boolean {
  if (decision !== 'nudge' && decision !== 'no-answer-skip') return false
  return hasCandidateStartedAnswering(signals)
}

/**
 * Mid-turn TTS prompts ("continue-nudge", "time-nudge", "nudge") must never play aloud once the
 * candidate has started answering. Unanswered silence still keeps existing prompt behaviour.
 */
export function shouldSpeakMidTurnNudge(
  decision: AnswerTickDecision,
  signals: CandidateTurnSignals,
): boolean {
  if (decision === 'continue-nudge') return false
  if (decision !== 'nudge' && decision !== 'time-nudge') return false
  return !hasCandidateStartedAnswering(signals)
}

/** Whether candidate speech should interrupt Ava immediately (question prompt or silence check-in). */
export function canInterruptSpeechWithCandidate(kind: InterviewSpeechKind): boolean {
  return kind === 'question' || kind === 'nudge'
}

/**
 * True when an automatic `voice-complete` submission should back off because the candidate
 * started speaking again or delivered new words while flushing/joining the final audio.
 */
export function shouldResumeListeningInsteadOfSubmitting(input: {
  reason: AdvanceReason
  timeUp: boolean
  vadSpeaking: boolean
  transcribeInFlight: boolean
  sttPhase: SttActivityPhase
  transcriptBeforeJoin: string
  transcriptAfterJoin: string
}): boolean {
  if (input.reason !== 'voice-complete' || input.timeUp) return false
  if (input.vadSpeaking || input.transcribeInFlight || input.sttPhase !== 'idle') return true
  return input.transcriptAfterJoin.trim() !== input.transcriptBeforeJoin.trim()
}
