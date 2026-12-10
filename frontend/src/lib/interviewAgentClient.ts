import { readStoredInterviewInvite } from './interviewInviteGate'
/**
 * HireRight Interview Agent Client
 * Client-side Gemini helpers (default gemini-3.5-flash-lite; server is source of truth for interviews).
 * Generates interactive, resume-tailored questions and rubric scoring.
 */
import type { Question } from './interviewEngine'
import type { InterviewConsent } from './interviewConsent'
import type { AnswerAnalysis, IntegrityLogEvent, InterviewResult, SavedProfile } from './store'
import { apiFetch } from './api'
import { defaultInterviewer, interviewerFromServer, type InterviewerPersona } from './interviewerPersona'
import { ensureApiSession } from './apiSession'
import { clientLlmAllowed } from './clientLlm'
import { hasValidResumeForInterview } from './interviewReadiness'
import { readInviteInterviewContext } from './interviewInviteGate'
import { candidateFullName, getUser, resolveCandidateName } from './store'
import { INTERVIEW_TURN_COUNT } from './adaptiveInterview'
import {
  generateAdaptiveQuestionClient,
  resolveInterviewTotalTurns,
  summarizeProfileForQuestions,
} from './interviewQuestionGeneration'
import { interviewLlmRequiredError } from './interviewLlmErrors'
import {
  buildResumeInterviewQuestions,
  runLocalInterviewScore,
} from './localInterview'

function enrichProfileForAgent(profile: SavedProfile | null): SavedProfile | null {
  if (!profile) return null
  const display = resolveCandidateName(profile, getUser()) || candidateFullName()
  const resolved = display && display !== 'Candidate' ? display : ''
  if (!resolved) return profile
  return {
    ...profile,
    fullName: resolved,
    name: resolved,
  }
}

function candidateFirstName(profile: SavedProfile | null): string {
  const full = profile ? resolveCandidateName(profile, getUser()) : candidateFullName()
  if (!full || full === 'Candidate') return 'there'
  return full.trim().replace(/\s+/g, ' ')
}

const GEMINI_API_KEY = clientLlmAllowed() ? import.meta.env.VITE_GEMINI_API_KEY || '' : ''
const GEMINI_BASE_URL = (
  typeof window !== 'undefined' && clientLlmAllowed()
    ? '/ai-proxy'
    : import.meta.env.VITE_GEMINI_BASE_URL ||
      'https://generativelanguage.googleapis.com/v1beta/openai'
).replace(/\/$/, '')
const GEMINI_FLASH_LITE =
  import.meta.env.VITE_PRIMARY_MODEL || 'gemini-3.5-flash-lite'
const GEMINI_MODEL = GEMINI_FLASH_LITE

/** Error name thrown when /api/interview/start answers 402: the candidate must pay for a retake first. */
export const RETAKE_PAYMENT_REQUIRED_ERROR = 'RetakePaymentRequiredError'

/** Error name thrown when starting an interview without a parsed/uploaded resume. */
export const RESUME_REQUIRED_ERROR = 'ResumeRequiredError'

/** Error name thrown when starting an interview before onboarding tasks are completed. */
export const ONBOARDING_INCOMPLETE_ERROR = 'OnboardingIncompleteError'

export type InterviewStartResponse = {
  sessionId: string | null
  agent: string
  /** The interviewer for this session (name, gender, voice): fixed for the whole session, reloads included. */
  persona?: InterviewerPersona
  llm: boolean
  total: number
  questions: Question[]
  question: Question
  offline?: boolean
  adaptive?: boolean
  /** Stable per session — rotates concepts/skills when the same résumé is interviewed again. */
  varietySeed?: string
  /** Job-link interview with the JD-first question mix (backend interview_jd_plan). */
  jdFirst?: boolean
  /** Time budget for the whole interview (20 for JD-first interviews). */
  durationMinutes?: number
  /** The candidate came back to an interview already in progress (reload / crash): continue, don't restart. */
  resumed?: boolean
  /** Resume point: first unanswered question and the answers the server already recorded. */
  questionIndex?: number
  answers?: string[]
  history?: { question: Question; answer: string }[]
  /** An earlier attempt at this interview ended unfinished (shown to the candidate). */
  previousAttempt?: { status: string; answered: number; message: string } | null
}

