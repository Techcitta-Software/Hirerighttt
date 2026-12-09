import { describe, expect, it } from 'vitest'
import { lastVoicedAt, VAD_REDEMPTION_MS } from './answerTiming'
import {
  ENDING_COUNTDOWN_MS,
  SPEECH_SETTLE_MS,
  UNFINISHED_SILENCE_MS,
  answerTickWakeAt,
  looksUnfinished,
  answerClockRunning,
  answerDoneCommand,
  decideAnswerTick,
  effectiveLastSpeechAt,
  isClosingQuestionAt,
  isEndInterviewRequest,
  silenceAdvanceMs,
  stripAnswerDoneCommand,
  stripEchoOfQuestion,
} from './answerTiming'

const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ')

// Timing changed (approved latency plan, step 1): the silence is now measured from the real last word (the VAD's
// own 0.7 s end-of-speech wait is subtracted from lastSpeechAt instead of being added on top), so the thresholds
// are the real pause a candidate makes: 2.2 / 1.6 / 1.2 s instead of 4.5 / 3 / 2 s (+1.4 s VAD, counted twice).
describe('silence before moving on (scales with the answer)', () => {
  // Lengthened after testing: a 4 s thinking pause after 13 words used to end the answer.
  it('waits 3 s under 25 words (the candidate may still be thinking)', () => {
    expect(silenceAdvanceMs(words(8))).toBe(3000)
    expect(silenceAdvanceMs(words(24))).toBe(3000)
  })
  it('2.4 s for 25 through 60 words, 1.8 s after that', () => {
    expect(silenceAdvanceMs(words(25))).toBe(2400)
    expect(silenceAdvanceMs(words(60))).toBe(2400)
    expect(silenceAdvanceMs(words(61))).toBe(1800)
  })
  it('an answer that sounds unfinished waits longer (3 s), whatever its length', () => {
    expect(silenceAdvanceMs(`${words(70)} with the`)).toBe(UNFINISHED_SILENCE_MS)
    expect(silenceAdvanceMs(`${words(10)} for example...`)).toBe(UNFINISHED_SILENCE_MS)
    expect(looksUnfinished('we cached it in Redis.')).toBe(false)
  })
})

describe('end-of-answer detection after the latency fixes', () => {
  const AT = 1_000_000
  const base = { sttPhase: 'idle' as const, answerWindowStartedAt: AT, nudged: false }
  const answer = (n: number) => Array.from({ length: n }, (_, i) => `point${i}`).join(' ') + '.'

  it('a long answer advances fast: countdown 1.8 s after the last word, submit 0.6 s later', () => {
    const spoke = AT + 30_000
    const t = answer(80)
    expect(decideAnswerTick({ ...base, transcript: t, lastSpeechAt: spoke, now: spoke + 1_799 })).toBe('wait')
    expect(decideAnswerTick({ ...base, transcript: t, lastSpeechAt: spoke, now: spoke + 1_800 })).toBe('start-countdown')
    const cd = spoke + 1_800
    expect(answerTickWakeAt({ ...base, transcript: t, lastSpeechAt: spoke, now: cd, countdownStartedAt: cd })).toBe(cd + ENDING_COUNTDOWN_MS)
    expect(decideAnswerTick({ ...base, transcript: t, lastSpeechAt: spoke, now: cd + ENDING_COUNTDOWN_MS, countdownStartedAt: cd })).toBe('submit')
    // From the last word to submit: 2.4 s (it used to be ~5 s).
    expect(cd + ENDING_COUNTDOWN_MS - spoke).toBe(2_400)
    // The VAD anchors lastSpeechAt to the last voiced frame, not to when it noticed the silence.
    expect(lastVoicedAt(spoke + VAD_REDEMPTION_MS)).toBe(spoke)
  })

  it('a short answer with a thinking pause does not advance', () => {
    const spoke = AT + 10_000
    const t = 'I would first look at the slow query plan'
    for (const pause of [500, 1_000, 2_000, 2_500, 2_999]) {
      expect(decideAnswerTick({ ...base, transcript: t, lastSpeechAt: spoke, now: spoke + pause })).toBe('wait')
    }
    // The pause turns out to be thinking: speech resumes (VAD first frame -> capturing) and cancels any countdown.
    const cd = spoke + 3_000
    expect(decideAnswerTick({ ...base, transcript: t, lastSpeechAt: spoke, now: cd + 100, countdownStartedAt: cd, sttPhase: 'capturing' })).toBe('cancel-countdown')
  })

  it('under 6 words never advances on silence, however long', () => {
    const spoke = AT + 5_000
    for (const quiet of [2_000, 10_000, 60_000, 170_000]) {
      const d = decideAnswerTick({ ...base, transcript: 'I used Redis there', lastSpeechAt: spoke, now: spoke + quiet, nudged: true })
      expect(['submit', 'submit-now', 'start-countdown']).not.toContain(d)
    }
  })

  it('a trailing "and…" waits for the rest of the sentence, then checks in once instead of sitting in silence', () => {
    const spoke = AT + 5_000
    const t = `${answer(40).replace(/\.$/, '')} and…`
    for (const quiet of [1_600, 5_000, 7_999]) {
      expect(decideAnswerTick({ ...base, transcript: t, lastSpeechAt: spoke, now: spoke + quiet, nudged: true })).toBe('wait')
    }
    expect(decideAnswerTick({ ...base, transcript: t, lastSpeechAt: spoke, now: spoke + 8_000, nudged: true })).toBe('continue-nudge')
    expect(answerTickWakeAt({ ...base, transcript: t, lastSpeechAt: spoke, now: spoke, nudged: true })).toBe(spoke + 8_000)
    // After the check-in: 5 s more of silence ends the answer.
    const asked = spoke + 12_000
    expect(decideAnswerTick({ ...base, transcript: t, lastSpeechAt: spoke, now: asked + 4_999, nudged: true, continueNudgedAt: asked })).toBe('wait')
    expect(decideAnswerTick({ ...base, transcript: t, lastSpeechAt: spoke, now: asked + 5_000, nudged: true, continueNudgedAt: asked })).toBe('start-countdown')
  })

  it('the event-driven loop wakes exactly when the silence window or the nudge is due', () => {
    const spoke = AT + 5_000
    expect(answerTickWakeAt({ ...base, transcript: answer(30), lastSpeechAt: spoke, now: spoke })).toBe(spoke + 2_400)
    expect(answerTickWakeAt({ ...base, transcript: '', lastSpeechAt: 0, now: AT })).toBe(AT + 15_000)
    expect(answerTickWakeAt({ ...base, answerWindowStartedAt: 0, transcript: answer(30), lastSpeechAt: spoke, now: spoke })).toBe(0)
    expect(answerTickWakeAt({ ...base, sttPhase: 'transcribing', transcript: answer(30), lastSpeechAt: spoke, now: spoke })).toBe(0)
  })
})

