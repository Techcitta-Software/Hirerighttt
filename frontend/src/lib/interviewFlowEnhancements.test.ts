/**
 * The interview-flow fixes from the end-to-end audit: speech text, silence trimming, lip-confirmed endings, join
 * hints, the "move on" line, the mic meter and the shared MediaPipe runtime.
 */
import { describe, expect, it, vi } from 'vitest'
import { avatarAnnouncement } from '../components/interview/interviewerAvatarState'
import { levelFromSamples } from '../components/interview/MicLevelMeter'
import { LIP_CONFIRMED_SAVING_MS, SILENCE_NUDGE_SPOKEN, SPEECH_SETTLE_MS, answerSilenceMs, decideAnswerTick, silenceAdvanceMs } from './answerTiming'
import { PREPARING_QUESTIONS_MESSAGE, joinHintMessage } from './candidateMessages'
import { JOIN_STT_WAIT_WITH_WEB_SPEECH_MS, LOBBY_STT_WAIT_CAP_MS } from './interviewLobbySttGate'
import { ACK_LINES, MOVE_ON_LINE } from './interviewTurnFlow'
import { prepareTextForInterviewSpeech } from './interviewVoiceConfig'
import { LipActivityTracker } from './lipActivity'
import { shareWasmBinary } from './mediapipeAssets'
import { firstLoudSample, trimTrailingSilence } from './neuralVoice'

describe('spoken text keeps tech words whole', () => {
  it('does not split JavaScript / GitHub / TypeScript into two sentences', () => {
    const out = prepareTextForInterviewSpeech('How have you used JavaScript, TypeScript and GitHub Actions together?')
    expect(out).toContain('JavaScript')
    expect(out).toContain('TypeScript')
    expect(out).toContain('GitHub')
    expect(out).not.toMatch(/Java\. Script|Git\. Hub/)
  })
  it('still separates two sentences run together', () => {
    expect(prepareTextForInterviewSpeech('Thanks for that.Next, tell me about Redis.')).toBe(
      'Thanks for that. Next, tell me about Redis.',
    )
  })
})

describe('voice clips: the padding silence is trimmed', () => {
  const SR = 24_000
  const tone = (n: number) => Float32Array.from({ length: n }, (_, i) => 0.3 * Math.cos(i / 5))
  it('finds the first word', () => {
    const lead = new Float32Array(SR * 0.3)
    const clip = new Float32Array([...lead, ...tone(100)])
    expect(firstLoudSample(clip)).toBe(lead.length)
    expect(firstLoudSample(new Float32Array(500))).toBe(-1)
  })
  it('keeps ~60 ms after the last word and drops the rest', () => {
    const chunks = [tone(SR * 0.5), new Float32Array(SR * 0.5)]
    trimTrailingSilence(chunks)
    const total = chunks.reduce((n, c) => n + c.length, 0)
    expect(total).toBeGreaterThanOrEqual(SR * 0.5)
    expect(total).toBeLessThanOrEqual(SR * 0.5 + SR * 0.07)
  })
  it('never trims more than 0.8 s, and leaves an all-silent clip alone', () => {
    const chunks = [tone(SR * 0.2), new Float32Array(SR * 2)]
    trimTrailingSilence(chunks)
    expect(chunks.reduce((n, c) => n + c.length, 0)).toBeGreaterThanOrEqual(SR * 0.2 + SR * 1.2 - 1)
    const silent = [new Float32Array(SR)]
    trimTrailingSilence(silent)
    expect(silent[0].length).toBe(SR)
  })
})

