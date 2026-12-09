import { LIP_HOLD_MAX_MS } from './lipActivity'

/**
 * When is the candidate's answer finished? These rules decide how quickly the interview moves on, which is the
 * delay candidates feel most (it used to be a flat 5 seconds of silence after every answer).
 */

/**
 * Silence (ms) after the candidate's LAST WORD before the answer counts as finished. `lastSpeechAt` is anchored to the
 * real last voiced frame (moonshineVadStt subtracts the VAD's end-of-speech wait), so this silence is not counted on
 * top of the VAD wait any more. Over 60 words: 1.2 s, 25 through 60: 1.6 s, under 25 (more likely to be a thinking
 * pause): 2.2 s. An answer whose last words look unfinished ("…with the", "…for example…") waits
 * UNFINISHED_SILENCE_MS instead. A trailing "and / so / because / um" never ends by itself (see voiceAnswerComplete).
 */
export function silenceAdvanceMs(transcript: string): number {
  const words = countWords(transcript)
  // Longer than an ordinary thinking pause (tested: a 4 s pause after 13 words used to end the answer, and the rest of
  // it was taken as the answer to the next question).
  const ms = words > 60 ? 1_800 : words >= 25 ? 2_400 : 3_000
  const base = Math.max(SPEECH_SETTLE_MS, ms)
  return looksUnfinished(transcript) ? Math.max(base, UNFINISHED_SILENCE_MS) : base
}

/**
 * Silence the VAD (moonshineVadStt) waits after the last voiced frame before it ends a speech segment (the library
 * default is 1400). The answer-length silence below is measured from the REAL last word (see lastVoicedAt).
 */
export const VAD_REDEMPTION_MS = 700

/**
 * When the candidate actually stopped talking: the VAD fires speech-end VAD_REDEMPTION_MS after the last voiced
 * frame, so the silence measured here starts from there (that wait used to be counted twice).
 */
export function lastVoicedAt(speechEndFiredAt: number, redemptionMs = VAD_REDEMPTION_MS): number {
  return Math.max(0, speechEndFiredAt - redemptionMs)
}

/** A spoken answer needs at least this many words before it can end by itself (fewer is a false start). */
export const MIN_ANSWER_WORDS = 6
/** "…and", "…so", "…because": the candidate is mid-thought, never end the answer there. */
const TRAILING_CONNECTOR_RE = /\b(and|so|because|but|like|or|um+|uh+|then)[\s,.…-]*$/i
/**
 * Softer "probably not finished" endings: an article / preposition / "such as" as the last word, or a trailing
 * ellipsis. These do not block the answer forever (a real sentence can end with "…familiar with."), they only use
 * the longer UNFINISHED_SILENCE_MS wait.
 */
const UNFINISHED_TAIL_RE =
  /(\b(the|a|an|to|of|with|for|from|by|into|onto|my|our|their|your|which|who|whose|if|when|while|although|though|also|plus|as|such as|for example|e\.g)[\s,…-]*$)|((\.\.\.|…)\s*$)/i
/** Silence before an answer that looks unfinished (UNFINISHED_TAIL_RE) can end by itself. */
export const UNFINISHED_SILENCE_MS = 3_800
/** The visible "Moving on… keep talking to continue" countdown before a voice answer is submitted. Any new speech
 *  (the VAD's first voiced frame, ~0.1 s) cancels it. */
export const ENDING_COUNTDOWN_MS = 600
export const ENDING_COUNTDOWN_LABEL = 'Moving on… keep talking to continue'

export function endsWithConnector(transcript: string): boolean {
  return TRAILING_CONNECTOR_RE.test(transcript.trim())
}

export function looksUnfinished(transcript: string): boolean {
  return UNFINISHED_TAIL_RE.test(transcript.trim())
}

/**
 * Has a spoken answer clearly ended? At least MIN_ANSWER_WORDS words (6), a silence that scales with the answer
 * (silenceAdvanceMs: 2.2 s under 25 words / 1.6 s for 25 through 60 / 1.2 s over 60, 3 s when it looks
 * unfinished), no trailing connector, and the recogniser is idle.
 */