/** Error name when /api/interview/start answers 409 INTERVIEW_BOOKED: a booked slot has not opened yet. */
export const INTERVIEW_BOOKED_ERROR = 'InterviewBookedError'

export type InterviewBooking = {
  token: string
  jobId?: string | null
  applicationId?: string | null
  jobTitle?: string
  scheduledStart: string
  scheduledEnd: string
  status: 'too_early' | 'open'
  inviteUrl?: string
}

export class InterviewBookedError extends Error {
  booking: InterviewBooking | null
  serverNow?: string
  constructor(message: string, booking: InterviewBooking | null, serverNow?: string) {
    super(message)
    this.name = INTERVIEW_BOOKED_ERROR
    this.booking = booking
    this.serverNow = serverNow
  }
}

/** The candidate's booked slot from the server (works in any tab / device). null when none or offline. */
export async function fetchInterviewBooking(): Promise<{ booking: InterviewBooking | null; serverNow?: string } | null> {
  try {
    const res = await apiFetch('/api/interview/booking', { background: true })
    if (!res.ok) return null
    const data = (await res.json()) as { booking?: InterviewBooking | null; serverNow?: string }
    return { booking: data.booking ?? null, serverNow: data.serverNow }
  } catch {
    return null
  }
}

/**
 * "Enter interview room": only now does the interview count (the free career interview or a paid credit is claimed
 * on the server). Opening the waiting room never claims it.
 */
export async function enterInterviewSession(sessionId: string): Promise<void> {
  const res = await apiFetch('/api/interview/enter', {
    method: 'POST',
    background: true,
    body: JSON.stringify({ sessionId }),
  })
  if (res.ok) return
  const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string }
  const err = new Error(data.error || 'We couldn’t open your interview. Please try again.')
  if (res.status === 402 || data.code === 'RETAKE_PAYMENT_REQUIRED') err.name = RETAKE_PAYMENT_REQUIRED_ERROR
  else if (data.code) err.name = data.code
  throw err
}

export type RecordAnswerOutcome = {
  ok: boolean
  status: number
  terminal?: boolean
  rateLimited?: boolean
}

const RECORD_ANSWER_TIMEOUT_MS = 8_000

/** Detailed version used by the durable background outbox to distinguish terminal 4xx vs transient retries. */
export async function recordInterviewAnswerDetailed(options: {
  sessionId: string | null
  questionIndex: number
  question: Question
  answer: string
  advanceReason?: string
}): Promise<RecordAnswerOutcome> {
  if (!isServerInterviewSession(options.sessionId)) {
    return { ok: false, status: 0, terminal: true }
  }
  try {
    const res = await apiFetch('/api/interview/answer', {
      method: 'POST',
      background: true,
      signal: AbortSignal.timeout(RECORD_ANSWER_TIMEOUT_MS),
      body: JSON.stringify(options),
    })
    if (res.ok) return { ok: true, status: res.status }
    const terminal = res.status === 400 || res.status === 404 || res.status === 409 || res.status === 410
    return {
      ok: false,
      status: res.status,
      terminal,
      rateLimited: res.status === 429,
    }
  } catch {
    return { ok: false, status: 0, terminal: false }
  }
}

/** Stores one answer on the server as it is given, so a reload resumes with it. Best effort, never blocks. */
export async function recordInterviewAnswer(options: {
  sessionId: string | null
  questionIndex: number
  question: Question
  answer: string
  /** Why the question moved on (answerTiming.AdvanceReason), stored with the turn for diagnosis. */
  advanceReason?: string
}): Promise<boolean> {
  const out = await recordInterviewAnswerDetailed(options)
  return out.ok
}

export type JobLinkedInterviewMeta = {
  applicationId?: string
  jobId?: string
  organizationId?: string
}

export type IntegritySnapshot = {
  faceViolations: number
  singlePersonOk: boolean
  maxFacesSeen: number
  banned?: boolean
  banReason?: string
  /** "Continue without camera" was chosen in the lobby: the server skips the "no face" penalty. */
  cameraOffByChoice?: boolean
  sideLookWarnings?: number
  tooFarWarnings?: number
  /** Debounced "another person on camera" incidents (one per continuous period) and their total length. */
  multiplePeopleIncidents?: number
  multiplePeopleSeconds?: number
  logs?: IntegrityLogEvent[]
  /** Sent to API on score; processed into integrity.proctoring server-side. */
  flaggedSections?: import('./store').InterviewFlagSection[]
}

