import { describe, expect, it } from 'vitest'
import {
  canInterruptSpeechWithCandidate,
  effectiveAnswerSttPhase,
  hasCandidateStartedAnswering,
  shouldResumeListeningInsteadOfSubmitting,
  shouldSpeakMidTurnNudge,
  shouldSuppressNoAnswerAdvance,
} from './answerCompletionGate'
import { SILENCE_NUDGE_MS, decideAnswerTick } from './answerTiming'

describe('answerCompletionGate', () => {
  it('merges live VAD and in-flight STT state into effectiveSttPhase', () => {
    expect(effectiveAnswerSttPhase({ sttPhase: 'idle', vadSpeaking: true, transcribeInFlight: false })).toBe('capturing')
    expect(effectiveAnswerSttPhase({ sttPhase: 'idle', vadSpeaking: false, transcribeInFlight: true })).toBe(
      'transcribing',
    )
    expect(effectiveAnswerSttPhase({ sttPhase: 'capturing', vadSpeaking: false, transcribeInFlight: true })).toBe(
      'transcribing',
    )
    expect(effectiveAnswerSttPhase({ sttPhase: 'idle', vadSpeaking: false, transcribeInFlight: false })).toBe('idle')
  })

  it('prevents no-answer nudge and skip as soon as the user starts speaking (even short/partial speech)', () => {
    const t0 = 10_000
    // Candidate spoke 4 opening words (< MIN_ANSWER_WORDS) and paused to think for > 20 s
    const signals = {
      transcript: 'Sure, at my last',
      lastSpeechAt: t0 + 1_000,
      sttPhase: 'idle' as const,
      vadSpeaking: false,
      transcribeInFlight: false,
    }
    const decision = decideAnswerTick({
      now: t0 + SILENCE_NUDGE_MS + 5_000,
      transcript: signals.transcript,
      sttPhase: signals.sttPhase,
      lastSpeechAt: signals.lastSpeechAt,
      answerWindowStartedAt: t0,
      nudged: false,
    })

    expect(hasCandidateStartedAnswering(signals)).toBe(true)
    expect(shouldSuppressNoAnswerAdvance(decision, signals)).toBe(true)
    expect(shouldSuppressNoAnswerAdvance('no-answer-skip', signals)).toBe(true)
    expect(shouldSpeakMidTurnNudge(decision, signals)).toBe(false)
  })

  it('prevents no-answer skip while VAD is actively capturing before words arrive', () => {
    const signals = {
      transcript: '',
      lastSpeechAt: 0,
      sttPhase: 'capturing' as const,
      vadSpeaking: true,
      transcribeInFlight: false,
    }

    expect(hasCandidateStartedAnswering(signals)).toBe(true)
    expect(shouldSuppressNoAnswerAdvance('nudge', signals)).toBe(true)
    expect(shouldSuppressNoAnswerAdvance('no-answer-skip', signals)).toBe(true)
  })

  it('keeps existing unanswered silence prompts when the candidate has not started answering yet', () => {
    const silenceSignals = {
      transcript: '',
      lastSpeechAt: 0,
      sttPhase: 'idle' as const,
      vadSpeaking: false,
      transcribeInFlight: false,
      typedDraft: false,
    }

    expect(hasCandidateStartedAnswering(silenceSignals)).toBe(false)
    expect(shouldSuppressNoAnswerAdvance('nudge', silenceSignals)).toBe(false)
    expect(shouldSuppressNoAnswerAdvance('no-answer-skip', silenceSignals)).toBe(false)
    expect(shouldSpeakMidTurnNudge('nudge', silenceSignals)).toBe(true)
    expect(shouldSpeakMidTurnNudge('time-nudge', silenceSignals)).toBe(true)
  })

  it('never speaks continue-nudge or time-nudge TTS in between once the candidate started answering', () => {
    const activeSignals = {
      transcript: 'I architected a distributed queue for payment webhooks and',
      lastSpeechAt: 20_000,
      sttPhase: 'idle' as const,
    }

    expect(shouldSpeakMidTurnNudge('continue-nudge', activeSignals)).toBe(false)
    expect(shouldSpeakMidTurnNudge('time-nudge', activeSignals)).toBe(false)
  })

  it('allows candidate speech to interrupt silence check-ins as well as question prompts', () => {
    expect(canInterruptSpeechWithCandidate('question')).toBe(true)
    expect(canInterruptSpeechWithCandidate('nudge')).toBe(true)
    expect(canInterruptSpeechWithCandidate('ack')).toBe(false)
    expect(canInterruptSpeechWithCandidate(null)).toBe(false)
  })

  it('aborts automatic voice-complete submission if the candidate started speaking again during flush/join', () => {
    expect(
      shouldResumeListeningInsteadOfSubmitting({
        reason: 'voice-complete',
        timeUp: false,
        vadSpeaking: true,
        transcribeInFlight: false,
        sttPhase: 'idle',
        transcriptBeforeJoin: 'I worked on microservices with Docker.',
        transcriptAfterJoin: 'I worked on microservices with Docker.',
      }),
    ).toBe(true)

    expect(
      shouldResumeListeningInsteadOfSubmitting({
        reason: 'voice-complete',
        timeUp: false,
        vadSpeaking: false,
        transcribeInFlight: false,
        sttPhase: 'idle',
        transcriptBeforeJoin: 'I worked on microservices with Docker.',
        transcriptAfterJoin: 'I worked on microservices with Docker. Actually one more thing',
      }),
    ).toBe(true)

    // True idle completion proceeds to save and ack -> next question
    expect(
      shouldResumeListeningInsteadOfSubmitting({
        reason: 'voice-complete',
        timeUp: false,
        vadSpeaking: false,
        transcribeInFlight: false,
        sttPhase: 'idle',
        transcriptBeforeJoin: 'I worked on microservices with Docker and Kubernetes in production.',
        transcriptAfterJoin: 'I worked on microservices with Docker and Kubernetes in production.',
      }),
    ).toBe(false)

    // Explicit Submit click or time-up never stalls on post-flush check
    expect(
      shouldResumeListeningInsteadOfSubmitting({
        reason: 'submit',
        timeUp: false,
        vadSpeaking: true,
        transcribeInFlight: false,
        sttPhase: 'capturing',
        transcriptBeforeJoin: 'Draft',
        transcriptAfterJoin: 'Draft updated',
      }),
    ).toBe(false)
    expect(
      shouldResumeListeningInsteadOfSubmitting({
        reason: 'voice-complete',
        timeUp: true,
        vadSpeaking: true,
        transcribeInFlight: false,
        sttPhase: 'capturing',
        transcriptBeforeJoin: 'Draft',
        transcriptAfterJoin: 'Draft',
      }),
    ).toBe(false)
  })
})