export function voiceAnswerComplete(input: {
  transcript: string
  lastSpeechAt: number
  now: number
  sttPhase: 'idle' | 'capturing' | 'transcribing'
  /** The camera shows the lips have stopped: the silence wait can be LIP_CONFIRMED_SAVING_MS shorter. */
  lipsStill?: boolean
}): boolean {
  const text = input.transcript.trim()
  if (input.sttPhase !== 'idle' || !input.lastSpeechAt) return false
  if (countWords(text) < MIN_ANSWER_WORDS || endsWithConnector(text)) return false
  return input.now - input.lastSpeechAt >= answerSilenceMs(text, input.lipsStill)
}

/** Shorter silence wait when the camera independently confirms the lips have stopped. */
export const LIP_CONFIRMED_SAVING_MS = 400

/** The silence that ends this answer: silenceAdvanceMs, minus LIP_CONFIRMED_SAVING_MS when the lips are seen still. */
export function answerSilenceMs(transcript: string, lipsStill = false): number {
  const base = silenceAdvanceMs(transcript)
  return lipsStill ? Math.max(SPEECH_SETTLE_MS, base - LIP_CONFIRMED_SAVING_MS) : base
}

export function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length
}

/** Said at the very end of an answer: move to the next question now. */
const ANSWER_DONE_RE =
  /(?:^|[\s,.;!?])((?:go\s+to\s+(?:the\s+)?)?next question(?:\s+please)?|that'?s my answer|that is my answer|that'?s it(?:\s+for this(?:\s+(?:one|question))?)?|let'?s\s+(?:move|go)\s+on(?:\s+to the next(?:\s+(?:one|question))?)?|move on(?:\s+to the next(?:\s+(?:one|question))?)?(?:\s+please)?|skip (?:this|the) question|skip this one|i(?:'m| am)\s+done\s+with\s+this(?:\s+(?:one|question))?)[\s,.!?]*$/i
/** A reply that is nothing but "skip" / "pass" (a bare "skip" at the end of a real answer is not a command). */
const SKIP_ONLY_RE = /^(ok(ay)?[,.]?\s+)?(please\s+)?(skip|pass)( (it|this|this one))?(,?\s*please)?[.!]*$/i

/** If the transcript ends with a "next question" command, the answer without it; otherwise null. */
export function answerDoneCommand(transcript: string): string | null {
  const text = transcript.trim()
  if (SKIP_ONLY_RE.test(text)) return ''
  const match = text.match(ANSWER_DONE_RE)
  if (!match || match.index === undefined) return null
  return text.slice(0, match.index).replace(/[\s,;]+$/, '').trim()
}

/** The answer with any trailing "next question" command removed (what gets saved and scored). */
export function stripAnswerDoneCommand(transcript: string): string {
  const cleaned = answerDoneCommand(transcript)
  return cleaned === null ? transcript.trim() : cleaned
}

function echoWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/['’]/g, '')
    .split(/[^a-z0-9+#]+/)
    .filter(Boolean)
}

/**
 * The microphone often opens with the tail of Ava's question ("…design a rate limiter") stuck to the front of
 * the candidate's answer. Drop that leading fragment when it is only the end of her question. A transcript that
 * is nothing but that echo comes back empty, so the caller does not save it as an answer.
 */
export function stripEchoOfQuestion(transcript: string, questionText: string): string {
  const raw = transcript.trim()
  const question = questionText.trim()
  if (!raw || !question) return raw
  const qWords = echoWords(question)
  const parts = raw.split(/\s+/)
  const tWords = parts.map((part) => echoWords(part)[0] || '')
  if (!qWords.length || !tWords.some(Boolean)) return raw
  const max = Math.min(parts.length, qWords.length)
  let drop = 0
  for (let n = max; n >= 2; n -= 1) {
    const lead = tWords.slice(0, n)
    if (lead.some((word) => !word)) continue
    const tail = qWords.slice(qWords.length - n)
    if (lead.every((word, i) => word === tail[i])) {
      drop = n
      break
    }
  }
  if (!drop) return raw
  if (drop >= parts.length) return ''
  return parts.slice(drop).join(' ').replace(/^[,.;:!?]+/, '').trim()
}

const EXPLICIT_END_RE = /\b(end (the |this )?interview|stop (the |this )?interview|finish (the |this )?interview|no more questions)\b/i
const SHORT_END_RE = /^(ok(ay)?[,.]?\s+)?(i'?m done|i am done|that'?s all|that is all)[.!]*$/i
/** A short utterance that is only "end the interview", allowing the recogniser's usual mishearings ("and the …"). */
const SHORT_END_COMMAND_RE = /^(please\s+)?(end|and|in|ends?)\s+(the|this)\s+interview[.!]*$/i

/**
 * The candidate wants to END THE WHOLE INTERVIEW. Only an explicit phrase in the last words, or a short reply that
 * is nothing but "I'm done" / "that's all". (It used to match those words anywhere, so an answer containing
 * "...and that's all I handled there" ended the interview.)
 */
export function isEndInterviewRequest(transcript: string): boolean {
  const text = transcript.trim()
  if (!text) return false
  const words = text.split(/\s+/)
  const tail = words.slice(-8).join(' ')
  if (EXPLICIT_END_RE.test(tail)) return true
  return words.length <= 5 && (SHORT_END_RE.test(text) || SHORT_END_COMMAND_RE.test(text))
}

/**
 * A question moves on when (a) the candidate finished answering (speech ended, lips stopped, then a short silence)
 * or pressed "Submit answer", (b) the candidate skipped it ("Skip question" button, or said "next question" /
 * "skip"), (c) the 3:00 answer time ran out (that clock starts only after Ava has finished asking), or
 * (d) NO ANSWER: SILENCE_NUDGE_MS (15 s) with no answer, Ava says she will move on, and after
 * NO_ANSWER_GRACE_MS (5 s) more of silence, counted from when she finished saying it, the question is skipped.
 * Any speech in that time cancels the skip. A real answer in progress (MIN_ANSWER_WORDS or more) is never skipped.
 */
export const SILENCE_NUDGE_MS = 15_000
/** An answer ending in "and / so / because…": check in after this much silence. */
export const CONTINUE_NUDGE_MS = 8_000
/** After that check-in, this much more silence ends the answer. */
export const CONTINUE_AFTER_NUDGE_MS = 5_000
/** Spoken check-in for an answer left hanging. No literal "next question" (the mic is on while it plays). */
export const CONTINUE_NUDGE_SPOKEN = 'Take your time — add anything else you’d like, or pause and we’ll move on.'

/** After the no-answer warning, this much more silence skips the question. */
export const NO_ANSWER_GRACE_MS = 5_000
/** Shown after 15 s of silence. */
export const SILENCE_NUDGE_PROMPT =
  'I haven’t heard an answer yet. Start speaking to answer — otherwise we’ll move to the next question in 5 seconds.'
/** Seconds left on the answer clock when the second (last) nudge is given. */
export const TIME_LEFT_NUDGE_SEC = 30
export const TIME_LEFT_NUDGE_PROMPT = 'About 30 seconds left.'
/** Nothing advances (and Ava does not speak) within this long after the candidate's last words. Equal to the
 *  shortest silenceAdvanceMs; lastSpeechAt is the real last-word time (VAD wait already subtracted). */
export const SPEECH_SETTLE_MS = 1_200
/**
 * The 3:00 ran out while speech recognition is still "capturing" or "transcribing" and there is no transcription
 * promise in flight. Wait this long so a real last sentence can land, then move on anyway. A hung phase with no
 * promise must not keep the same question on screen. An in-flight promise uses TRANSCRIPT_JOIN_MS instead.
 */
export const STUCK_STT_GRACE_MS = 4_000
/** After 3:00, a candidate who is still talking gets this long to finish the sentence. */
export const TIME_UP_SPEAKING_GRACE_MS = 10_000
/** How long submit / voice-complete / said-next / time-up waits for an in-flight transcription. */
export const TRANSCRIPT_JOIN_MS = 18_000
/** A capture that never ends (VAD never fires speech-end) is abandoned so the candidate can type or the clock can move on. */
export const CAPTURE_STUCK_MS = 20_000
/** Text shorter than this is a false start ("um", "okay"), not yet an answer. */
export const MIN_ANSWER_CHARS = 10
/** What Ava SAYS for the silence nudge: the screen shows SILENCE_NUDGE_PROMPT. The spoken line leaves out the
 *  literal "next question" so the microphone (kept on during the nudge) cannot hear Ava give the command. */
export const SILENCE_NUDGE_SPOKEN = 'Take your time — or we’ll move on in five seconds.'

/** Why a question moved on; sent with the saved answer so skips can be diagnosed. 'no-answer' = skipped after
 *  the 15 s + 5 s silence rule (any few words said are still saved). */
export type AdvanceReason = 'submit' | 'voice-complete' | 'said-next' | 'skip' | 'time-up' | 'no-answer' | 'end'
export const ADVANCE_REASONS: readonly AdvanceReason[] = [
  'submit',
  'voice-complete',
  'said-next',
  'skip',
  'time-up',
  'no-answer',
  'end',
]

/** Ensure the candidate gets at least `SPEECH_SETTLE_MS` after a transcript renders before auto-advancing. */
export function effectiveLastSpeechAt(captureEndedAt: number, transcriptArrivedAt = Date.now()): number {
  return Math.max(captureEndedAt, Math.max(0, transcriptArrivedAt - SPEECH_SETTLE_MS))
}

/**
 * Saves the answer before the question moves on: up to `attempts` tries, each with a `timeoutMs` limit. Resolves
 * false when it could not be saved (the caller stays on the question and offers Retry); never advances silently.
 */
export async function saveAnswerBeforeAdvance(
  save: () => Promise<boolean>,
  opts: { attempts?: number; timeoutMs?: number; retryDelayMs?: number } = {},
): Promise<boolean> {
  const attempts = opts.attempts ?? 2
  for (let i = 0; i < attempts; i++) {
    const ok = await Promise.race([
      save().catch(() => false),
      new Promise<boolean>((r) => setTimeout(() => r(false), opts.timeoutMs ?? 4_000)),
    ])
    if (ok) return true
    if (i < attempts - 1) await new Promise((r) => setTimeout(r, opts.retryDelayMs ?? 500))
  }
  return false
}

export type AnswerTickInput = {
  now: number
  /** Live transcript of the answer so far. */
  transcript: string
  sttPhase: 'idle' | 'capturing' | 'transcribing'
  /** Last time speech was heard (0 = never during this question). */
  lastSpeechAt: number
  /** When Ava finished asking the question, i.e. the listening window opened (0 = still asking). */
  answerWindowStartedAt: number
  /** The silence nudge was already given for this question. */
  nudged: boolean
  /** Seconds left on the answer clock (omit when unknown). */
  secondsLeft?: number
  /** The "about 30 seconds left" nudge was already given for this question. */
  timeNudged?: boolean
  /** When the "Moving on…" countdown started (0 / omitted = not running). */
  countdownStartedAt?: number
  /** Ignore spoken commands (Ava is saying a nudge; her own words must not count as "next question"). */
  commandsMuted?: boolean
  /** When Ava FINISHED saying the no-answer warning (0 / omitted = not said yet, or still saying it). */
  nudgeEndedAt?: number
  /** The candidate's lips are moving right now (lipActivity.ts). Omitted / false when there is no face to judge. */
  lipsMoving?: boolean
  /** The face is clearly visible and the lips are still (lipActivity.still): the answer may end a little sooner. */
  lipsStill?: boolean
  /** Last sign of the candidate: voice the VAD heard (even if it transcribed to nothing) or a keystroke. */
  lastActivityAt?: number
  /** The draft has text the candidate typed: never skipped as "no answer" (they press Submit; 3:00 still applies). */
  typedDraft?: boolean
  /** The microphone is muted: no "haven't heard you" warning or skip while it is off. */
  muted?: boolean
  /** When the "take your time" check-in after an unfinished answer was given (0 = not yet). */
  continueNudgedAt?: number
}

export type AnswerTickDecision =
  | 'wait'
  | 'submit-now'
  | 'start-countdown'
  | 'cancel-countdown'
  | 'submit'
  | 'nudge'
  | 'time-nudge'
  | 'no-answer-skip'
  | 'continue-nudge'

/**
 * What the answer loop should do on this tick:
 * - 'submit-now': the candidate said "next question" / "that's my answer" / "skip" (recogniser idle).
 * - 'start-countdown': a voice answer looks complete (voiceAnswerComplete): show the 0.6 s ENDING_COUNTDOWN_LABEL.
 * - 'cancel-countdown': the candidate spoke again during the countdown: keep listening.
 * - 'submit': the countdown ran out with no new speech: submit the voice answer.
 * - 'nudge': SILENCE_NUDGE_MS (15 s) of quiet and no answer yet: Ava warns that she will move on in 5 seconds.
 * - 'no-answer-skip': NO_ANSWER_GRACE_MS (5 s) of quiet after that warning ended, still no answer: skip.
 * - 'time-nudge': TIME_LEFT_NUDGE_SEC left and the candidate is quiet: Ava says TIME_LEFT_NUDGE_PROMPT.
 * - 'wait': keep listening.
 * Lip movement (lipsMoving) holds 'start-countdown' / 'submit' for up to LIP_HOLD_MAX_MS (1.5 s) past the normal
 * silence wait.
 */
export function decideAnswerTick(input: AnswerTickInput): AnswerTickDecision {
  // No listening window yet (Ava still asking, or her voice failed and the watchdog has not opened it): nothing.
  if (!input.answerWindowStartedAt) return 'wait'
  const busy = input.sttPhase === 'capturing' || input.sttPhase === 'transcribing'
  const text = input.transcript.trim()
  const sinceSpeech = input.lastSpeechAt ? input.now - input.lastSpeechAt : Number.POSITIVE_INFINITY
  if (text && answerDoneCommand(text) !== null && !busy && !input.commandsMuted) return 'submit-now'
  const voiceDone = !input.typedDraft && voiceAnswerComplete({
    transcript: text,
    lastSpeechAt: input.lastSpeechAt,
    now: input.now,
    sttPhase: input.sttPhase,
    lipsStill: input.lipsStill,
  })
  // Voice and lips must both have stopped. Lips alone can hold the answer open only briefly after the last word.
  const lipsHold =
    Boolean(input.lipsMoving) &&
    input.lastSpeechAt > 0 &&
    input.now - input.lastSpeechAt < silenceAdvanceMs(text) + LIP_HOLD_MAX_MS
  const complete = voiceDone && !lipsHold
  if (input.countdownStartedAt) {
    if (!complete || input.lastSpeechAt > input.countdownStartedAt) return 'cancel-countdown'
    return input.now - input.countdownStartedAt >= ENDING_COUNTDOWN_MS ? 'submit' : 'wait'
  }
  if (busy || sinceSpeech < SPEECH_SETTLE_MS) return 'wait'
  if (complete) return 'start-countdown'
  // An answer left hanging ("…and so"): check in once, then treat a further quiet spell as the end of the answer
  // (it used to sit in silence until the 3:00 limit).
  if (countWords(text) >= MIN_ANSWER_WORDS && endsWithConnector(text) && !input.typedDraft) {
    if (!input.continueNudgedAt) return sinceSpeech >= CONTINUE_NUDGE_MS ? 'continue-nudge' : 'wait'
    const quietFrom = Math.max(input.continueNudgedAt, input.lastSpeechAt || 0)
    return input.now - quietFrom >= CONTINUE_AFTER_NUDGE_MS ? 'start-countdown' : 'wait'
  }
  if (
    typeof input.secondsLeft === 'number' &&
    input.secondsLeft > 0 &&
    input.secondsLeft <= TIME_LEFT_NUDGE_SEC &&
    !input.timeNudged
  ) {
    return 'time-nudge'
  }
  // A real answer in progress (thinking pause, trailing "and…") is never nudged or skipped; only "no answer yet" is.
  if (countWords(text) >= MIN_ANSWER_WORDS) return 'wait'
  // Typing an answer, or muted: never "I haven't heard you" (they are writing, or chose not to speak yet).
  if (input.typedDraft || input.muted) return 'wait'
  // The quiet clock starts when the question ends and restarts on any sign of the candidate (speech the VAD heard,
  // even if it transcribed to nothing, or typing).
  const quietSince = Math.max(input.answerWindowStartedAt, input.lastSpeechAt || 0, input.lastActivityAt || 0)
  if (!input.nudged) return input.now - quietSince >= SILENCE_NUDGE_MS ? 'nudge' : 'wait'
  const warnedAt = input.nudgeEndedAt || 0
  if (!warnedAt) return 'wait' // Ava is still saying the warning
  const lastSign = Math.max(input.lastSpeechAt || 0, input.lastActivityAt || 0)
  if (lastSign > warnedAt) {
    // They spoke (or typed) after the warning but have not really answered yet ("let me think"): a full window again.
    return input.now - lastSign >= SILENCE_NUDGE_MS ? 'no-answer-skip' : 'wait'
  }
  if (input.lipsMoving) return 'wait' // they may be starting to talk quietly; the 3:00 clock still applies
  return input.now - warnedAt >= NO_ANSWER_GRACE_MS ? 'no-answer-skip' : 'wait'
}

/**
 * Event-driven answer loop: the next moment decideAnswerTick could return something other than 'wait' with no new
 * input (end of the countdown, end of the silence window, the silence nudge). Returns 0 when nothing is scheduled;
 * new speech, a phase change or the answer window opening re-run the loop anyway. The page keeps a slow safety poll
 * for the answer clock / time-up.
 */
export function answerTickWakeAt(input: AnswerTickInput): number {
  if (!input.answerWindowStartedAt) return 0
  if (input.countdownStartedAt) return input.countdownStartedAt + ENDING_COUNTDOWN_MS
  if (input.sttPhase !== 'idle') return 0
  const text = input.transcript.trim()
  const words = countWords(text)
  const times: number[] = []
  if (input.lastSpeechAt && words >= MIN_ANSWER_WORDS && !endsWithConnector(text)) {
    times.push(input.lastSpeechAt + Math.max(SPEECH_SETTLE_MS, answerSilenceMs(text, input.lipsStill)))
  }
  const lastSign = Math.max(input.lastSpeechAt || 0, input.lastActivityAt || 0)
  // Only schedule the unanswered silence nudge / skip timer while no spoken answer has started yet;
  // otherwise shouldSuppressNoAnswerAdvance ignores it and returning a past timestamp would spin ticks at 15ms.
  const quietTracked = words === 0 && !input.lastSpeechAt && !input.typedDraft && !input.muted
  if (quietTracked && !input.nudged) {
    times.push(Math.max(input.answerWindowStartedAt, lastSign) + SILENCE_NUDGE_MS)
  }
  if (quietTracked && input.nudged && input.nudgeEndedAt) {
    times.push(lastSign > input.nudgeEndedAt ? lastSign + SILENCE_NUDGE_MS : input.nudgeEndedAt + NO_ANSWER_GRACE_MS)
  }
  // An answer left hanging ("…and so"): the check-in, then the end after it.
  if (input.lastSpeechAt && words >= MIN_ANSWER_WORDS && endsWithConnector(text) && !input.typedDraft) {
    times.push(
      input.continueNudgedAt
        ? Math.max(input.continueNudgedAt, input.lastSpeechAt) + CONTINUE_AFTER_NUDGE_MS
        : input.lastSpeechAt + CONTINUE_NUDGE_MS,
    )
  }
  // Lips holding the end of an answer: look again shortly.
  if (input.lipsMoving && input.lastSpeechAt && words >= MIN_ANSWER_WORDS) times.push(input.now + 200)
  const future = times.filter((t) => t > 0)
  return future.length ? Math.min(...future) : 0
}

/**
 * The 3:00 ran out: move on, but not within SPEECH_SETTLE_MS of their last words, and not if no listening window
 * was opened. A capturing/transcribing phase with no transcription promise that lasts past STUCK_STT_GRACE_MS
 * still moves on. While a promise is in flight this returns false; the caller submits into TRANSCRIPT_JOIN_MS.
 */
export function timeUpCanAdvance(input: {
  now: number
  lastSpeechAt: number
  sttPhase: 'idle' | 'capturing' | 'transcribing'
  answerWindowStartedAt: number
  /** When the current capturing/transcribing phase started. Omit when idle. */
  phaseSince?: number
  /** Moonshine transcribeAudio is still running. The 4 s grace does not apply. */
  transcribeInFlight?: boolean
  /** The VAD is inside a speech segment right now: the candidate is mid-sentence. */
  vadSpeaking?: boolean
  /** When the 3:00 ran out. */
  timeUpAt?: number
}): boolean {
  if (!input.answerWindowStartedAt) return false
  if (input.transcribeInFlight) return false
  // Mid-sentence when the time ran out: let the sentence finish (up to TIME_UP_SPEAKING_GRACE_MS) so it is
  // transcribed and kept. It used to be cut off and thrown away, with the next question starting over the candidate.
  if (input.vadSpeaking && input.timeUpAt && input.now - input.timeUpAt < TIME_UP_SPEAKING_GRACE_MS) return false
  const quiet = !input.lastSpeechAt || input.now - input.lastSpeechAt >= SPEECH_SETTLE_MS
  if (input.sttPhase === 'idle') return quiet
  const since = input.phaseSince || input.lastSpeechAt
  if (!since) return true
  return quiet && input.now - since >= STUCK_STT_GRACE_MS
}

/**
 * The last turn ("Thank you for your time today…") is a goodbye, not a question: it gets no "Question N" label, no
 * answer timer and no listening window; the interview finishes once Ava has said it.
 */
export function isClosingStatement(q: { focus?: string | null } | null | undefined): boolean {
  const focus = String(q?.focus ?? '')
  return focus === 'structured-closing' || focus === 'pending-closing'
}

/** The question the answer loop and the answer clock must read: the live list, at the live index. */
export function questionAtTick<T>(questions: readonly T[] | null | undefined, index: number): T | undefined {
  if (!questions || index < 0 || index >= questions.length) return undefined
  return questions[index]
}

/**
 * True when the question now at this index is a goodbye. The tick must not nudge and the answer clock must not run.
 * Callers pass the list they hold now (a ref), not the list captured when the interval started.
 */
export function isClosingQuestionAt(
  questions: readonly { focus?: string | null }[] | null | undefined,
  index: number,
): boolean {
  return isClosingStatement(questionAtTick(questions, index))
}

/**
 * The 3:00 answer clock runs only while the answer window is open: it starts when Ava has finished asking (so a
 * slow or stuck voice never eats the candidate's time) and it never runs for the closing line.
 */
export function answerClockRunning(input: { answerWindowStartedAt: number; aiSpeaking: boolean; closing: boolean }): boolean {
  return !input.closing && !input.aiSpeaking && input.answerWindowStartedAt > 0
}