/** Check whether Gemini is live and operational */
export async function checkLlmStatus(): Promise<{
  active: boolean
  model: string
  provider: string
  message: string
}> {
  // 1. First check if backend server is reporting status
  try {
    const res = await fetch('/api/llm-status')
    if (res.ok) {
      const data = await res.json()
      if (data.active) return data
    }
  } catch {
    // backend offline, check direct API
  }

  // 2. Direct ping to AI gateway (development only)
  if (!clientLlmAllowed() || !GEMINI_API_KEY) {
    return {
      active: false,
      model: 'server-api',
      provider: 'HireRight API',
      message: 'Use the Node API for LLM in production (or set VITE_GEMINI_API_KEY).',
    }
  }

  try {
    const directRes = await fetch(`${GEMINI_BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${GEMINI_API_KEY}`,
        'x-goog-api-key': GEMINI_API_KEY,
      },
      body: JSON.stringify({
        model: GEMINI_FLASH_LITE,
        messages: [{ role: 'user', content: 'Ping' }],
        max_tokens: 5,
      }),
    })

    if (directRes.ok) {
      return {
        active: true,
        model: GEMINI_FLASH_LITE,
        provider: 'Google Gemini',
        message: `Google Gemini (${GEMINI_FLASH_LITE}) is LIVE and calibrated with candidate profile.`,
      }
    }
  } catch {
    // direct ping failed
  }

  return {
    active: false,
    model: 'local-agent',
    provider: 'Local Resume Agent',
    message: 'Running in local resume-matching mode.',
  }
}

/**
 * Start an interview session with the AI interviewer (the server picks the session's persona).
 * Tries Google Gemini AI, falling back smoothly to local resume questions.
 */
export type InterviewStartOptions = {
  jobDescription?: string
  explicitRoleTrack?: boolean
  jobId?: string
  applicationId?: string
  organizationId?: string
  questionMode?: 'employer' | 'individual_jd' | 'resume_only' | 'vendor_jd'
  primarySkills?: string[]
  atsScore?: number
  jdMatchScore?: number
  /** Candidate's recording / face-tracking / AI-scoring consent. The server refuses to start without it. */
  consent?: InterviewConsent
}

const INTERVIEW_START_TIMEOUT_MS = 90_000

/** Client-generated ids (offline fallbacks) have no server session to sync review events or recordings to. */
export function isServerInterviewSession(sessionId: string | null | undefined): sessionId is string {
  return Boolean(sessionId) && !/^(local|gemini|session)-/.test(sessionId!)
}