describe('answers end a little sooner when the camera sees the lips stop', () => {
  const answer = 'I would start by profiling the slow query and then add an index on the filter column'
  it('takes LIP_CONFIRMED_SAVING_MS off the silence wait, never below SPEECH_SETTLE_MS', () => {
    expect(answerSilenceMs(answer, false)).toBe(silenceAdvanceMs(answer))
    expect(answerSilenceMs(answer, true)).toBe(silenceAdvanceMs(answer) - LIP_CONFIRMED_SAVING_MS)
    const long = Array.from({ length: 70 }, () => 'word').join(' ')
    expect(answerSilenceMs(long, true)).toBe(Math.max(SPEECH_SETTLE_MS, silenceAdvanceMs(long) - LIP_CONFIRMED_SAVING_MS))
    expect(answerSilenceMs(long, true)).toBeGreaterThanOrEqual(SPEECH_SETTLE_MS)
  })
  it('the answer loop uses it', () => {
    const t0 = 1_000_000
    const base = { transcript: answer, sttPhase: 'idle' as const, lastSpeechAt: t0, answerWindowStartedAt: t0 - 20_000, nudged: false }
    expect(decideAnswerTick({ ...base, now: t0 + 2_700 })).toBe('wait')
    expect(decideAnswerTick({ ...base, now: t0 + 2_700, lipsStill: true })).toBe('start-countdown')
  })
  it('"still" needs a visible face for the whole window', () => {
    const lips = new LipActivityTracker()
    for (let t = 0; t <= 1_500; t += 150) lips.sample(t, { faceCount: 1, mouthOpen: 0.02 })
    expect(lips.still(1_500)).toBe(true)
    const away = new LipActivityTracker()
    for (let t = 0; t <= 1_500; t += 150) away.sample(t, t > 1_100 ? { faceCount: 0 } : { faceCount: 1, mouthOpen: 0.02 })
    expect(away.still(1_500)).toBe(false)
    const talking = new LipActivityTracker()
    for (let t = 0; t <= 1_500; t += 150) talking.sample(t, { faceCount: 1, mouthOpen: 0.05 + 0.2 * Math.abs(Math.sin(t / 180)) })
    expect(talking.still(1_500)).toBe(false)
  })
})

describe('joining the room', () => {
  it('waits only briefly for the on-device voice model when the browser can listen itself', () => {
    expect(JOIN_STT_WAIT_WITH_WEB_SPEECH_MS).toBeLessThanOrEqual(2_000)
    expect(JOIN_STT_WAIT_WITH_WEB_SPEECH_MS).toBeLessThan(LOBBY_STT_WAIT_CAP_MS)
  })
  it('names what the join is actually waiting for', () => {
    expect(joinHintMessage('session')).toBe(PREPARING_QUESTIONS_MESSAGE)
    expect(joinHintMessage('entering')).toMatch(/opening your interview room/i)
    expect(joinHintMessage('voice')).toMatch(/voice answers/i)
  })
})

describe('what the interviewer says', () => {
  it('a skipped question gets "let’s move on", never a thank-you', () => {
    expect(MOVE_ON_LINE).toMatch(/move on/i)
    expect(ACK_LINES as readonly string[]).not.toContain(MOVE_ON_LINE)
    expect(MOVE_ON_LINE).not.toMatch(/thank/i)
  })
  it('the no-answer warning is short and never says the "next question" command', () => {
    expect(SILENCE_NUDGE_SPOKEN.split(/\s+/).length).toBeLessThanOrEqual(12)
    expect(SILENCE_NUDGE_SPOKEN).not.toMatch(/next question/i)
  })
  it('screen-reader announcements use the session interviewer’s name', () => {
    expect(avatarAnnouncement('speaking', 'Arjun')).toBe('Arjun is speaking')
    expect(avatarAnnouncement('listening', 'Ananya')).toBe('Ananya is listening')
  })
})

describe('mic level meter', () => {
  it('rests on room hiss and rises with speech', () => {
    expect(levelFromSamples(new Float32Array(512).fill(0.005))).toBe(0)
    const speech = Float32Array.from({ length: 512 }, (_, i) => 0.08 * Math.sin(i / 3))
    expect(levelFromSamples(speech)).toBeGreaterThan(0.2)
    expect(levelFromSamples(Float32Array.from({ length: 512 }, () => 0.9))).toBe(1)
    expect(levelFromSamples(new Float32Array(0))).toBe(0)
  })
})

describe('MediaPipe runtime downloaded once', () => {
  it('hands every task one in-memory copy, and keeps the URL if anything fails', async () => {
    const fileset = { wasmLoaderPath: 'https://cdn/x.js', wasmBinaryPath: 'https://cdn/x.wasm' }
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([0, 97, 115, 109]), { status: 200 })))
    const created = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:shared-runtime')
    expect((await shareWasmBinary(fileset)).wasmBinaryPath).toBe('blob:shared-runtime')
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 404 })))
    expect((await shareWasmBinary(fileset)).wasmBinaryPath).toBe(fileset.wasmBinaryPath)
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('offline'))))
    expect((await shareWasmBinary(fileset)).wasmBinaryPath).toBe(fileset.wasmBinaryPath)
    created.mockRestore()
    vi.unstubAllGlobals()
  })
})

