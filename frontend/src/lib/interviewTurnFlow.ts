/**
 * Turn-loop decisions taken out of InterviewPage so they can be tested: which acknowledgement the interviewer says
 * (and that it is said once per question, B5), what answer text is sent (never an empty one over a saved answer, B1), what
 * happens to words spoken after the answer was sent (B7), what is prefetched next, and how the answer save and the
 * next-question request run in parallel (step 3).
 */
import type { AdvanceReason } from './answerTiming'
import { stripAnswerDoneCommand } from './answerTiming'
import { activeInterviewerOrDefault } from './interviewerPersona'

/** Short acknowledgements, downloaded once in the lobby and played from memory. */
export const ACK_LINES = ['Thank you.', 'Got it.', 'Okay, thanks.'] as const

/** Said instead of "Thank you." when the question was skipped or nothing was said: never thank an empty answer. */
export const MOVE_ON_LINE = 'Okay, let’s move on.'

/** A different acknowledgement from the previous one (so the interviewer does not repeat it every turn). */
export function pickAckLine(previous: string | null | undefined, rand: () => number = Math.random): string {
  const choices = ACK_LINES.filter((line) => line !== previous)
  const pool = choices.length ? choices : [...ACK_LINES]
  return pool[Math.min(pool.length - 1, Math.floor(rand() * pool.length))]
}

/** B5: the acknowledgement is said once per question, never again on automatic or manual retries of the same one. */
export function shouldSpeakAck(ackedForIndex: number | null, index: number): boolean {
  return ackedForIndex !== index
}

/**
 * The answer text to send for this question. A skip sends '' and a voice answer its transcript without the "next
 * question" command, but never '' when this question already has a saved non-empty answer (B1: after a failed
 * next-question load, Skip / Submit used to overwrite the saved answer with an empty one).
 */
export function answerToSend(input: { reason: AdvanceReason; draft: string; savedAnswer?: string | null }): string {
  const saved = String(input.savedAnswer ?? '').trim()
  const fresh = input.reason === 'skip' ? '' : stripAnswerDoneCommand(input.draft)
  if (!fresh.trim() && saved) return saved
  return fresh
}

/**
 * B7: words that arrive after the answer was taken for sending. They are held, not added to the sent answer. If the
 * question then stays on screen (save or next-question failure) they are appended to the draft so nothing is lost;
 * if the interview moves on they are dropped (the answer was already final; the next question is coming).
 */
export function mergeLateWords(draft: string, late: string): string {
  const a = draft.trim()
  const b = late.trim()
  if (!b) return a
  return a ? `${a} ${b}` : b
}

/** Where a transcript segment goes: into the live answer, or held as late words while the answer is being sent. */
export function routeTranscriptSegment(answerTaken: boolean): 'answer' | 'late' {
  return answerTaken ? 'late' : 'answer'
}

type SpokenQuestion = { text?: string | null; focus?: string | null } | null | undefined

/**
 * Exactly what the interviewer says for the question at `index` (the first one is introduced, in the session
 * persona's name). Prefetch keys must match it.
 */
export function questionSpokenText(
  question: SpokenQuestion,
  index: number,
  firstName: string,
  interviewerName: string = activeInterviewerOrDefault().name,
  options: { resumed?: boolean; seed?: string } = {},
): string {
  const text = String(question?.text ?? '').trim()
  if (!text) return ''
  // Back after a reload / crash: say where we are instead of starting cold on question N.
  if (options.resumed && index > 0) return `Welcome back, ${firstName}. Let’s pick up from question ${index + 1}. ${text}`
  return index === 0 ? `${openingGreeting(firstName, interviewerName, options.seed)} ${text}` : text
}

/** How the interviewer opens the call: one of a few natural greetings, fixed per interview (seed = session id). */
export function openingGreeting(firstName: string, interviewerName: string, seed = ''): string {
  const greetings = [
    `Hello ${firstName}, I’m ${interviewerName}. Thanks for joining me today.`,
    `Hi ${firstName}, I’m ${interviewerName}, and I’ll be your interviewer today.`,
    `Welcome, ${firstName}. I’m ${interviewerName} — it’s good to meet you.`,
    `Hi ${firstName}, ${interviewerName} here. Let’s start with a little about you.`,
  ]
  let h = 0
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0
  return greetings[seed ? h % greetings.length : 0]
}

function isDeferred(q: SpokenQuestion): boolean {
  const focus = String(q?.focus ?? '')
  return focus === 'pending-fallback' || focus === 'pending-closing' || focus === 'pending'
}

/**
 * The line to prefetch while the candidate answers question `index`: the next question when its text is already
 * known (pre-generated or the fixed closing). Null for a question generated later (/next) or past the end.
 */
export function nextPrefetchText(questions: readonly SpokenQuestion[], index: number, firstName: string): string | null {
  const next = questions[index + 1]
  if (!next || isDeferred(next)) return null
  const text = String(next.text ?? '').trim()
  if (text.length < 24) return null
  return questionSpokenText(next, index + 1, firstName)
}

export type AdvanceOutcome<Q> =
  | { kind: 'save-failed' }
  | { kind: 'next'; question: Q | null }
  | { kind: 'next-failed'; error: unknown }

/**
 * Saves the answer and, for a question generated live, loads the next one AT THE SAME TIME (step 3: it used to wait
 * for the save and for "Thank you." first). The interview only moves on when BOTH succeeded: an unsaved answer never
 * advances, and a failed next-question load keeps the candidate on the question (the caller keeps the draft).
 * `fetchNext` null = the next question is already known.
 */
export async function advanceAfterAnswer<Q>(deps: {
  save: () => Promise<boolean>
  fetchNext: (() => Promise<Q>) | null
}): Promise<AdvanceOutcome<Q>> {
  const nextPromise = deps.fetchNext ? deps.fetchNext() : null
  // Never an unhandled rejection when the save fails first and the result is ignored.
  nextPromise?.catch(() => undefined)
  const saved = await deps.save().catch(() => false)
  if (!saved) return { kind: 'save-failed' }
  if (!nextPromise) return { kind: 'next', question: null }
  try {
    return { kind: 'next', question: await nextPromise }
  } catch (error) {
    return { kind: 'next-failed', error }
  }
}

/** Shown (with Retry) when the next question could not be loaded; the answer and the draft stay. */
export const NEXT_QUESTION_FAILED_MESSAGE = 'Couldn’t load the next question — your answer is saved.'