export async function startInterviewSession(
  role: string,
  level: string,
  profile: SavedProfile | null,
  options?: InterviewStartOptions | string,
  explicitRoleTrackLegacy?: boolean,
): Promise<InterviewStartResponse> {
  const opts: InterviewStartOptions =
    typeof options === 'string'
      ? { jobDescription: options, explicitRoleTrack: explicitRoleTrackLegacy }
      : options || {}
  const jobDescription = opts.jobDescription
  const explicitRoleTrack = opts.explicitRoleTrack
  const inviteToken = readStoredInterviewInvite()?.token
  const isVendorJob = Boolean(opts.jobId || opts.applicationId || inviteToken)
  const agentProfile = enrichProfileForAgent(profile)
  await ensureApiSession()

  // 1. Try backend server if running
  try {
    const res = await apiFetch('/api/interview/start', {
      method: 'POST',
      // The lobby shows its own join progress.
      background: true,
      // LLM question generation + session save can outlast apiFetch's default timeout; aborting
      // early drops the candidate into an offline session that cannot save review events or video.
      signal: AbortSignal.timeout(INTERVIEW_START_TIMEOUT_MS),
      body: JSON.stringify({
        role,
        level,
        profile: agentProfile,
        inviteToken,
        jobDescription,
        adaptive: true,
        explicitRoleTrack: Boolean(explicitRoleTrack),
        jobId: opts.jobId,
        applicationId: opts.applicationId,
        organizationId: opts.organizationId,
        questionMode: opts.questionMode,
        primarySkills: opts.primarySkills,
        atsScore: opts.atsScore,
        jdMatchScore: opts.jdMatchScore,
        consent: opts.consent,
      }),
    })
    const data = await res.json().catch(() => ({} as Record<string, unknown>))
    if ((data as { code?: string }).code === 'CONSENT_REQUIRED') {
      // Never fall back to an offline session when consent is missing.
      const consentErr = new Error(String((data as { error?: string }).error || 'Consent is required to start the interview.'))
      consentErr.name = 'ConsentRequiredError'
      throw consentErr
    }
    if ((data as { code?: string }).code === 'RESUME_REQUIRED') {
      const resumeErr = new Error(
        String(
          (data as { error?: string }).error ||
            'Upload your resume before starting the interview — questions are tailored from your resume.',
        ),
      )
      resumeErr.name = RESUME_REQUIRED_ERROR
      throw resumeErr
    }
    if ((data as { code?: string }).code === 'ONBOARDING_INCOMPLETE') {
      const onboardingErr = new Error(
        String(
          (data as { error?: string }).error ||
            'Complete your onboarding profile and upload your resume before starting the interview.',
        ),
      )
      onboardingErr.name = ONBOARDING_INCOMPLETE_ERROR
      throw onboardingErr
    }
    if (res.status === 409 && (data as { code?: string }).code === 'INTERVIEW_BOOKED') {
      // A booked slot that has not opened: the server enforces the lock in every tab. Never go offline.
      const d = data as { error?: string; booking?: InterviewBooking; serverNow?: string }
      throw new InterviewBookedError(d.error || 'Your interview is booked. It opens at your scheduled time.', d.booking ?? null, d.serverNow)
    }
    if (res.status === 402 || (data as { code?: string }).code === 'RETAKE_PAYMENT_REQUIRED') {
      // The free interview is used up: never fall back to an offline session (it would not be saved or scored).
      const payErr = new Error(
        String((data as { error?: string }).error || 'You have used your free interview. Retakes are paid.'),
      )
      payErr.name = RETAKE_PAYMENT_REQUIRED_ERROR
      throw payErr
    }
    if (res.ok) {
      const adaptive = data.adaptive !== false && Boolean(data.adaptive ?? data.mode === 'adaptive')
      const questions = data.questions as Question[] | undefined
      const totalTurns =
        typeof data.total === 'number' && data.total > 0
          ? data.total
          : adaptive
            ? INTERVIEW_TURN_COUNT
            : Array.isArray(questions)
              ? questions.length
              : 1
      const batchPreloaded =
        adaptive &&
        Array.isArray(questions) &&
        questions.length >= totalTurns &&
        Boolean(questions[0]?.text && questions[0].text.length >= 24)
      const hasQuestions =
        Array.isArray(questions) &&
        (adaptive ? batchPreloaded || questions.length >= 1 : questions.length >= 3)
      if (hasQuestions) {
        const varietySeed =
          typeof data.varietySeed === 'string' && data.varietySeed.trim()
            ? data.varietySeed.trim()
            : typeof crypto !== 'undefined' && crypto.randomUUID
              ? crypto.randomUUID().slice(0, 16)
              : String(Date.now())
        const serverFirst =
          (data.question as Question | undefined)?.text?.length
            ? (data.question as Question)
            : questions![0]
        let firstQuestions: Question[] =
          adaptive && (batchPreloaded || data.resumed === true) ? questions! : adaptive ? [serverFirst] : questions!
        if (
          adaptive &&
          !batchPreloaded &&
          data.resumed !== true &&
          (!serverFirst?.text || serverFirst.text.length < 24) &&
          clientLlmAllowed()
        ) {
          const llmFirst = await generateAdaptiveQuestionClient({
            profile: agentProfile,
            role,
            level,
            jobDescription,
            history: [],
            lastAnswer: '',
            varietySeed,
          })
          if (llmFirst?.text) firstQuestions = [llmFirst]
        } else if (adaptive && !batchPreloaded && (!serverFirst?.text || serverFirst.text.length < 24)) {
          throw interviewLlmRequiredError()
        }
        const llmAgent =
          data.agent === 'llm' ||
          data.llm ||
          data.agent === 'llm-adaptive' ||
          data.agent === 'vendor-jd-llm' ||
          firstQuestions[0]?.focus === 'adaptive-llm'
        return {
          sessionId: (data.sessionId as string) || `session-${Date.now().toString(36)}`,
          agent: llmAgent
            ? 'AI interviewer · Google Gemini · adaptive'
            : (data.agent as string) || 'AI interviewer · adaptive agent',
          persona: interviewerFromServer(data.persona),
          llm: Boolean(llmAgent),
          total: totalTurns,
          questions: firstQuestions,
          question: firstQuestions[0],
          offline: false,
          adaptive,
          varietySeed,
          jdFirst: data.jdFirst === true,
          durationMinutes: typeof data.durationMinutes === 'number' ? data.durationMinutes : undefined,
          resumed: data.resumed === true,
          questionIndex: typeof data.questionIndex === 'number' ? data.questionIndex : 0,
          answers: Array.isArray(data.answers) ? (data.answers as string[]) : undefined,
          history: Array.isArray(data.history) ? (data.history as { question: Question; answer: string }[]) : undefined,
          previousAttempt: (data.previousAttempt as InterviewStartResponse['previousAttempt']) ?? null,
        }
      }
      if (isVendorJob) {
        throw new Error(
          String((data as { error?: string }).error || 'Interview start returned no questions.'),
        )
      }
    } else if (isVendorJob) {
      throw new Error(
        String((data as { error?: string }).error || `Interview start failed (${res.status})`),
      )
    }
  } catch (err) {
    if (
      isVendorJob ||
      (err instanceof Error &&
        (err.name === 'ConsentRequiredError' ||
          err.name === RETAKE_PAYMENT_REQUIRED_ERROR ||
          err.name === INTERVIEW_BOOKED_ERROR ||
          err.name === RESUME_REQUIRED_ERROR ||
          err.name === ONBOARDING_INCOMPLETE_ERROR))
    ) {
      throw err
    }
    console.warn('[interview] server start failed — continuing offline (no video/review sync):', err)
  }

  const localInviteResume = readInviteInterviewContext()?.resumeText
  if (!hasValidResumeForInterview(agentProfile, localInviteResume)) {
    const resumeErr = new Error(
      'Upload your resume and complete your onboarding profile before starting the interview — questions are tailored from your resume.',
    )
    resumeErr.name = RESUME_REQUIRED_ERROR
    throw resumeErr
  }

  const offlineTotalTurns = resolveInterviewTotalTurns(
    agentProfile,
    level,
    summarizeProfileForQuestions(agentProfile),
    role,
  )

  // 2. Direct adaptive question (one LLM call — same spec as server)
  if (clientLlmAllowed()) {
    const firstLlm = await generateAdaptiveQuestionClient({
      profile: agentProfile,
      role,
      level,
      jobDescription,
      history: [],
      lastAnswer: '',
    })
    if (firstLlm) {
      return {
        sessionId: `gemini-${Date.now().toString(36)}`,
        agent: 'AI interviewer · adaptive LLM (client)',
        // No server session: the default persona, whose voice is the server's default voice.
        persona: defaultInterviewer(),
        llm: true,
        total: offlineTotalTurns,
        questions: [firstLlm],
        question: firstLlm,
        offline: true,
        adaptive: true,
      }
    }
  }

  // Candidate-facing: the developer hint (API keys, dev flags) belongs in the console, not on screen.
  console.warn('[interview] no question source: API unreachable and client LLM disabled (VITE_ALLOW_CLIENT_LLM)')
  throw interviewLlmRequiredError(
    'We couldn’t start your interview right now — please try again in a minute.',
  )
}