describe('the interviewer’s voice through the speakers is not an answer', () => {
  const question = 'How does dropout reduce overfitting in a neural network, and why is it switched off at inference time?'
  it('drops the garbled echo the recogniser produced in a real run', async () => {
    const { looksLikeEchoOf } = await import('./speech')
    expect(
      looksLikeEchoOf(
        "I'm going to drop out for you, so I'm going to be like Why is it switched off every amount of time? And then you turn it blue. Hello",
        question,
      ),
    ).toBe(true)
    expect(looksLikeEchoOf('dropout reduce overfitting in a neural network', question)).toBe(true)
  })
  it('keeps a real answer about the same topic', async () => {
    const { looksLikeEchoOf } = await import('./speech')
    expect(
      looksLikeEchoOf(
        'Dropout randomly turns off neurons during training so the network cannot rely on any single feature, and at test time we use all of them with scaled weights',
        question,
      ),
    ).toBe(false)
    expect(looksLikeEchoOf('I would use Redis for caching', question)).toBe(false)
  })
})

describe('turn-taking fixes from the room audit', () => {
  const T = 2_000_000
  const tick = (over: Partial<Parameters<typeof decideAnswerTick>[0]>) =>
    decideAnswerTick({ now: T, transcript: '', sttPhase: 'idle', lastSpeechAt: 0, answerWindowStartedAt: T, nudged: false, ...over })

  it('typing is activity: no "haven\'t heard you" warning and never skipped as no-answer', async () => {
    const { SILENCE_NUDGE_MS } = await import('./answerTiming')
    expect(tick({ now: T + SILENCE_NUDGE_MS, typedDraft: true, transcript: 'Python and SQL' })).toBe('wait')
    // Empty box, but they typed (then deleted) 10 s ago: the 15 s clock counts from the keystroke.
    expect(tick({ now: T + SILENCE_NUDGE_MS, lastActivityAt: T + 10_000 })).toBe('wait')
    expect(tick({ now: T + 10_000 + SILENCE_NUDGE_MS, lastActivityAt: T + 10_000 })).toBe('nudge')
  })

  it('voice the VAD heard counts even when it transcribed to nothing ("I\'m not sure")', async () => {
    const { SILENCE_NUDGE_MS, NO_ANSWER_GRACE_MS } = await import('./answerTiming')
    expect(tick({ now: T + SILENCE_NUDGE_MS, lastActivityAt: T + 8_000 })).toBe('wait')
    // After the warning: speaking (even untranscribed) cancels the 5 s skip.
    const warned = T + 20_000
    expect(tick({ now: warned + NO_ANSWER_GRACE_MS, nudged: true, nudgeEndedAt: warned, lastActivityAt: warned + 1_000 })).toBe('wait')
  })

  it('muted: no warning and no skip', async () => {
    const { SILENCE_NUDGE_MS } = await import('./answerTiming')
    expect(tick({ now: T + SILENCE_NUDGE_MS * 3, muted: true })).toBe('wait')
  })

  it('3:00 ran out mid-sentence: waits for the sentence (up to 10 s), then moves on', async () => {
    const { timeUpCanAdvance, TIME_UP_SPEAKING_GRACE_MS } = await import('./answerTiming')
    const base = { lastSpeechAt: T - 20_000, sttPhase: 'capturing' as const, answerWindowStartedAt: T - 180_000, phaseSince: T - 9_000 }
    expect(timeUpCanAdvance({ ...base, now: T + 1_000, vadSpeaking: true, timeUpAt: T })).toBe(false)
    expect(timeUpCanAdvance({ ...base, now: T + TIME_UP_SPEAKING_GRACE_MS + 1, vadSpeaking: true, timeUpAt: T })).toBe(true)
  })

  it('"end the interview" is recognised even when heard as "and the interview" (short utterance only)', async () => {
    const { isEndInterviewRequest } = await import('./answerTiming')
    expect(isEndInterviewRequest('And the interview.')).toBe(true)
    expect(isEndInterviewRequest('end this interview')).toBe(true)
    expect(isEndInterviewRequest('I went to the office and the interview went well for the team')).toBe(false)
  })

  it('a resumed interview greets the candidate back at the question it resumes', async () => {
    const { questionSpokenText } = await import('./interviewTurnFlow')
    expect(questionSpokenText({ text: 'Tell me about caching.' }, 2, 'Arjun', 'Ananya', { resumed: true })).toBe(
      'Welcome back, Arjun. Let’s pick up from question 3. Tell me about caching.',
    )
    expect(questionSpokenText({ text: 'Tell me about caching.' }, 2, 'Arjun', 'Ananya')).toBe('Tell me about caching.')
  })

  it('the closing line is never scored as an unanswered question', async () => {
    const { collectInterviewPairs } = await import('./interviewFinish')
    const q = (text: string, focus = 'adaptive-llm') => ({ text, focus }) as never
    const out = collectInterviewPairs([q('Q1?'), q('Thanks, that is all.', 'structured-closing')], ['answer one'], [])
    expect(out.questions).toHaveLength(1)
  })
})
