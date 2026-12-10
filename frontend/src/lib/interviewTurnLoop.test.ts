/**
 * The interview turn loop after the latency fixes: no advance without an answer, one acknowledgement per question,
 * a failed next-question load keeps the answer (and never sends an empty one), next-question audio prefetch, VAD
 * barge-in / echo gate, and the faster neural-voice fallback.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { decideAnswerTick } from './answerTiming'
import { openingGreeting,
  ACK_LINES,
  advanceAfterAnswer,
  answerToSend,
  mergeLateWords,
  nextPrefetchText,
  pickAckLine,
  questionSpokenText,
  routeTranscriptSegment,
  shouldSpeakAck,
} from './interviewTurnFlow'
import {
  BARGE_IN_STOP_MS,
  createBargeInGate,
  createSegmentEchoTracker,
  frameRms,
} from './bargeInGate'

const AT = 2_000_000

describe('no advance without an answer', () => {
  it('silence alone, an empty transcript or a false start never submits', () => {
    const base = { sttPhase: 'idle' as const, answerWindowStartedAt: AT, nudged: true, timeNudged: true }
    for (const transcript of ['', 'um', 'okay so I think']) {
      for (const quiet of [3_000, 30_000, 170_000]) {
        const d = decideAnswerTick({ ...base, transcript, lastSpeechAt: transcript ? AT + 1_000 : 0, now: AT + quiet })
        expect(['submit', 'submit-now', 'start-countdown']).not.toContain(d)
      }
    }
  })

  it('an answer that could not be saved never advances, even when the next question is ready', async () => {
    const fetchNext = vi.fn(async () => ({ text: 'Next question text that is long enough' }))
    const out = await advanceAfterAnswer({ save: async () => false, fetchNext })
    expect(out).toEqual({ kind: 'save-failed' })
    // A save that throws is a failed save too.
    expect(await advanceAfterAnswer({ save: async () => { throw new TypeError('Failed to fetch') }, fetchNext: null })).toEqual({
      kind: 'save-failed',
    })
  })
})

describe('acknowledgement', () => {
  it('is said once per question: retries of the same question never repeat it (B5)', () => {
    let acked: number | null = null
    const said: number[] = []
    const attempt = (index: number) => {
      if (shouldSpeakAck(acked, index)) {
        acked = index
        said.push(index)
      }
    }
    attempt(2) // first submit
    attempt(2) // save failed -> automatic retry
    attempt(2) // back online -> retry
    attempt(3) // next question answered
    expect(said).toEqual([2, 3])
  })

  it('varies the line and never repeats the previous one', () => {
    let prev: string | null = null
    for (let i = 0; i < 30; i += 1) {
      const line = pickAckLine(prev, () => (i * 0.37) % 1)
      expect(ACK_LINES).toContain(line)
      expect(line).not.toBe(prev)
      prev = line
    }
  })
})

describe('next-question failure (B1)', () => {
  it('keeps the answer: the save happened, the next question failed, nothing moves on', async () => {
    const order: string[] = []
    const out = await advanceAfterAnswer({
      save: async () => {
        order.push('save')
        return true
      },
      fetchNext: async () => {
        order.push('next')
        throw new Error('LLM_QUESTION_FAILED')
      },
    })
    expect(out.kind).toBe('next-failed')
    // The live question is requested in parallel with the save (step 3), not after it.
    expect(order).toEqual(['next', 'save'])
  })

  it('never sends "" over a saved answer: Skip / Submit after the failure resend the saved one', () => {
    const saved = 'I led the migration to Postgres with zero downtime.'
    expect(answerToSend({ reason: 'skip', draft: '', savedAnswer: saved })).toBe(saved)
    expect(answerToSend({ reason: 'submit', draft: '   ', savedAnswer: saved })).toBe(saved)
    expect(answerToSend({ reason: 'time-up', draft: '', savedAnswer: saved })).toBe(saved)
    // A real new answer (more words) still replaces it, and a plain skip with nothing saved sends ''.
    expect(answerToSend({ reason: 'voice-complete', draft: `${saved} And we added read replicas.`, savedAnswer: saved })).toBe(
      `${saved} And we added read replicas.`,
    )
    expect(answerToSend({ reason: 'skip', draft: 'whatever', savedAnswer: null })).toBe('')
    expect(answerToSend({ reason: 'said-next', draft: 'We used Kafka. Next question', savedAnswer: '' })).toBe('We used Kafka.')
  })

  it('words said after the answer was sent are held, and given back if the question stays (B7)', () => {
    expect(routeTranscriptSegment(false)).toBe('answer')
    expect(routeTranscriptSegment(true)).toBe('late')
    let late = ''
    late = mergeLateWords(late, 'oh and one more')
    late = mergeLateWords(late, 'thing about caching')
    expect(mergeLateWords('My answer.', late)).toBe('My answer. oh and one more thing about caching')
    expect(mergeLateWords('My answer.', '')).toBe('My answer.')
  })

  it('a preloaded next question needs no request; a save failure ignores a slow next request', async () => {
    expect(await advanceAfterAnswer({ save: async () => true, fetchNext: null })).toEqual({ kind: 'next', question: null })
    let rejectNext: (e: unknown) => void = () => {}
    const pending = new Promise<never>((_, reject) => {
      rejectNext = reject
    })
    const out = await advanceAfterAnswer({ save: async () => false, fetchNext: () => pending })
    expect(out.kind).toBe('save-failed')
    rejectNext(new Error('aborted')) // no unhandled rejection
  })
})

describe('what is prefetched', () => {
  const questions = [
    { text: 'Tell me about the system you are most proud of building.', focus: 'q1' },
    { text: 'How did you make the payments service resilient to outages?', focus: 'q2' },
    { text: '', focus: 'pending-fallback' },
    { text: 'Thank you for your time today, that is the end of the interview.', focus: 'structured-closing' },
  ]
  it('the next known question (the exact spoken text), never a question generated later', () => {
    expect(nextPrefetchText(questions, 0, 'Priya')).toBe(questions[1].text)
    expect(nextPrefetchText(questions, 1, 'Priya')).toBeNull()
    expect(nextPrefetchText(questions, 2, 'Priya')).toBe(questions[3].text)
    expect(nextPrefetchText(questions, 3, 'Priya')).toBeNull()
    // The introduction uses the session interviewer's name (default persona until a session has started).
    // The first question opens with the session's greeting (varies per interview; no seed -> the first greeting).
    expect(questionSpokenText(questions[0], 0, 'Priya')).toBe(`${openingGreeting('Priya', 'Ava')} ${questions[0].text}`)
    const a = questionSpokenText(questions[0], 0, 'Priya', 'Ava', { seed: 'session-a' })
    expect(a).toBe(questionSpokenText(questions[0], 0, 'Priya', 'Ava', { seed: 'session-a' })) // stable: prefetch matches
    const greetings = new Set(['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8'].map((seed) => openingGreeting('Priya', 'Ava', seed)))
    expect(greetings.size).toBeGreaterThan(1)
    expect(questionSpokenText(questions[0], 0, 'Priya', 'Ava')).toBe(`${openingGreeting('Priya', 'Ava')} ${questions[0].text}`)
  })
})

describe('barge-in and the echo gate (B3)', () => {
  const frame = (prob: number, rms: number, aiSpeaking = true) => ({ prob, rms, aiSpeaking, frameMs: 96 })

  it('sustained candidate speech ducks Ava at ~0.3 s and stops her within 0.5 s', () => {
    const gate = createBargeInGate()
    // Ava's echo: VAD fairly sure, but quiet. Never counts as the candidate.
    for (let i = 0; i < 20; i += 1) expect(gate.frame(frame(0.9, 0.01))).toBeNull()
    const actions: { at: number; action: string }[] = []
    let t = 0
    for (let i = 0; i < 8; i += 1) {
      t += 96
      const a = gate.frame(frame(0.95, 0.12))
      if (a) actions.push({ at: t, action: a })
    }
    expect(actions[0].action).toBe('duck')
    expect(actions[0].at).toBeLessThanOrEqual(300)
    expect(actions[1].action).toBe('stop')
    expect(actions[1].at).toBeGreaterThanOrEqual(BARGE_IN_STOP_MS)
    expect(actions[1].at).toBeLessThanOrEqual(500)
    expect(actions).toHaveLength(2)
  })

  it('a short noise only ducks, then her volume comes back', () => {
    const gate = createBargeInGate()
    gate.frame(frame(0.95, 0.1))
    gate.frame(frame(0.95, 0.1))
    expect(gate.frame(frame(0.95, 0.1))).toBe('duck')
    expect(gate.frame(frame(0.1, 0.005))).toBeNull()
    expect(gate.frame(frame(0.1, 0.005))).toBeNull()
    expect(gate.frame(frame(0.1, 0.005))).toBe('release')
  })

  it('a stop that did not end her speech (ack running into the next question) re-arms after a quiet gap', () => {
    const gate = createBargeInGate()
    // The candidate talks over "Thank you." (barge-in ignored for acks); Ava keeps speaking into the next question.
    const first: string[] = []
    for (let i = 0; i < 6; i += 1) {
      const a = gate.frame(frame(0.95, 0.12))
      if (a) first.push(a)
    }
    expect(first).toEqual(['duck', 'stop'])
    // A pause, still while Ava speaks (aiSpeaking never went false between the ack and the question).
    for (let i = 0; i < 3; i += 1) gate.frame(frame(0.1, 0.005))
    const second: string[] = []
    for (let i = 0; i < 6; i += 1) {
      const a = gate.frame(frame(0.95, 0.12))
      if (a) second.push(a)
    }
    expect(second).toEqual(['duck', 'stop'])
  })

  it('loud echo is learned as the floor: Ava cannot interrupt herself', () => {
    const gate = createBargeInGate()
    // Speakers leaking at rms 0.03 with low-ish confidence first, then confident frames at the same level.
    for (let i = 0; i < 30; i += 1) gate.frame(frame(0.5, 0.03))
    for (let i = 0; i < 10; i += 1) expect(gate.frame(frame(0.9, 0.035))).toBeNull()
  })

  it('a segment that was only Ava is dropped; one where the candidate spoke is kept', () => {
    const echo = createSegmentEchoTracker()
    echo.speechFrame(true, false)
    echo.speechFrame(true, false)
    expect(echo.end()).toBe(true)
    echo.speechFrame(true, false)
    echo.speechFrame(true, true)
    expect(echo.end()).toBe(false)
    // Started over Ava's last words, then the candidate kept talking after she stopped.
    echo.speechFrame(true, false)
    echo.speechFrame(false, false)
    expect(echo.end()).toBe(false)
    expect(frameRms(new Float32Array([0.5, -0.5]))).toBeCloseTo(0.5, 5)
  })
})

describe('neural voice: prefetch cache and fallback timing', () => {
  type Neural = typeof import('./neuralVoice')
  let fetchCalls: string[] = []

  beforeEach(() => {
    vi.useFakeTimers()
    vi.resetModules()
    fetchCalls = []
    const root = globalThis as typeof globalThis & { window?: Window & typeof globalThis }
    if (!root.window) root.window = root as unknown as Window & typeof globalThis
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined })
    class FakeCtx {
      state = 'running'
      currentTime = 0
      destination = {}
      resume() {
        return Promise.resolve()
      }
      createBuffer(_c: number, length: number, rate: number) {
        return { duration: length / rate, copyToChannel() {} }
      }
      createBufferSource() {
        return { buffer: null, connect() {}, start() {}, stop() {}, onended: null as null | (() => void) }
      }
    }
    ;(root as unknown as { AudioContext: unknown }).AudioContext = FakeCtx
    ;(root.window as unknown as { AudioContext: unknown }).AudioContext = FakeCtx
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  function stubTts(mode: 'audio' | 'hang' | 'fail') {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (!url.includes('/api/interview/tts')) {
          return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } })
        }
        fetchCalls.push(JSON.parse(String(init?.body || '{}')).text)
        if (mode === 'fail') return new Response('{}', { status: 503 })
        if (mode === 'hang') {
          return new Promise<Response>((_, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
          })
        }
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new Uint8Array(24_000)) // 0.5 s of audio
            controller.close()
          },
        })
        return new Response(stream, { status: 200 })
      }),
    )
  }

  async function neural(): Promise<Neural> {
    const mod = await import('./neuralVoice')
    mod.resetNeuralVoiceState()
    return mod
  }

  it('a prefetched line plays from memory: one request, and it starts without another download', async () => {
    stubTts('audio')
    const n = await neural()
    const text = 'How did you make the payments service resilient to outages?'
    n.prefetchNeuralSpeech(text)
    await vi.advanceTimersByTimeAsync(10)
    expect(n.isNeuralSpeechReady(text)).toBe(true)
    const onStart = vi.fn()
    const spoke = await n.speakNeural(text, { onStart })
    expect(spoke).toBe(true)
    expect(onStart).toHaveBeenCalledTimes(1)
    expect(fetchCalls).toEqual([text])
  })

  it('a prefetch that is no longer needed is aborted and forgotten', async () => {
    stubTts('hang')
    const n = await neural()
    n.prefetchNeuralSpeech('A question that was skipped before Ava asked it.')
    expect(n.neuralSpeechCacheSize()).toBe(1)
    n.cancelNeuralPrefetch('A question that was skipped before Ava asked it.')
    expect(n.neuralSpeechCacheSize()).toBe(0)
    n.prefetchNeuralSpeech('Another line.')
    n.clearNeuralSpeechCache()
    expect(n.neuralSpeechCacheSize()).toBe(0)
  })

  it('no audio within 2.5 s: falls back (resolves false) instead of 6 s of dead air', async () => {
    stubTts('hang')
    const n = await neural()
    let result: boolean | null = null
    void n.speakNeural('Tell me about yourself.').then((r) => {
      result = r
    })
    await vi.advanceTimersByTimeAsync(n.FIRST_AUDIO_TIMEOUT_MS - 100)
    expect(result).toBeNull()
    await vi.advanceTimersByTimeAsync(200)
    expect(result).toBe(false)
    expect(n.FIRST_AUDIO_TIMEOUT_MS).toBeLessThanOrEqual(2_500)
    // It then rests: the next line goes straight to the device voice, no new request.
    const before = fetchCalls.length
    expect(await n.speakNeural('Next line.')).toBe(false)
    expect(fetchCalls.length).toBe(before)
  })

  it('the lobby picks the device voice when the neural voice fails twice there', async () => {
    stubTts('fail')
    const n = await neural()
    const decided = n.chooseNeuralVoicePath(ACK_LINES)
    await vi.advanceTimersByTimeAsync(1_000) // past the one quick retry
    expect(await decided).toBe('device')
    expect(fetchCalls.filter((t) => t === ACK_LINES[0]).length).toBe(2) // first try + one retry
    expect(n.isNeuralVoiceEnabled()).toBe(false)
    const calls = fetchCalls.length
    expect(await n.speakNeural('Question one?')).toBe(false)
    expect(fetchCalls.length).toBe(calls)
  })

  it('one failed request in the lobby is retried, not a device voice for the whole interview', async () => {
    let failures = 1
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (!String(input).includes('/api/interview/tts')) return new Response('{"ok":true}', { status: 200 })
        fetchCalls.push(JSON.parse(String(init?.body || '{}')).text)
        if (failures-- > 0) return new Response('{}', { status: 503 })
        const stream = new ReadableStream<Uint8Array>({
          start(c) {
            c.enqueue(new Uint8Array(24_000))
            c.close()
          },
        })
        return new Response(stream, { status: 200 })
      }),
    )
    const n = await neural()
    const decided = n.chooseNeuralVoicePath(ACK_LINES)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(await decided).toBe('neural')
  })

  it('locks the session to a single voice without mid-interview switching', async () => {
    stubTts('fail')
    const n = await neural()
    const decided = n.chooseNeuralVoicePath(ACK_LINES)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(await decided).toBe('device')
    stubTts('audio')
    const callsBefore = fetchCalls.length
    n.prefetchNeuralSpeech('Question two?')
    await vi.advanceTimersByTimeAsync(n.NEURAL_PROBE_INTERVAL_MS + 100)
    // Stays locked to device voice for the whole session so the interviewer never switches voices mid-interview.
    expect(n.neuralVoicePath()).toBe('device')
    expect(n.isNeuralVoiceEnabled()).toBe(false)
    expect(fetchCalls.length).toBe(callsBefore)
  })

  it('gives confirmed neural sessions a generous timeout budget for Render latency', async () => {
    const n = await neural()
    expect(n.ACTIVE_NEURAL_FIRST_AUDIO_TIMEOUT_MS).toBeGreaterThanOrEqual(8_000)
    expect(n.STREAM_STALL_TIMEOUT_MS).toBeGreaterThanOrEqual(7_000)
  })

  it('the lobby keeps the acknowledgements in memory when the neural voice works', async () => {
    stubTts('audio')
    const n = await neural()
    expect(await n.chooseNeuralVoicePath(ACK_LINES)).toBe('neural')
    for (const line of ACK_LINES) expect(n.isNeuralSpeechReady(line)).toBe(true)
  })

  it('text over 700 characters is split at sentences, not cut off (B8)', async () => {
    const n = await neural()
    const sentence = 'This is one sentence of a long job description question about distributed systems. '
    const long = sentence.repeat(12)
    const parts = n.splitTextForTts(long)
    expect(parts.length).toBeGreaterThan(1)
    expect(parts.every((p) => p.length <= n.TTS_MAX_CHARS)).toBe(true)
    expect(parts.join(' ').replace(/\s+/g, ' ')).toBe(long.trim().replace(/\s+/g, ' '))
    expect(n.splitTextForTts('Short.')).toEqual(['Short.'])
  })
})