export async function pingInterviewIntegrity(
  sessionId: string | null,
  faceCount: number,
): Promise<void> {
  if (!sessionId) return
  try {
    await apiFetch('/api/interview/integrity', {
      method: 'POST',
      background: true,
      body: JSON.stringify({ sessionId, faceCount }),
    })
  } catch {
    // client-side integrity still applies
  }
}

export type InterviewTurnResponse = {
  spoken: string
  interactive?: boolean
  agent?: string
}

/**
 * The interviewer acknowledges the answer and bridges to the next question.
 *
 * Built on the device, instantly. It used to POST /api/interview/turn first, but the server only ever returned a
 * fixed phrase that this function discarded, so every answer paid a network round trip for nothing.
 */
export async function processInterviewTurn(options: {
  sessionId: string | null
  role: string
  level: string
  question: Question
  answer: string
  questionIndex: number
  totalQuestions: number
  nextQuestion?: Question
  profile: SavedProfile | null
}): Promise<InterviewTurnResponse> {
  const agentProfile = enrichProfileForAgent(options.profile)
  const first = candidateFirstName(agentProfile)
  const wordCount = options.answer.trim().split(/\s+/).filter(Boolean).length
  let spoken: string
  if (wordCount < 8) {
    spoken = `Thanks ${first}. Add a concrete example from your resume when you can — let's continue. `
  } else if (wordCount < 22) {
    spoken = `Thanks ${first}, I appreciate that. Let's go deeper on the next one. `
  } else {
    spoken = `Great, ${first} — that helps. Let's move on. `
  }
  return { spoken, interactive: false, agent: 'local-bridge' }
}