describe('"next question" command', () => {
  it('detects it at the end and keeps the real answer', () => {
    expect(answerDoneCommand('I used Redis for caching the sessions. Next question.')).toBe(
      'I used Redis for caching the sessions.',
    )
    expect(answerDoneCommand("We shipped it in two sprints, that's my answer")).toBe('We shipped it in two sprints')
    expect(answerDoneCommand("let's move on")).toBe('')
  })
  it('ignores the words in the middle of an answer', () => {
    expect(answerDoneCommand('The next question we asked the client was about scale and cost')).toBeNull()
    expect(answerDoneCommand('I built the API')).toBeNull()
  })
  it('strips the command from what is saved', () => {
    expect(stripAnswerDoneCommand('Kafka for events. Next question')).toBe('Kafka for events.')
    expect(stripAnswerDoneCommand('Kafka for events.')).toBe('Kafka for events.')
  })
})

describe('echo of Ava’s question', () => {
  const question = 'Can you walk me through how you would design a rate limiter for a public API?'

  it('drops a leading fragment that is only the tail of her question', () => {
    expect(
      stripEchoOfQuestion('design a rate limiter for a public API I would use a token bucket', question),
    ).toBe('I would use a token bucket')
  })

  it('drops a final that is only her question, and leaves a real answer alone', () => {
    expect(stripEchoOfQuestion('how you would design a rate limiter for a public API', question)).toBe('')
    expect(stripEchoOfQuestion('I would use a token bucket and Redis', question)).toBe(
      'I would use a token bucket and Redis',
    )
  })
})

describe('closing question at the live index', () => {
  it('treats a closing question appended at the current index as a closing statement', () => {
    const stale = [{ focus: 'structured-theory-2' }]
    const current = 0
    const live = stale.slice()
    live.splice(current, 0, { focus: 'structured-closing' })
    expect(isClosingQuestionAt(stale, current)).toBe(false)
    expect(isClosingQuestionAt(live, current)).toBe(true)
    expect(
      answerClockRunning({
        answerWindowStartedAt: 5_000,
        aiSpeaking: false,
        closing: isClosingQuestionAt(live, current),
      }),
    ).toBe(false)
    // The same silence would nudge a normal question. The tick must not do that for the closing line.
    expect(
      decideAnswerTick({
        now: 25_000,
        transcript: '',
        sttPhase: 'idle',
        lastSpeechAt: 0,
        answerWindowStartedAt: 5_000,
        nudged: false,
      }),
    ).toBe('nudge')
  })
})

describe('ending the whole interview', () => {
  it('accepts explicit requests and a bare "I am done"', () => {
    expect(isEndInterviewRequest('Please end the interview')).toBe(true)
    expect(isEndInterviewRequest('okay that is all')).toBe(true)
    expect(isEndInterviewRequest("I'm done.")).toBe(true)
  })
  it('does not end the interview because an answer contains "that\'s all" or "I\'m done"', () => {
    expect(isEndInterviewRequest("I wrote the migration and that's all I handled there, the rest was the team")).toBe(false)
    expect(isEndInterviewRequest("Once I'm done with testing I deploy through the pipeline to staging")).toBe(false)
  })
})

describe('effectiveLastSpeechAt post-transcript settle grace', () => {
  it('preserves fast captureEndedAt when STT returns quickly, and clamps slow STT responses so candidates still get SPEECH_SETTLE_MS', () => {
    expect(effectiveLastSpeechAt(10_000, 10_800)).toBe(10_000)
    expect(effectiveLastSpeechAt(10_000, 14_000)).toBe(14_000 - SPEECH_SETTLE_MS)
  })
})

describe('short fragment wake scheduling & extended completion commands', () => {
  it('returns 0 from answerTickWakeAt instead of a past timestamp when <6 words were already spoken', () => {
    const AT = 1_000_000
    const spoke = AT + 4_000
    expect(
      answerTickWakeAt({
        now: spoke + 20_000,
        transcript: 'Sure, at my last',
        sttPhase: 'idle',
        lastSpeechAt: spoke,
        answerWindowStartedAt: AT,
        nudged: false,
      }),
    ).toBe(0)
  })

  it('recognizes natural transition phrases without eating the spoken answer', () => {
    expect(answerDoneCommand('I solved it with Redis. Go to the next question please.')).toBe('I solved it with Redis.')
    expect(answerDoneCommand("Cached sessions in Redis. That's it")).toBe('Cached sessions in Redis.')
    expect(answerDoneCommand('Skip this one')).toBe('')
  })
})