/**
 * Score interview responses via HireRight API (server uses gemini-3.5-flash-lite).
 */
async function scoreWithGeminiDirect(options: {
  role: string
  level: string
  questions: Question[]
  answers: string[]
  profile: SavedProfile | null
  integrity: IntegritySnapshot
}): Promise<InterviewResult | null> {
  if (!GEMINI_API_KEY) return null

  const qas = options.questions.map((q, i) => ({
    questionNumber: i + 1,
    questionText: q.text,
    category: q.category,
    candidateAnswer: options.answers[i] || '(No response provided)',
    resumeAnchor: q.resumeAnchor || 'General experience',
  }))

  const system = `You are HireRight's chief AI assessment evaluator powered by Google Gemini.
Evaluate the candidate for role ${options.role} (${options.level}) using three internal rubrics (0–100 each):
- Correctness vs question + resume (penalize invented facts)
- Depth: tools, trade-offs, metrics, ownership
- Communication: clarity and STAR-style structure (not grammar/accent)

Per-answer weights vary: technical/skill questions weight correctness+depth ~80% total; project/behavioral questions weight communication higher.

Return ONLY valid JSON. Use these exact four candidate-facing pillar labels (0–100 each, NEVER internal rubric names):
{
  "overall": 85,
  "categories": [
    {"label": "Domain Command", "score": 88},
    {"label": "Analytical Thinking", "score": 84},
    {"label": "Applied Execution", "score": 82},
    {"label": "Narrative Poise", "score": 86}
  ],
  "strengths": ["Specific, personalized bullets from THIS interview only"],
  "improvements": ["Specific, personalized growth bullets from THIS interview only"],
  "resumeFitScore": 88,
  "feedback": "Comprehensive summary evaluation of candidate's technical capability...",
  "answerFeedback": [
    {"score": 88, "feedback": "..."},
    {"score": 82, "feedback": "..."}
  ]
}`

  const user = JSON.stringify({
    role: options.role,
    level: options.level,
    candidateFirstName: candidateFirstName(options.profile),
    candidateFullName:
      (options.profile ? resolveCandidateName(options.profile, getUser()) : candidateFullName()) || 'Candidate',
    resumeSkills: options.profile?.skills || [],
    qas,
  })

  try {
    const res = await fetch(`${GEMINI_BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${GEMINI_API_KEY}`,
        'x-goog-api-key': GEMINI_API_KEY,
      },
      body: JSON.stringify({
        model: GEMINI_MODEL,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        temperature: 0.2,
      }),
    })

    if (!res.ok) return null
    const data = await res.json()
    const content = data.choices?.[0]?.message?.content || ''
    const match = content.match(/\{[\s\S]*\}/)
    if (!match) return null

    const parsed = JSON.parse(match[0])
    const overall = typeof parsed.overall === 'number' ? parsed.overall : 80

    const categories = Array.isArray(parsed.categories) && parsed.categories.length >= 4
      ? parsed.categories.slice(0, 4)
      : [
          { label: 'Domain Command', score: overall },
          { label: 'Analytical Thinking', score: overall },
          { label: 'Applied Execution', score: overall },
          { label: 'Narrative Poise', score: overall },
        ]

    const strengths = Array.isArray(parsed.strengths) ? parsed.strengths.map(String) : []
    const improvements = Array.isArray(parsed.improvements) ? parsed.improvements.map(String) : []

    const answers: AnswerAnalysis[] = options.questions.map((q, i) => {
      const fb = parsed.answerFeedback?.[i]
      const answerText = options.answers[i] || ''
      return {
        question: q.text,
        answer: answerText,
        category: q.category,
        score: typeof fb?.score === 'number' ? fb.score : overall,
        wordCount: answerText.split(/\s+/).filter(Boolean).length,
        keywordsHit: (q.keywords ?? []).filter((k) => answerText.toLowerCase().includes(k.toLowerCase())),
        feedback: fb?.feedback || (answerText.length > 20 ? 'Solid response provided.' : 'Too brief.'),
      }
    })

    return {
      role: options.role,
      level: options.level,
      date: new Date().toISOString(),
      overall,
      categories,
      strengths: strengths.slice(0, 5),
      improvements: improvements.slice(0, 5),
      answers,
      resumeFitScore: typeof parsed.resumeFitScore === 'number' ? parsed.resumeFitScore : overall,
      agent: 'AI interviewer · Google Gemini 2.5 Flash',
      integrity: {
        faceViolations: options.integrity.faceViolations || 0,
        singlePersonOk: options.integrity.singlePersonOk !== false,
        maxFacesSeen: options.integrity.maxFacesSeen || 1,
        banned: options.integrity.banned,
        banReason: options.integrity.banReason,
        sideLookWarnings: options.integrity.sideLookWarnings,
        tooFarWarnings: options.integrity.tooFarWarnings,
        multiplePeopleIncidents: options.integrity.multiplePeopleIncidents,
        multiplePeopleSeconds: options.integrity.multiplePeopleSeconds,
        logs: options.integrity.logs,
      },
    }
  } catch (err) {
    console.warn('[scoreWithGeminiDirect] Error:', err)
    return null
  }
}

/**
 * Score full interview remotely or with direct Google Gemini.
 */
export async function scoreInterviewRemote(options: {
  sessionId: string | null
  role: string
  level: string
  questions: Question[]
  answers: string[]
  profile: SavedProfile | null
  integrity: IntegritySnapshot
}): Promise<InterviewResult> {
  const agentProfile = enrichProfileForAgent(options.profile)
  await ensureApiSession()

  const serverSession = isServerInterviewSession(options.sessionId)
  // 1. Backend scoring (authoritative for live server sessions; retry once on transient failure)
  let serverError: Error | null = null
  for (let attempt = 0; attempt < (serverSession ? 2 : 1); attempt += 1) {
    try {
      const res = await apiFetch('/api/interview/score', {
        method: 'POST',
        // Runs after the candidate has left the room; /interview/complete shows its own "Scoring…" state.
        background: true,
        body: JSON.stringify({
          sessionId: options.sessionId,
          role: options.role,
          level: options.level,
          questions: options.questions,
          answers: options.answers,
          profile: agentProfile,
          integrity: options.integrity,
        }),
      })
      if (res.ok) {
        const data = await res.json()
        if (data.interview) {
          return data.interview as InterviewResult
        }
      }
      const errBody = (await res.json().catch(() => ({}))) as { error?: string }
      serverError = new Error(errBody.error || `Could not score your interview (${res.status}).`)
      if (res.status < 500 && res.status !== 429) break
    } catch (err) {
      serverError = err instanceof Error ? err : new Error('Could not reach the scoring server.')
    }
    if (serverSession && attempt === 0) {
      await new Promise((resolve) => setTimeout(resolve, 600))
    }
  }

  if (serverSession) {
    throw serverError || new Error('We could not save your official interview score. Please retry.')
  }

  // 2. Direct Gemini scoring — dev / explicit offline only. Non-technical interviews stay on the local rubric
  // scorer so a tool/code prompt cannot grade a judgment answer.
  const nonTechnicalInterview = options.questions.some((q) => q.questionModel === 'non_technical')
  if (clientLlmAllowed() && !nonTechnicalInterview) {
    try {
      const scored = await scoreWithGeminiDirect({ ...options, profile: agentProfile })
      if (scored) return scored
    } catch (err) {
      console.warn('[scoreInterviewRemote] Direct score error, falling back to local score:', err)
    }
  }

  // 3. Local interview scoring (offline mode)
  return runLocalInterviewScore({ ...options, profile: agentProfile })
}

/** @deprecated use buildResumeInterviewQuestions */
export function buildLocalResumeQuestions(
  role: string,
  level: string,
  profile: SavedProfile | null,
  jobDescription?: string,
): Question[] {
  return buildResumeInterviewQuestions(role, level, profile, jobDescription)
}
