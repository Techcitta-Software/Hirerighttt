import { attachInterviewContentGuard, looksLikeVirtualCamera, type ContentGuardEvent } from '../lib/interviewContentGuard'
import { ReviewEventTracker, reviewEventsFingerprint, saveReviewEvents } from '../lib/interviewReview'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import {
  mapExperienceToLevel,
  type Question,
} from '../lib/interviewEngine'
import { interviewRoleFromProfile } from '../lib/interviewRole'
import {
  cancelSpeech,
  configureInterviewRecognition,
  getSpeechRecognition,
  interviewAudioConstraints,
  classifySpokenSegment,
  isSpeechRecognitionSupported,
  isSpeechSynthesisSupported,
  applyInterviewerSession,
  clearSpeechCache,
  describeRecognitionError,
  looksLikeEchoOf,
  duckSpeech,
  prefetchSpeech,
  prepareInterviewVoice,
  restoreSpeech,
  speakText,
  speakTextInstant,
  unlockSpeechAudio,
} from '../lib/speech'
import {
  ACK_LINES,
  MOVE_ON_LINE,
  NEXT_QUESTION_FAILED_MESSAGE,
  answerToSend,
  mergeLateWords,
  nextPrefetchText,
  pickAckLine,
  questionSpokenText,
  routeTranscriptSegment,
  shouldSpeakAck,
} from '../lib/interviewTurnFlow'
import {
  FACE_SAMPLE_INTERVAL_MS,
  FaceTracker,
  faceStatusKey,
  preloadFaceTracker,
  type FaceTrackStatus,
} from '../lib/faceTracker'
import {
  evaluateFaceFraming,
  faceFramingKey,
  INITIAL_FACE_FRAMING,
  type FaceFramingResult,
} from '../lib/faceFramingGuide'
import { LipActivityTracker } from '../lib/lipActivity'
import { useActiveInterviewer, useShownInterviewer } from '../lib/interviewerPersona'
import { InterviewProctorEngine } from '../lib/interviewProctorEngine'
import { MultiPersonMonitor, type MultiPersonIncident, type MultiPersonPhase } from '../lib/multiPersonMonitor'
import { MultiPersonNotice } from '../components/interview/MultiPersonNotice'
import { stripProctoringForCandidateView } from '../lib/candidateInterviewResult'
import { reviewEventsToFlagSections } from '../lib/reviewEventsToFlagSections'
import {
  isServerInterviewSession,
  pingInterviewIntegrity,
  scoreInterviewRemote,
  type IntegritySnapshot,
  RETAKE_PAYMENT_REQUIRED_ERROR,
  RESUME_REQUIRED_ERROR,
  ONBOARDING_INCOMPLETE_ERROR,
  INTERVIEW_BOOKED_ERROR,
  InterviewBookedError,
  fetchInterviewBooking,
} from '../lib/interviewAgentClient'
import { buildInterviewConsent, type InterviewConsent } from '../lib/interviewConsent'
import { InterviewRecorder } from '../lib/interviewRecorder'
import {
  formatSlotCountdown,
  inviteAccessFromStored,
  isImmediateInterviewAllowed,
  msUntilSlotOpens,
  readInviteInterviewContext,
  readStoredInterviewInvite,
  storeBookingLock,
} from '../lib/interviewInviteGate'
import {
  applyToJob,
  attachInterviewToApplicant,
  candidateFullName,
  getInterviewResult,
  getProfile,
  getUser,
  isLoggedIn,
  saveInterviewResult,
  type InterviewResult,
} from '../lib/store'
import {
  MAX_ADAPTIVE_QUESTIONS,
  fetchNextAdaptiveQuestion,
  isDeferredAdaptiveQuestion,
  isEndInterviewCommand,
  isPreloadedInterviewQuestion,
} from '../lib/adaptiveInterview'
import {
  clearAnswerOutbox,
  enqueueInterviewAnswer,
  flushInterviewAnswerOutbox,
  getQueuedAnswersMap,
} from '../lib/interviewAnswerOutbox'
import {
  collectInterviewPairs,
  hasSubstantiveInterviewProgress,
} from '../lib/interviewFinish'
import { ensureApiSession } from '../lib/apiSession'
import { pullProfileFromApi } from '../lib/apiSync'
import { evaluateInterviewReadiness, hasValidResumeForInterview } from '../lib/interviewReadiness'
import {
  goToCandidateDashboardAfterInterview,
  goToInterviewReportAfterCompletion,
  leaveInterviewRoom,
  markCandidateOnboardingCompleteAfterInterview,
  markInterviewStartedFlag,
  PENDING_REPORT_UPLOAD_KEY,
} from '../lib/completeOnboardingAfterInterview'
import type { MoonshineVadSttController } from '../lib/moonshineVadStt'
import { shouldStickToWebSpeechFallback } from '../lib/interviewSttFallback'
import { moonshineStt, type MoonshineStatus } from '../lib/moonshineStt'
import {
  chooseGeminiSttPath,
  isGeminiSttEnabled,
  resetGeminiSttState,
} from '../lib/geminiStt'
import {
  isLobbySttReady,
  JOIN_STT_WAIT_WITH_WEB_SPEECH_MS,
  LOBBY_STT_WAIT_CAP_MS,
  lobbyEnterButtonLabel,
  waitForLobbyLocalStt,
  type LobbySttSnapshot,
} from '../lib/interviewLobbySttGate'
import {
  beginLobbySessionPrep,
  enterPreparedSession,
  invalidateLobbySessionPrep,
  lobbySessionPrepKey,
  resumePointFromStart,
  runLobbySessionPrep,
} from '../lib/interviewLobbySessionPrep'
import { displayNameFromSessionProfile } from '../lib/interviewStartContext'
import {
  attachInterviewRoomGuard,
  exitInterviewFullscreen,
  fullscreenDeniedUserMessage,
  integrityEventTypeForViolation,
  requestInterviewFullscreen,
  shouldRequireInterviewFullscreen,
  type InterviewFocusViolation,
} from '../lib/interviewRoomLock'
import { CareerIntelligenceDashboard } from '../components/CareerIntelligenceDashboard'
import { startInterviewFinishJob } from '../lib/interviewFinishJob'
import { clearPendingJob, resolveInterviewJobContext } from '../lib/pendingJobApply'
import { interviewDurationMinutes, isInterviewOverBudget } from '../lib/interviewDuration'
import { HrIcon } from '../components/HrIcon'
import { measureRoomNoiseFloor } from '../lib/micCalibration'
import { clearAnswerDraft, loadAnswerDraft, saveAnswerDraft } from '../lib/answerDraftStore'
import { enqueuePendingRecording } from '../lib/recordingUploadQueue'
import { InterviewerAvatar } from '../components/interview/InterviewerAvatar'
import { MicLevelMeter } from '../components/interview/MicLevelMeter'
import { avatarStateFromRoom } from '../components/interview/interviewerAvatarState'
import {
  ANSWER_SAVED_MESSAGE,
  OFFLINE_ANSWER_MESSAGE,
  PREPARING_AFTER_MS,
  joinHintMessage,
  candidateStartErrorMessage,
  candidateSyncErrorMessage,
  sendWithReconnect,
} from '../lib/candidateMessages'
import { BrandLogo } from '../components/BrandLogo'
import { easeOut } from '../motion/variants'
import styles from './InterviewPage.module.css'
import {
  MIN_ANSWER_CHARS,
  MIN_ANSWER_WORDS,
  countWords,
  ENDING_COUNTDOWN_LABEL,
  SILENCE_NUDGE_PROMPT,
  SILENCE_NUDGE_SPOKEN,
  CONTINUE_NUDGE_SPOKEN,
  TIME_LEFT_NUDGE_PROMPT,
  type AdvanceReason,
  CAPTURE_STUCK_MS,
  answerClockRunning,
  answerTickWakeAt,
  decideAnswerTick,
  effectiveLastSpeechAt,
  isClosingQuestionAt,
  isClosingStatement,
  stripEchoOfQuestion,
  timeUpCanAdvance,
  TRANSCRIPT_JOIN_MS,
  NO_ANSWER_GRACE_MS,
} from '../lib/answerTiming'
import {
  canInterruptSpeechWithCandidate,
  effectiveAnswerSttPhase,
  shouldResumeListeningInsteadOfSubmitting,
  shouldSpeakMidTurnNudge,
  shouldSuppressNoAnswerAdvance,
} from '../lib/answerCompletionGate'

/** Silero VAD + onnxruntime-web JS (~300 KB) load only once the mic stream is ready, not with the page. */
const createMoonshineVadSttController: typeof import('../lib/moonshineVadStt').createMoonshineVadSttController = async (
  handlers,
) => {
  try {
    const mod = await import('../lib/moonshineVadStt')
    return await mod.createMoonshineVadSttController(handlers)
  } catch (err) {
    // Same contract as the module itself: report, resolve null, and the page falls back to Web Speech / typing.
    handlers.onError?.(err instanceof Error ? err.message : 'Voice detection failed to load.')
    return null
  }
}

const createAudioStreamSttController: typeof import('../lib/audioStreamStt').createAudioStreamSttController = async (
  handlers,
) => {
  try {
    const mod = await import('../lib/audioStreamStt')
    return await mod.createAudioStreamSttController(handlers)
  } catch (err) {
    handlers.onError?.(err instanceof Error ? err.message : 'Streaming voice capture unavailable.')
    return null
  }
}

type Stage = 'setup' | 'interview' | 'analyzing' | 'results'

/** Review events (camera / lockdown marks) are sent at most this often, and only when they changed. */
const REVIEW_SYNC_INTERVAL_MS = 20_000
/** Speech that starts this soon after a spoken answer was submitted is appended to that answer. */
const CARRY_OVER_MS = 3_000
/** "Leave now" waits this long for an answer that is still being transcribed. */
const LEAVE_TRANSCRIPT_JOIN_MS = 8_000
/** Shown when speech was heard but could not be made out. */
const DIDNT_CATCH_THAT = 'Sorry, I didn’t catch that — could you say it again?'
/** Automatic save retries before the candidate is asked to press Retry. */
const MAX_AUTO_SAVE_RETRIES = 3
/** After this long on "Saving your answer…" the status says the connection is slow. */
const SLOW_SAVE_NOTICE_MS = 3_000
const QUESTION_SECONDS = 180
/** The acknowledgement never holds up the next question longer than this, even if its playback never reports an end. */
const ACK_MAX_MS = 2_500
/** Silence before an answer counts as finished: answerTiming.silenceAdvanceMs, measured from the real last word
 *  (2.2 s under 25 words, 1.6 s through 60, 1.2 s over 60, 3 s when it sounds unfinished; at least 6 words), then a
 *  0.6 s "keep talking to continue" countdown. */
/** Silence never moves on (owner rule): answerTiming.SILENCE_NUDGE_MS, then Ava nudges once and keeps listening. */

const LOBBY_TIPS = [
  'Only you on camera, facing the screen. Brief glances away are fine.',
  'Stay in fullscreen. Leaving it or switching tabs ends the interview.',
  'Answer out loud and pause when you’re done. Say “end the interview” to finish early.',
]

const INITIAL_FACE_STATUS: FaceTrackStatus = {
  faceCount: 0,
  ok: false,
  label: 'Waiting for your camera…',
  severity: 'warn',
  issue: 'no_face',
  faceAreaRatio: 0,
  yaw: 0,
  lookingForward: false,
}

/**
 * Experience chip on the waiting-room job card: the job's own experience only.
 * Hidden when the job has none, and never the candidate's profile total.
 */
export function waitingRoomJobExperience(
  jobLevel: string | null | undefined,
  profileExperience: string | null | undefined,
): string {
  const job = String(jobLevel || '').trim()
  if (!job) return ''
  const profileExp = String(profileExperience || '').trim()
  if (profileExp && job.toLowerCase() === profileExp.toLowerCase()) return ''
  return job
}

export function InterviewPage() {
  const navigate = useNavigate()
  /** The session's interviewer (server persona): the one name, face and voice used everywhere in the interview. */
  const interviewer = useShownInterviewer()
  const interviewerName = interviewer.name
  /** The lobby shows the interviewer's name only once the session has chosen one (never a name that then changes). */
  const knownInterviewer = useActiveInterviewer()
  const [liveProfile, setLiveProfile] = useState(() => getProfile())
  const profile = liveProfile
  const profileSkills = profile?.skills ?? []
  const inviteContextResume = useMemo(() => readInviteInterviewContext()?.resumeText, [])
  const [syncingReadinessProfile, setSyncingReadinessProfile] = useState(() =>
    Boolean(isLoggedIn() && getUser() && !hasValidResumeForInterview(getProfile(), readInviteInterviewContext()?.resumeText)),
  )
  const interviewReadiness = useMemo(
    () =>
      evaluateInterviewReadiness({
        profile,
        user: getUser(),
        inviteResumeText: inviteContextResume,
      }),
    [profile, inviteContextResume],
  )
  const readinessRedirect = interviewReadiness.ready ? '/onboarding?step=1' : interviewReadiness.redirectTo
  const readinessHasResume = hasValidResumeForInterview(profile, inviteContextResume)

  // The job this interview is for: the apply page / invite, or a job link carried through sign-up or log-in
  // (pendingJobApply) so its JD is preloaded instead of a generic resume interview.
  const targetJobRaw = useMemo(() => resolveInterviewJobContext(), [])
  /** The job as linked when the interview started (after a job-link application was saved: has applicationId). */
  const activeJobRef = useRef(targetJobRaw)
  /** Whole-interview time budget in minutes (20 for a job-link interview); 0 = no budget. */
  const budgetMinutesRef = useRef(0)

  const [stage, setStage] = useState<Stage>('setup')
  const [role] = useState<string>(() => {
    if (targetJobRaw?.role) return targetJobRaw.role
    // The most recent job title exactly as on the resume (never squeezed into a fixed list of roles).
    return interviewRoleFromProfile(profile)
  })
  const [level] = useState<string>(() => {
    if (targetJobRaw?.level) return targetJobRaw.level
    return mapExperienceToLevel(profile?.totalExperience ?? '')
  })
  const [questions, setQuestions] = useState<Question[]>([])
  const [current, setCurrent] = useState(0)
  const [draft, setDraft] = useState('')
  const [secondsLeft, setSecondsLeft] = useState(QUESTION_SECONDS)
  const [result, setResult] = useState<InterviewResult | null>(null)
  const [listening, setListening] = useState(false)
  const [aiSpeaking, setAiSpeaking] = useState(false)
  /** Shown (and spoken) when the candidate is quiet: SILENCE_NUDGE_PROMPT / TIME_LEFT_NUDGE_PROMPT. */
  const [noAnswerNotice, setNoAnswerNotice] = useState('')
  const [advancing, setAdvancing] = useState(false)
  /** Saving has taken more than SLOW_SAVE_NOTICE_MS: say so instead of an unexplained wait. */
  const [slowSave, setSlowSave] = useState(false)
  /** "Leave" was pressed once: ask before ending the interview (an accidental click used to end it at once). */
  const [leaveConfirm, setLeaveConfirm] = useState(false)
  /** Live seconds left before an unanswered question is skipped (null = no skip pending). */
  const [skipCountdown, setSkipCountdown] = useState<number | null>(null)
  const [skipWarnedAt, setSkipWarnedAt] = useState(0)
  useEffect(() => {
    if (!skipWarnedAt) {
      setSkipCountdown(null)
      return
    }
    const update = () => {
      // Any sign of the candidate after the warning cancels the countdown (the skip rule restarts its 15 s).
      const lastSign = Math.max(lastSpeechAtRef.current, lastActivityAtRef.current)
      if (
        lastSign > skipWarnedAt ||
        draftRef.current.trim() ||
        sttPhaseRef.current !== 'idle' ||
        moonshineVadRef.current?.isSpeaking()
      ) {
        setSkipCountdown(null)
        return
      }
      setSkipCountdown(Math.max(0, Math.ceil((skipWarnedAt + NO_ANSWER_GRACE_MS - Date.now()) / 1000)))
    }
    update()
    const id = window.setInterval(update, 250)
    return () => window.clearInterval(id)
  }, [skipWarnedAt])
  useEffect(() => {
    if (!advancing) {
      setSlowSave(false)
      return
    }
    const id = window.setTimeout(() => setSlowSave(true), SLOW_SAVE_NOTICE_MS)
    return () => window.clearTimeout(id)
  }, [advancing])
  const [camOn, setCamOn] = useState(true)
  const [micOn, setMicOn] = useState(true)
  const [streamReady, setStreamReady] = useState(false)
  const [deviceError, setDeviceError] = useState('')
  const [retakePaymentRequired, setRetakePaymentRequired] = useState(false)
  const [readinessBlocked, setReadinessBlocked] = useState(false)
  const [skipCamera, setSkipCamera] = useState(false)
  const [showTypeFallback, setShowTypeFallback] = useState(false)
  const [mediaBusy, setMediaBusy] = useState(false)
  const [checklist, setChecklist] = useState([false])
  const interviewLockRequireFullscreenRef = useRef(false)
  const roomGuardDetachRef = useRef<(() => void) | null>(null)
  const [starting, setStarting] = useState(false)
  /** Starting has taken more than PREPARING_AFTER_MS: show "Preparing your questions…". */
  const [startingSlow, setStartingSlow] = useState(false)
  /** What the join is waiting on, so the slow-join hint names the real reason. */
  const [joinPhase, setJoinPhase] = useState<'' | 'session' | 'entering' | 'voice'>('')
  /** The last start failed in a way a retry can fix: show a Retry button next to the message. */
  const [startRetryable, setStartRetryable] = useState(false)
  /** Offline / reconnected notice inside the interview room. */
  const [connectionNotice, setConnectionNotice] = useState('')
  const calibratedFloorRef = useRef(0)
  const [roomNoiseNotice, setRoomNoiseNotice] = useState('')
  const [jobDetailsOpen, setJobDetailsOpen] = useState(false)
  const lobbyVoicePrepRef = useRef(false)
  const [sttPhase, setSttPhase] = useState<'idle' | 'capturing' | 'transcribing'>('idle')
  /** Transcription has taken over 2 s: "Processing your answer…" instead of an unexplained wait. */
  const [slowTranscribe, setSlowTranscribe] = useState(false)
  useEffect(() => {
    if (sttPhase !== 'transcribing') {
      setSlowTranscribe(false)
      return
    }
    const id = window.setTimeout(() => setSlowTranscribe(true), 2_000)
    return () => window.clearTimeout(id)
  }, [sttPhase])
  const sttPhaseRef = useRef(sttPhase)
  const sttPhaseSinceRef = useRef(0)
  const [scheduleClock, setScheduleClock] = useState(() => Date.now())

  useEffect(() => {
    if (sttPhaseRef.current !== sttPhase) sttPhaseSinceRef.current = Date.now()
    sttPhaseRef.current = sttPhase
  }, [sttPhase])

  const handleInterviewRoomViolation = useCallback(
    (detail: { reason: InterviewFocusViolation; message: string }) => {
      if (finishingRef.current || stageRef.current !== 'interview') return
      finishingRef.current = true
      stopAllSpeech()
      roomGuardDetachRef.current?.()
      roomGuardDetachRef.current = null
      exitInterviewFullscreen()

      const elapsedSec = Math.max(0, (Date.now() - interviewStartedAtRef.current) / 1000)
      const eventType = integrityEventTypeForViolation(detail.reason)
      reviewRef.current.events.push({
        id: crypto.randomUUID(),
        eventType,
        severity: 'block',
        message: detail.message,
        timestamp: new Date().toISOString(),
        formattedTime: `${Math.floor(elapsedSec / 60)}:${String(Math.floor(elapsedSec % 60)).padStart(2, '0')}`,
        startOffsetSec: elapsedSec,
        durationSec: 0,
        reviewOnly: false,
      })

      setInterviewBanned(true)
      setBanMessage(detail.message)
      setDeviceError(detail.message)
      integrityRef.current.banned = true
      integrityRef.current.banReason = detail.message
      integrityRef.current.singlePersonOk = false

      const next = [...answersRef.current]
      next[currentRef.current] = draftRef.current.trim()
      answersRef.current = next
      finish(next, true, detail.message)
    },
    // finish reads live state via questionsRef/historyRef
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )

  useEffect(() => {
    if (stage !== 'interview') {
      roomGuardDetachRef.current?.()
      roomGuardDetachRef.current = null
      document.body.style.overflow = ''
      return
    }
    document.body.style.overflow = 'hidden'
    roomGuardDetachRef.current?.()
    roomGuardDetachRef.current = attachInterviewRoomGuard({
      requireFullscreen: interviewLockRequireFullscreenRef.current,
      onViolation: handleInterviewRoomViolation,
    })
    // Copy / paste / developer-tool protection. Attempts are blocked and recorded for recruiter review.
    const detachContentGuard = attachInterviewContentGuard({
      clearClipboard: () => void navigator.clipboard?.writeText(''),
      onEvent: (event: ContentGuardEvent) => {
        const elapsedSec = Math.max(0, (Date.now() - interviewStartedAtRef.current) / 1000)
        reviewRef.current.events.push({
          id: crypto.randomUUID(),
          eventType: event.kind,
          severity: 'warn',
          message: event.message,
          timestamp: new Date().toISOString(),
          formattedTime: `${Math.floor(elapsedSec / 60)}:${String(Math.floor(elapsedSec % 60)).padStart(2, '0')}`,
          startOffsetSec: elapsedSec,
          durationSec: 0,
          reviewOnly: true,
        })
        if (event.notify) {
          setGuardNotice('Copying, pasting and developer tools are turned off during the interview. This was recorded.')
          window.clearTimeout(guardNoticeTimer.current)
          guardNoticeTimer.current = window.setTimeout(() => setGuardNotice(''), 4000)
        }
      },
    })
    return () => {
      detachContentGuard()
      window.clearTimeout(guardNoticeTimer.current)
      setGuardNotice('')
      roomGuardDetachRef.current?.()
      roomGuardDetachRef.current = null
      document.body.style.overflow = ''
      exitInterviewFullscreen()
    }
  }, [stage, handleInterviewRoomViolation])

  useEffect(() => {
    authReadyPromiseRef.current = ensureApiSession().catch(() => false)
  }, [])

  /** Bumped when a booked slot arrives from the server (a new tab / device has no copy in sessionStorage). */
  const [bookingVersion, setBookingVersion] = useState(0)
  /** Lobby notice: an interview in progress to continue, or an earlier attempt that ended. */
  const [lobbyNotice, setLobbyNotice] = useState('')

  useEffect(() => {
    // The booked slot lives on the server too: lock the lobby in every tab, not only the one that booked it.
    if (isImmediateInterviewAllowed() || readStoredInterviewInvite()) return
    let cancelled = false
    void fetchInterviewBooking().then((got) => {
      if (cancelled || !got?.booking || got.booking.status !== 'too_early') return
      if (storeBookingLock(got.booking, got.serverNow)) setBookingVersion((v) => v + 1)
    })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    // Only a scheduled invite needs a live clock (countdown to the slot); otherwise don't re-render every second.
    if (isImmediateInterviewAllowed() || !readStoredInterviewInvite()) return
    const id = window.setInterval(() => setScheduleClock(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [bookingVersion])

  const scheduledInviteAccess = useMemo(() => {
    if (isImmediateInterviewAllowed()) return null
    return inviteAccessFromStored(readStoredInterviewInvite(), scheduleClock)
    // bookingVersion: re-read storage when the server reported a booking
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scheduleClock, bookingVersion])
  const slotStoredInvite = useMemo(
    () => (scheduledInviteAccess ? readStoredInterviewInvite() : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scheduledInviteAccess?.status, bookingVersion],
  )
  const slotMsLeft = scheduledInviteAccess?.status === 'too_early' ? msUntilSlotOpens(slotStoredInvite, scheduleClock) : null

  const [customJd] = useState(
    targetJobRaw?.jd
      ? targetJobRaw.jd
      : targetJobRaw?.title
        ? `Target Job: ${targetJobRaw.title} at ${targetJobRaw.company}`
        : '',
  )
  const [roleTrackExplicit] = useState(() => Boolean(targetJobRaw))
  const roleTrackExplicitRef = useRef(roleTrackExplicit)
  const [faceStatus, setFaceStatus] = useState<FaceTrackStatus>(INITIAL_FACE_STATUS)
  /** Latest status from every tick (state only follows visible changes). */
  const faceStatusRef = useRef<FaceTrackStatus>(INITIAL_FACE_STATUS)
  const faceStatusKeyRef = useRef('')
  const [faceFraming, setFaceFraming] = useState<FaceFramingResult>(INITIAL_FACE_FRAMING)
  const faceFramingKeyRef = useRef('')
  const framingAlignedSinceRef = useRef<number | null>(null)
  const [framingStable, setFramingStable] = useState(false)
  const [interviewBanned, setInterviewBanned] = useState(false)
  const [banMessage, setBanMessage] = useState('')
  const [isRecording, setIsRecording] = useState(false)
  const [recordingUrl, setRecordingUrl] = useState<string | null>(null)
  const reviewRef = useRef(new ReviewEventTracker({ externalMultiPerson: true }))
  /** Debounced "another person on camera" incidents for this interview (faces + person detector). */
  const multiPersonRef = useRef<MultiPersonMonitor | null>(null)
  const [multiPersonActive, setMultiPersonActive] = useState(false)
  const [guardNotice, setGuardNotice] = useState('')
  const guardNoticeTimer = useRef<number | undefined>(undefined)
  const [reviewSyncError, setReviewSyncError] = useState('')

  useEffect(() => {
    if (!starting) {
      setStartingSlow(false)
      return
    }
    const id = window.setTimeout(() => setStartingSlow(true), PREPARING_AFTER_MS)
    return () => window.clearTimeout(id)
  }, [starting])
  // Nothing is recorded (and the camera is not opened) until the candidate agrees in the waiting room.
  // The consent screen was removed: candidates go straight to the camera check. The server still requires a
  // consent object to start a session, so one is supplied automatically. The version tag marks these records as
  // "not prompted" so they cannot be mistaken for an explicit acceptance of the consent wording.
  const [interviewConsent] = useState<InterviewConsent | null>(() => ({
    ...buildInterviewConsent(),
    version: 'no-prompt',
  }))
  const recordingConsent = interviewConsent !== null

  const lobbySessionKey = useMemo(
    () =>
      lobbySessionPrepKey({
        role,
        level,
        targetJobRaw,
        customJd,
        interviewConsent,
      }),
    [role, level, targetJobRaw, customJd, interviewConsent],
  )

  const sessionIdRef = useRef<string | null>(null)
  const draftTurnStateRef = useRef<{ sid: string; turn: number; restoring?: boolean } | null>(null)

  useEffect(() => {
    const sid = sessionIdRef.current
    if (!sid || stage !== 'interview') {
      draftTurnStateRef.current = null
      return
    }
    const restored = loadAnswerDraft(sid, current)
    if (restored.trim()) {
      draftTurnStateRef.current = { sid, turn: current, restoring: true }
      setDraft(restored)
    } else {
      draftTurnStateRef.current = { sid, turn: current, restoring: false }
    }
  }, [current, stage])

  useEffect(() => {
    const sid = sessionIdRef.current
    if (!sid || stage !== 'interview') return
    const state = draftTurnStateRef.current
    if (!state || state.sid !== sid || state.turn !== current) return
    if (state.restoring) {
      if (!draft.trim()) return
      state.restoring = false
    }
    if (draft.trim()) {
      saveAnswerDraft(sid, current, draft)
    } else {
      clearAnswerDraft(sid, current)
    }
  }, [draft, current, stage])
  const varietySeedRef = useRef<string>('')
  const totalTurnsRef = useRef(MAX_ADAPTIVE_QUESTIONS)
  const integrityRef = useRef<IntegritySnapshot>({
    faceViolations: 0,
    singlePersonOk: true,
    maxFacesSeen: 1,
    sideLookWarnings: 0,
    tooFarWarnings: 0,
  })
  const faceTrackerRef = useRef<FaceTracker | null>(null)
  const proctorRef = useRef<InterviewProctorEngine | null>(null)

  /**
   * One multi-person incident phase: the review timeline, the employer flags and the integrity counts all come from
   * the same incident, and the candidate sees a polite live notice while it lasts. Never blocks the interview.
   */
  function onMultiPersonIncident(incident: MultiPersonIncident, phase: MultiPersonPhase) {
    reviewRef.current.recordMultiPerson(incident)
    integrityRef.current.logs = reviewRef.current.events
    proctorRef.current?.observeMultiPerson(incident, phase)
    const summary = multiPersonRef.current?.summary()
    if (summary) {
      const integrity = integrityRef.current
      integrity.multiplePeopleIncidents = summary.multiplePeopleIncidents
      integrity.multiplePeopleSeconds = summary.multiplePeopleSeconds
      integrity.maxFacesSeen = Math.max(integrity.maxFacesSeen || 1, summary.maxPeopleSeen)
      if (summary.multiplePeopleIncidents > 0) integrity.singlePersonOk = false
    }
    if (phase === 'start') {
      setMultiPersonActive(true)
      // Server-side record as soon as it happens (the final report merges it and cannot be cleared by the client).
      if (isServerInterviewSession(sessionIdRef.current)) void pingInterviewIntegrity(sessionIdRef.current, incident.maxPeople)
    } else if (phase === 'end') {
      setMultiPersonActive(false)
    }
  }

  const proctorStoppedRef = useRef(false)
  const multiBanRef = useRef(0)
  const currentRef = useRef(0)
  currentRef.current = current
  /** Live question list. The 400ms tick must not close over `questions` from the render that started the interval. */
  const questionsRef = useRef(questions)
  questionsRef.current = questions
  const recorderRef = useRef(new InterviewRecorder())
  const pendingClipRef = useRef<Awaited<ReturnType<InterviewRecorder['stop']>>>(null)
  const recordingBlobUrlRef = useRef<string | null>(null)

  const answersRef = useRef<string[]>([])
  const finishingRef = useRef(false)
  const draftRef = useRef('')
  const recognitionRef = useRef<SpeechRecognition | null>(null)
  const moonshineVadRef = useRef<MoonshineVadSttController | null>(null)
  const batchFallbackStarterRef = useRef<(() => Promise<void>) | null>(null)
  const vadAudioContextRef = useRef<AudioContext | null>(null)
  const lobbySttSnapshotRef = useRef<LobbySttSnapshot>({
    moonshineStatus: 'idle',
    vadReady: false,
    geminiSttReady: false,
  })
  const [moonshineVadReady, setMoonshineVadReady] = useState(false)
  const [moonshineInitFailed, setMoonshineInitFailed] = useState(false)
  const [sttStatus, setSttStatus] = useState<MoonshineStatus>(() => moonshineStt.getState().status)
  const [geminiSttReady, setGeminiSttReady] = useState(false)
  const geminiSttReadyRef = useRef(false)
  const geminiTransientMissesRef = useRef(0)
  const questionStartedAtRef = useRef(0)
  const turnGenRef = useRef(0)
  const segmentMetaRef = useRef(new Map<number, { echoLine: string; turnGen: number }>())
  /** VAD + Gemini STT (same environment as Gemini TTS) with Moonshine WASM & Web Speech fallback. */
  const baseDraftRef = useRef('')
  const transcriptCommittedRef = useRef('')
  const streamRef = useRef<MediaStream | null>(null)
  const lobbyVideoRef = useRef<HTMLVideoElement | null>(null)
  const roomVideoRef = useRef<HTMLVideoElement | null>(null)
  const micOnRef = useRef(true)
  const stageRef = useRef<Stage>(stage)
  const listenAfterTtsRef = useRef(true)
  const speakGenRef = useRef(0)
  const advancingRef = useRef(false)
  const adaptiveRef = useRef(true)
  const interviewStartedAtRef = useRef<number>(0)
  const historyRef = useRef<{ question: Question; answer: string }[]>([])
  const lastSpeechAtRef = useRef(0)
  const answerWindowStartedAtRef = useRef(0)
  const noAnswerSkipTriggeredRef = useRef(false) // the silence nudge was given for this question
  /** When Ava finished saying the no-answer warning (0 = not yet): 5 s of silence after it skips the question. */
  const nudgeEndedAtRef = useRef(0)
  /** Last sign of the candidate this question: voice the VAD heard (even untranscribed) or a keystroke. */
  const lastActivityAtRef = useRef(0)
  /** The draft holds text the candidate typed this question. */
  const typedDraftRef = useRef(false)
  /** When the "take your time" check-in after an unfinished answer was given (0 = not yet). */
  const continueNudgedAtRef = useRef(0)
  /** When the 3:00 ran out (0 = not yet): a sentence in progress gets TIME_UP_SPEAKING_GRACE_MS to finish. */
  const timeUpAtRef = useRef(0)
  /** The question index a resumed interview restarts at (its first line greets the candidate back), else -1. */
  const resumedAtIndexRef = useRef(-1)
  /** The answer just submitted by voice: speech starting within CARRY_OVER_MS belongs to it, not to the next question. */
  const carryOverRef = useRef<{ index: number; question: Question; answer: string; until: number } | null>(null)
  /** Failed automatic save attempts for this question, and the earliest time the next one may run (backoff). */
  const saveFailCountRef = useRef(0)
  const resubmitNotBeforeRef = useRef(0)
  /** Lip movement from the face tracker: holds the end of an answer, filters out other people's voices. */
  const lipRef = useRef(new LipActivityTracker())
  /** When the VAD heard the first voiced frame of the current speech segment. */
  const segmentStartedAtRef = useRef(0)
  /** The interviewer's line when the current segment started during (or just after) their speech, else ''. */
  const segmentEchoLineRef = useRef('')
  const timeNudgedRef = useRef(false) // the "about 30 seconds left" nudge was given for this question
  const timeUpRef = useRef(false) // the 3:00 ran out; advance as soon as the candidate is not speaking
  const secondsLeftRef = useRef(QUESTION_SECONDS)
  const aiSpeakingRef = useRef(false)
  /** Which line Ava is in the middle of. The echo gate is on only for these; null means she is not speaking. */
  const speakingKindRef = useRef<'question' | 'nudge' | 'ack' | null>(null)
  /** Exact string passed to speakText for the current utterance. */
  const spokenLineRef = useRef('')
  /** Skip: drop late transcript segments until the next question clears this. */
  const ignoreTranscriptRef = useRef(false)
  const listeningRef = useRef(false)
  const submitAnswerRef = useRef<(reason?: AdvanceReason) => void>(() => { })
  /** When the "Moving on… keep talking to continue" countdown started (0 = not running). */
  const countdownStartedAtRef = useRef(0)
  const [endingCountdown, setEndingCountdown] = useState(false)
  /** Ava is saying a nudge: the mic stays on, but her own words must not count as a spoken command. */
  const nudgeMutedUntilRef = useRef(0)
  /** The answer could not be saved: the question stays, with a Retry (never a silent advance). */
  const [saveFailedNotice, setSaveFailedNotice] = useState('')
  const lastAdvanceReasonRef = useRef<AdvanceReason>('submit')
  const bargeCooldownRef = useRef(0)
  /** B5: the question index the acknowledgement was already said for (retries never repeat it). */
  const ackedIndexRef = useRef<number | null>(null)
  const lastAckLineRef = useRef<string | null>(null)
  /** Resolves when the acknowledgement now playing has ended; the next question starts right after it. */
  const ackPlaybackRef = useRef<Promise<void> | null>(null)
  /** B7: the answer was taken for sending; later words are held in lateWordsRef instead of joining it. */
  const answerTakenRef = useRef(false)
  const lateWordsRef = useRef('')
  /** Answers the server confirmed, by question index (never overwritten with an empty one, B1). */
  const savedAnswersRef = useRef<Map<number, string>>(new Map())
  /** Re-runs the answer loop now (new speech, a phase change, the answer window opening). */
  const tickKickRef = useRef<() => void>(() => { })
  /** The in-flight live next-question request (aborted when the interview ends). */
  const nextAbortRef = useRef<AbortController | null>(null)
  const voicePathPrepRef = useRef(false)
  const voicePathPromiseRef = useRef<Promise<unknown> | null>(null)
  const authReadyPromiseRef = useRef<Promise<boolean>>(Promise.resolve(false))

  const sttReadyRef = useRef(false)
  /** When Moonshine/VAD misses a segment, keep using browser speech for the rest of the session. */
  const webSpeechFallbackRef = useRef(false)
  const [webSpeechFallback, setWebSpeechFallback] = useState(false)
  const [sttRetryNonce, setSttRetryNonce] = useState(0)

  function markWebSpeechFallback() {
    if (webSpeechFallbackRef.current) return
    webSpeechFallbackRef.current = true
    setWebSpeechFallback(true)
  }

  function resetWebSpeechFallback() {
    webSpeechFallbackRef.current = false
    setWebSpeechFallback(false)
    geminiTransientMissesRef.current = 0
  }

  const question = questions[current]
  const webSpeechSupported = isSpeechRecognitionSupported()
  const moonshineSttReady = sttStatus === 'ready'
  const sttBackendReady = geminiSttReady || moonshineSttReady
  const useSileroMoonshineStt =
    moonshineVadReady &&
    sttBackendReady &&
    !moonshineInitFailed &&
    !webSpeechFallback
  const speechSupported = useSileroMoonshineStt || webSpeechSupported
  const moonshineSttLoading =
    streamReady &&
    !moonshineInitFailed &&
    !webSpeechFallback &&
    !geminiSttReady &&
    sttStatus !== 'error' &&
    (!moonshineVadReady || sttStatus === 'downloading' || sttStatus === 'idle')
  const ttsSupported = isSpeechSynthesisSupported()
  const [candidateDisplayName, setCandidateDisplayName] = useState(() => candidateFullName())
  const [savedReport] = useState<InterviewResult | null>(() => getInterviewResult())
  const name = candidateDisplayName && candidateDisplayName !== 'Candidate' ? candidateDisplayName.trim().replace(/\s+/g, ' ') : 'there'
  const firstName = name.split(' ')[0] || name

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (params.get('report') === '1' || params.get('results') === '1') {
      const saved = getInterviewResult()
      if (saved) {
        setResult(saved)
        setStage('results')
      }
    }
  }, [])

  useEffect(() => {
    draftRef.current = draft
  }, [draft])

  useEffect(() => {
    roleTrackExplicitRef.current = roleTrackExplicit
  }, [roleTrackExplicit])

  useEffect(() => {
    currentRef.current = current
  }, [current])

  useEffect(() => {
    micOnRef.current = micOn
  }, [micOn])

  useEffect(() => {
    stageRef.current = stage
  }, [stage])

  useEffect(() => {
    aiSpeakingRef.current = aiSpeaking
  }, [aiSpeaking])

  useEffect(() => {
    listeningRef.current = listening
  }, [listening])

  useEffect(() => {
    let active = true
    const unsub = moonshineStt.subscribe((s) => {
      sttReadyRef.current = geminiSttReadyRef.current || s.status === 'ready'
      setSttStatus(s.status) // progress ticks do not re-render the page
      if (s.status === 'error' && !geminiSttReadyRef.current && stageRef.current === 'interview') {
        markWebSpeechFallback()
      }
    })
    void chooseGeminiSttPath().then((path) => {
      if (!active) return
      const ready = path === 'gemini'
      geminiSttReadyRef.current = ready
      setGeminiSttReady(ready)
      if (ready) {
        sttReadyRef.current = true
      } else if (path === 'unavailable') {
        moonshineStt.preloadNow()
      } else {
        moonshineStt.preloadWhenIdle(3000)
      }
    })
    return () => {
      active = false
      unsub()
    }
  }, [])

  useEffect(() => {
    lobbySttSnapshotRef.current = {
      moonshineStatus: sttStatus,
      vadReady: moonshineVadReady,
      geminiSttReady,
    }
  }, [sttStatus, moonshineVadReady, geminiSttReady])

  useEffect(() => {
    if (stage !== 'results' || !result || !sessionIdRef.current) return
    const sessionId = sessionIdRef.current
    let cancelled = false
    const timer = window.setTimeout(() => {
      void (async () => {
        const { uploadInterviewReportPdfToS3 } = await import('../lib/interviewReportUpload')
        if (!cancelled) await uploadInterviewReportPdfToS3(sessionId)
      })()
    }, 1200)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [stage, result])

  const applyTranscriptSegmentRef = useRef<
    (text: string, captureEndedAt?: number, captureStartedAt?: number) => void
  >(() => { })

  /** The rest of the answer just submitted (it continued after a pause): append it there and save it again. */
  function appendToPreviousAnswer(words: string) {
    const carry = carryOverRef.current
    const extra = words.trim()
    if (!carry || !extra) return
    const combined = `${carry.answer} ${extra}`.replace(/\s+/g, ' ').trim()
    carry.answer = combined
    const answers = [...answersRef.current]
    answers[carry.index] = combined
    answersRef.current = answers
    if (historyRef.current[carry.index]) {
      historyRef.current = historyRef.current.map((h, i) => (i === carry.index ? { ...h, answer: combined } : h))
    }
    savedAnswersRef.current.set(carry.index, combined)
    if (isServerInterviewSession(sessionIdRef.current)) {
      enqueueInterviewAnswer({
        sessionId: sessionIdRef.current,
        questionIndex: carry.index,
        question: carry.question,
        answer: combined,
        advanceReason: 'voice-complete',
      })
    }
  }

  function inCarryOverWindow(startedAt: number): boolean {
    const carry = carryOverRef.current
    if (!carry || currentRef.current !== carry.index + 1 || !(startedAt > 0)) return false
    // Prior-turn carryover only includes speech started before leaving that turn, or once the new question has opened (and never during Ava's ack).
    const movedAt = carry.until - CARRY_OVER_MS
    if ((questionStartedAtRef.current === 0 || speakingKindRef.current === 'ack') && startedAt >= movedAt) {
      return false
    }
    if (questionStartedAtRef.current > 0 && startedAt >= questionStartedAtRef.current) return false
    return startedAt <= carry.until
  }

  applyTranscriptSegmentRef.current = (raw: string, captureEndedAt?: number, captureStartedAt?: number) => {
    geminiTransientMissesRef.current = 0
    const meta = typeof captureStartedAt === 'number' ? segmentMetaRef.current.get(captureStartedAt) : undefined
    if (typeof captureStartedAt === 'number') segmentMetaRef.current.delete(captureStartedAt)
    const segStartedAt = typeof captureStartedAt === 'number' ? captureStartedAt : segmentStartedAtRef.current
    const segEchoLine = meta?.echoLine ?? segmentEchoLineRef.current
    const segTurnGen = meta?.turnGen ?? turnGenRef.current
    if (ignoreTranscriptRef.current && segTurnGen === turnGenRef.current) return
    const questionText = questionsRef.current[currentRef.current]?.text || spokenLineRef.current
    const segment = stripEchoOfQuestion(raw.trim(), questionText)
    // A final that is only the tail of Ava's question is not an answer.
    if (!segment) return
    // Always run speaker-echo & noise checks before carryover so Ava's ack/question bleed never appends into the prior turn.
    if (segEchoLine && looksLikeEchoOf(segment, segEchoLine)) {
      console.info('[interview] ignored the interviewer’s voice picked up by the microphone:', segment.slice(0, 80))
      return
    }
    const speaking = speakingKindRef.current
    const gateOn = speaking === 'question' || speaking === 'nudge' || speaking === 'ack'
    if (gateOn && classifySpokenSegment(segment, spokenLineRef.current) !== 'clear') return
    // Speech that began before/during the brief transition of the last answer is the rest of that answer
    // (a long thinking pause), not an interruption or the answer to the new question.
    if (inCarryOverWindow(segStartedAt)) {
      appendToPreviousAnswer(segment)
      return
    }
    // Delayed transcript from a previous question closed manually / skipped / timed out: do not bleed into the next one.
    if (segTurnGen !== turnGenRef.current) {
      return
    }
    // Lips never moved while a voice was heard (face clearly visible): possibly another person. The words are kept
    // (a quiet speaker or a poor camera must never lose their answer); the reviewer sees the moment instead.
    if (
      !skipCamera &&
      typeof captureEndedAt === 'number' &&
      lipRef.current.segmentVerdict(segStartedAt, captureEndedAt) === 'not-candidate'
    ) {
      const origin = interviewStartedAtRef.current
      reviewRef.current.recordVoiceWithoutLips(
        Math.max(0, (segStartedAt - origin) / 1000),
        Math.max(0, (captureEndedAt - origin) / 1000),
      )
      integrityRef.current.logs = reviewRef.current.events
    }
    // B7: the answer is already being sent. Hold these words; they come back only if the question stays.
    if (routeTranscriptSegment(answerTakenRef.current) === 'late') {
      lateWordsRef.current = mergeLateWords(lateWordsRef.current, segment)
      return
    }

    const base = transcriptCommittedRef.current.trim()
    const line = base ? `${base} ${segment}` : segment
    transcriptCommittedRef.current = line
    setDraft(line)
    draftRef.current = line
    // Always anchor capture-end timestamp so every accepted transcript unlocks silence auto-advance.
    const endedAt = typeof captureEndedAt === 'number' && captureEndedAt > 0 ? captureEndedAt : Date.now()
    lastSpeechAtRef.current = effectiveLastSpeechAt(endedAt, Date.now())
    noAnswerSkipTriggeredRef.current = false
    nudgeEndedAtRef.current = 0
    setSkipWarnedAt(0)
    if (canInterruptSpeechWithCandidate(speaking)) handleBargeIn()
    tickKickRef.current()
  }

  /** VAD-level barge-in (no transcript needed): duck Ava at ~0.3 s of candidate speech, stop her at ~0.5 s. */
  function handleVadBargeIn(action: 'duck' | 'stop' | 'release') {
    if (!canInterruptSpeechWithCandidate(speakingKindRef.current) || !aiSpeakingRef.current) {
      if (action === 'release') restoreSpeech()
      return
    }
    // The candidate is finishing the previous answer: never duck or stop the new question for that.
    if (inCarryOverWindow(segmentStartedAtRef.current || Date.now())) return
    if (action === 'stop') {
      // With camera on & a tracked face, require lip movement to shield laptop speakers against echo;
      // when camera is skipped (or face is unavailable), sustained candidate speech still interrupts cleanly.
      if (!skipCamera && faceStatusRef.current.faceCount > 0 && !lipRef.current.moving(Date.now())) return
    }
    if (action === 'duck') duckSpeech()
    else if (action === 'release') restoreSpeech()
    else handleBargeIn()
  }

  useEffect(() => {
    if (!streamReady) {
      setMoonshineVadReady(false)
      setMoonshineInitFailed(false)
      return
    }
    let cancelled = false
    let switching = false
    setMoonshineVadReady(false)
    setMoonshineInitFailed(false)

    const baseHandlers: import('../lib/moonshineVadStt').MoonshineVadSttHandlers = {
      getStream: () => streamRef.current,
      getAudioContext: () => ensureVadAudioContext(),
      isAiSpeaking: () => aiSpeakingRef.current,
      preferGeminiStt: () => geminiSttReadyRef.current,
      allowLocalSttFallback: () => moonshineStt.getState().status === 'ready',
      getTranscriptionContext: () => {
        const curQ = questionsRef.current[currentRef.current]
        return {
          role,
          question: curQ?.text || '',
          topic: curQ?.topic || '',
          keywords: (curQ as { keywords?: readonly string[] } | undefined)?.keywords,
          skills: targetJobRaw?.primarySkills?.length ? targetJobRaw.primarySkills : profileSkills,
        }
      },
      onSpeechStart: (startedAt?: number) => {
        const now = typeof startedAt === 'number' && startedAt > 0 ? startedAt : Date.now()
        segmentStartedAtRef.current = now
        // Only speech that begins while the interviewer is audible can be their voice through the speakers. Speech
        // that starts after they stop is the candidate's, even when it repeats the question's wording.
        const echoLine = aiSpeakingRef.current
          ? spokenLineRef.current || questionsRef.current[currentRef.current]?.text || ''
          : ''
        segmentEchoLineRef.current = echoLine
        segmentMetaRef.current.set(now, { echoLine, turnGen: turnGenRef.current })
        if (segmentMetaRef.current.size > 20) {
          const oldest = segmentMetaRef.current.keys().next().value
          if (typeof oldest === 'number') segmentMetaRef.current.delete(oldest)
        }
      },
      onSpeechCaptureStart: () => {
        if (sttPhaseRef.current !== 'transcribing') markSttPhase('capturing')
        setSkipWarnedAt(0)
        tickKickRef.current()
      },
      onSpeechMisfire: () => {
        if (sttPhaseRef.current === 'capturing') markSttPhase('idle')
      },
      onBargeIn: (action) => handleVadBargeIn(action),
      // A transcription that ends while the candidate is already saying the next sentence leaves them "capturing",
      // so the answer can never end mid-sentence.
      onTranscribing: (active) =>
        markSttPhase(active ? 'transcribing' : moonshineVadRef.current?.isSpeaking() ? 'capturing' : 'idle'),
      onSegmentText: (text, captureEndedAt, captureStartedAt) =>
        applyTranscriptSegmentRef.current(text, captureEndedAt, captureStartedAt),
      onError: (message) => {
        console.warn('[moonshine-vad-stt]', message)
        markSttPhase('idle')
      },
      onVoiceActivity: (endedAt) => {
        lastActivityAtRef.current = Math.max(lastActivityAtRef.current, endedAt)
        tickKickRef.current()
      },
      onTranscriptionMiss: (reason) => {
        if (!shouldStickToWebSpeechFallback(reason)) {
          const lower = reason.toLowerCase()
          if (
            lower.includes('temporarily') ||
            lower.includes('rate limited') ||
            lower.includes('retrying') ||
            lower.includes('network error') ||
            lower.includes('session expired')
          ) {
            geminiTransientMissesRef.current += 1
            moonshineStt.preloadNow()
            if (geminiTransientMissesRef.current < 3) {
              if (!draftRef.current.trim() && !aiSpeakingRef.current && stageRef.current === 'interview') {
                setNoAnswerNotice(DIDNT_CATCH_THAT)
                window.setTimeout(() => setNoAnswerNotice((n) => (n === DIDNT_CATCH_THAT ? '' : n)), 5000)
              }
              return
            }
          } else {
            // Speech was heard but nothing usable came back: ask them to repeat, rather than later claiming silence.
            if (!draftRef.current.trim() && !aiSpeakingRef.current && stageRef.current === 'interview') {
              setNoAnswerNotice(DIDNT_CATCH_THAT)
              window.setTimeout(() => setNoAnswerNotice((n) => (n === DIDNT_CATCH_THAT ? '' : n)), 5000)
            }
            return
          }
        }
        // Start warming local Moonshine in background if Gemini STT was unavailable.
        moonshineStt.preloadNow()
        setDeviceError(
          `${reason} You can type your answer below or keep speaking.`,
        )
        setShowTypeFallback(true)
        if (webSpeechSupported) {
          markWebSpeechFallback()
          if (
            listeningRef.current &&
            micOnRef.current &&
            (!aiSpeakingRef.current || speakingKindRef.current === 'question')
          ) {
            stopListening()
            startWebSpeechListening()
          }
        }
      },
    }

    const startBatchFallback = async () => {
      if (cancelled || switching) return
      switching = true
      batchFallbackStarterRef.current = null
      // Warm on-device Moonshine WASM in the background in case Tier 2/3 cloud STT also goes down.
      moonshineStt.preloadNow()
      try {
        const prev = moonshineVadRef.current
        moonshineVadRef.current = null
        setMoonshineVadReady(false)
        await prev?.dispose().catch(() => undefined)
        if (cancelled) return
        const controller = await createMoonshineVadSttController(baseHandlers)
        if (cancelled) {
          void controller?.dispose()
          return
        }
        moonshineVadRef.current = controller
        const ok = Boolean(controller)
        setMoonshineVadReady(ok)
        setMoonshineInitFailed(!ok)
        if (!ok && webSpeechSupported && stageRef.current === 'interview' && micOnRef.current) {
          markWebSpeechFallback()
          startWebSpeechListening()
          return
        }
        if (
          ok &&
          stageRef.current === 'interview' &&
          micOnRef.current &&
          !finishingRef.current &&
          !advancingRef.current &&
          (!aiSpeakingRef.current || speakingKindRef.current === 'question')
        ) {
          void controller?.start()
        }
      } finally {
        switching = false
      }
    }

    void (async () => {
      await authReadyPromiseRef.current.catch(() => false)
      if (cancelled) return
      if (isGeminiSttEnabled()) {
        const streamCtrl = await createAudioStreamSttController({
          ...baseHandlers,
          getCalibratedNoiseFloor: () => calibratedFloorRef.current,
          onInterimText: (text) => {
            const cleaned = stripEchoOfQuestion(text.trim(), spokenLineRef.current)
            if (!cleaned) return
            const activeSpeaking = speakingKindRef.current
            if (
              activeSpeaking &&
              (looksLikeEchoOf(cleaned, spokenLineRef.current) ||
                classifySpokenSegment(cleaned, spokenLineRef.current) !== 'clear')
            ) {
              return
            }
            const now = Date.now()
            lastActivityAtRef.current = Math.max(lastActivityAtRef.current, now)
            setSkipWarnedAt(0)
            // Only extend speech timestamps / capturing phase while the local audio stream is actively capturing;
            // a trailing interim arriving right after flush/turn_complete must not lock sttPhase in 'capturing'.
            if (moonshineVadRef.current?.isSpeaking()) {
              lastSpeechAtRef.current = Math.max(lastSpeechAtRef.current, now)
              if (sttPhaseRef.current === 'idle') markSttPhase('capturing')
            }
            const words = cleaned.split(/\s+/).filter(Boolean).length
            if (
              aiSpeakingRef.current &&
              canInterruptSpeechWithCandidate(activeSpeaking) &&
              words >= 2 &&
              !inCarryOverWindow(segmentStartedAtRef.current || now)
            ) {
              handleBargeIn()
            }
            tickKickRef.current()
          },
          onFallbackNeeded: () => {
            void startBatchFallback()
          },
        })
        if (cancelled) {
          void streamCtrl?.dispose()
          return
        }
        if (streamCtrl) {
          batchFallbackStarterRef.current = startBatchFallback
          moonshineVadRef.current = streamCtrl
          geminiSttReadyRef.current = true
          sttReadyRef.current = true
          setGeminiSttReady(true)
          setMoonshineVadReady(true)
          setMoonshineInitFailed(false)
          if (
            stageRef.current === 'interview' &&
            micOnRef.current &&
            !finishingRef.current &&
            !advancingRef.current &&
            (!aiSpeakingRef.current || speakingKindRef.current === 'question')
          ) {
            void streamCtrl.start()
          }
          return
        }
      }
      await startBatchFallback()
    })()

    return () => {
      cancelled = true
      batchFallbackStarterRef.current = null
      setMoonshineVadReady(false)
      setMoonshineInitFailed(false)
      void moonshineVadRef.current?.dispose()
      moonshineVadRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [streamReady, sttRetryNonce])

  // Face tracking for the lobby and the whole interview. One model (FaceTracker) at ~3 Hz feeds the on-screen
  // status, the review-event log and the proctoring engine. React state only changes when what the candidate sees
  // changes, so typing and speech are never competing with a re-render every tick.
  useEffect(() => {
    if (stage === 'setup' && (skipCamera || !streamReady)) {
      framingAlignedSinceRef.current = null
      setFramingStable(false)
      setFaceFraming(INITIAL_FACE_FRAMING)
      faceFramingKeyRef.current = ''
      return
    }
    if (stage === 'analyzing' || stage === 'results') return
    const tracker = new FaceTracker()
    faceTrackerRef.current = tracker
    let alive = true
    let timer: number | undefined
    const tick = async () => {
      if (!alive || interviewBanned) return
      const video =
        stageRef.current === 'interview' ? roomVideoRef.current : lobbyVideoRef.current
      const status = await tracker.detect(video)
      if (!alive) return
      faceStatusRef.current = status
      const key = faceStatusKey(status)
      if (key !== faceStatusKeyRef.current) {
        faceStatusKeyRef.current = key
        setFaceStatus(status)
      }

      if (stageRef.current === 'setup') {
        const framing = evaluateFaceFraming(status, tracker.lastObservation)
        const fKey = faceFramingKey(framing)
        if (fKey !== faceFramingKeyRef.current) {
          faceFramingKeyRef.current = fKey
          setFaceFraming(framing)
        }
        if (framing.aligned) {
          const now = Date.now()
          if (framingAlignedSinceRef.current === null) {
            framingAlignedSinceRef.current = now
          }
          if (now - framingAlignedSinceRef.current >= 450) {
            setFramingStable(true)
          }
        } else {
          framingAlignedSinceRef.current = null
          setFramingStable(false)
        }
      }

      if (stageRef.current === 'interview') {
        lipRef.current.sample(Date.now(), tracker.lastObservation)
        // Second-person check runs on every analysed frame; null (unanalysable frame) neither starts nor clears it.
        multiPersonRef.current?.sample(Date.now() - interviewStartedAtRef.current, tracker.lastObservation?.people ?? null)
      }
      if (stageRef.current === 'interview' && !pendingClipRef.current) {
        // Offsets are seconds since the recording started; the observation adds head-movement / phone intervals.
        reviewRef.current.sample(
          status,
          Math.max(0, (Date.now() - interviewStartedAtRef.current) / 1000),
          Date.now(),
          tracker.lastObservation,
        )
        integrityRef.current.logs = reviewRef.current.events
        proctorRef.current?.observe(tracker.lastObservation)
      }
    }
    const loop = () => {
      void tick().finally(() => {
        if (alive) timer = window.setTimeout(loop, FACE_SAMPLE_INTERVAL_MS)
      })
    }
    loop()
    return () => {
      alive = false
      window.clearTimeout(timer)
      tracker.dispose()
      faceTrackerRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [streamReady, skipCamera, stage, interviewBanned])

  // Even when the lobby face check is skipped, the room tracks faces: load the model before the candidate joins.
  useEffect(() => {
    if (streamReady) preloadFaceTracker()
  }, [streamReady])

  // Section-level proctoring (debounced flags for employer review — not shown on candidate scorecard). It has no
  // model of its own; the face-tracking loop above feeds it.
  useEffect(() => {
    if (stage !== 'interview' || interviewBanned) return
    proctorStoppedRef.current = false
    const engine = new InterviewProctorEngine(undefined, { externalMultiPerson: true })
    const q = questions[currentRef.current]
    engine.setTurnContext(currentRef.current + 1, q?.text ?? '')
    engine.start(interviewStartedAtRef.current || Date.now())
    proctorRef.current = engine
    return () => {
      if (!proctorStoppedRef.current) {
        proctorRef.current?.stop()
      }
      proctorRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, interviewBanned])

  useEffect(() => {
    if (stage !== 'interview') return
    const q = questions[current]
    proctorRef.current?.setTurnContext(current + 1, q?.text ?? '')
  }, [stage, current, questions])

  function attachStream(video: HTMLVideoElement | null) {
    if (!video || !streamRef.current) return
    if (video.srcObject !== streamRef.current) {
      video.srcObject = streamRef.current
      video.muted = true
      video.playsInline = true
      void video.play().catch(() => undefined)
    }
  }

  const bindRoomVideo = useCallback((el: HTMLVideoElement | null) => {
    roomVideoRef.current = el
    if (el && streamRef.current && stageRef.current === 'interview') {
      attachStream(el)
    }
  }, [])

  const bindLobbyVideo = useCallback((el: HTMLVideoElement | null) => {
    lobbyVideoRef.current = el
    if (el && streamRef.current && stageRef.current === 'setup') {
      attachStream(el)
    }
  }, [])

  function stopTracks() {
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
    setStreamReady(false)
    if (lobbyVideoRef.current) lobbyVideoRef.current.srcObject = null
    if (roomVideoRef.current) roomVideoRef.current.srcObject = null
  }

  function markSttPhase(phase: 'idle' | 'capturing' | 'transcribing') {
    const changed = sttPhaseRef.current !== phase
    if (changed) sttPhaseSinceRef.current = Date.now()
    sttPhaseRef.current = phase
    setSttPhase(phase)
    if (changed) tickKickRef.current()
  }

  function ensureVadAudioContext(): AudioContext | undefined {
    if (typeof window === 'undefined') return undefined
    const existing = vadAudioContextRef.current
    if (existing && existing.state !== 'closed') return existing
    const Ctor =
      window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctor) return undefined
    try {
      vadAudioContextRef.current = new Ctor()
      return vadAudioContextRef.current
    } catch {
      return undefined
    }
  }

  function stopListening() {
    void moonshineVadRef.current?.stop()
    const prev = recognitionRef.current
    recognitionRef.current = null
    try {
      prev?.stop()
    } catch {
      // ignore
    }
    setListening(false)
    listeningRef.current = false
    if (!moonshineVadRef.current?.transcribeInFlight() || ignoreTranscriptRef.current) {
      markSttPhase('idle')
    }
  }

  function stopAllSpeech() {
    speakGenRef.current += 1
    listenAfterTtsRef.current = false
    cancelSpeech()
    setAiSpeaking(false)
    aiSpeakingRef.current = false
    speakingKindRef.current = null
    stopListening()
  }

  useEffect(() => {
    return () => {
      stopAllSpeech()
      stopTracks()
      nextAbortRef.current?.abort()
      if (vadAudioContextRef.current && vadAudioContextRef.current.state !== 'closed') {
        void vadAudioContextRef.current.close().catch(() => undefined)
        vadAudioContextRef.current = null
      }
      // Pinned clips (acknowledgements) survive: React's development double-mount runs this cleanup once at start,
      // and aborting them there made every local interview fall back to the device voice.
      clearSpeechCache({ keepPinned: true })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (stage === 'setup') attachStream(lobbyVideoRef.current)
    if (stage === 'interview') {
      // Retry attach — video node mounts after stage switch
      const tryAttach = () => attachStream(roomVideoRef.current)
      tryAttach()
      const t1 = window.setTimeout(tryAttach, 80)
      const t2 = window.setTimeout(tryAttach, 250)
      const t3 = window.setTimeout(tryAttach, 600)
      return () => {
        window.clearTimeout(t1)
        window.clearTimeout(t2)
        window.clearTimeout(t3)
      }
    }
  }, [stage, streamReady, camOn])

  async function enableDevices() {
    setMediaBusy(true)
    setDeviceError('')
    try {
      if (streamRef.current) stopTracks()
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: interviewAudioConstraints(),
      })
      streamRef.current = stream
      setStreamReady(true)
      setSkipCamera(false)
      setCamOn(true)
      setMicOn(true)
      attachStream(lobbyVideoRef.current)
      void measureRoomNoiseFloor(stream, 1200).then((res) => {
        calibratedFloorRef.current = res.noiseFloor
        setRoomNoiseNotice(res.label)
      })
    } catch {
      setDeviceError(
        'Camera or microphone blocked. Allow access in your browser, or continue without camera.',
      )
      setStreamReady(false)
    } finally {
      setMediaBusy(false)
    }
  }

  // Prompt for camera & mic once the candidate has agreed to recording.
  useEffect(() => {
    if (stage !== 'setup' || streamReady || skipCamera || !interviewConsent) return
    void enableDevices()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, interviewConsent])

  function setTrackEnabled(kind: 'video' | 'audio', enabled: boolean) {
    streamRef.current?.getTracks().forEach((track) => {
      if (track.kind === kind) track.enabled = enabled
    })
  }

  function toggleCamera() {
    const next = !camOn
    setCamOn(next)
    setTrackEnabled('video', next)
  }

  function toggleMic() {
    const next = !micOn
    setMicOn(next)
    setTrackEnabled('audio', next)
    micOnRef.current = next
    if (!next) stopListening()
    else if (
      stage === 'interview' &&
      speechSupported &&
      (!aiSpeaking || speakingKindRef.current === 'question')
    ) {
      startListening()
    }
  }

  function handleBargeIn() {
    const prevKind = speakingKindRef.current
    if (!canInterruptSpeechWithCandidate(prevKind)) return
    if (!aiSpeakingRef.current) return
    const now = Date.now()
    if (now - bargeCooldownRef.current < 400) return
    bargeCooldownRef.current = now
    speakingKindRef.current = null
    speakGenRef.current += 1
    cancelSpeech()
    setAiSpeaking(false)
    aiSpeakingRef.current = false
    listenAfterTtsRef.current = true
    nudgeMutedUntilRef.current = 0
    if (prevKind === 'nudge') {
      noAnswerSkipTriggeredRef.current = false
      nudgeEndedAtRef.current = 0
      setSkipWarnedAt(0)
      setNoAnswerNotice('')
    } else {
      // The candidate spoke over the question: their answer window (and the answer clock) starts now.
      if (!answerWindowStartedAtRef.current) answerWindowStartedAtRef.current = Date.now()
      // Her question's onEnd will not fire after a cancel: prefetch what she says next from here instead.
      const nextLine = nextPrefetchText(questionsRef.current, currentRef.current, firstName)
      if (nextLine) prefetchSpeech(nextLine)
    }
    tickKickRef.current()
  }

  function shouldUseMoonshineVad(): boolean {
    return Boolean(
      moonshineVadRef.current &&
      (geminiSttReadyRef.current || sttReadyRef.current) &&
      !moonshineInitFailed &&
      !webSpeechFallbackRef.current,
    )
  }

  function startWebSpeechListening() {
    const recognition = getSpeechRecognition()
    if (!recognition) return
    configureInterviewRecognition(recognition)
    let fatalRecognitionError = false
    recognition.onresult = (event: SpeechRecognitionEvent) => {
      if (recognitionRef.current !== recognition || ignoreTranscriptRef.current) return
      let finalChunk = ''
      let interimChunk = ''
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i]
        const chunk = (result[0]?.transcript || '').trim()
        if (!chunk) continue
        if (result.isFinal) finalChunk = finalChunk ? `${finalChunk} ${chunk}` : chunk
        else interimChunk = interimChunk ? `${interimChunk} ${chunk}` : chunk
      }
      const segment = (finalChunk || interimChunk).trim()
      if (!segment) return
      const speaking = speakingKindRef.current
      const gateOn = speaking === 'question' || speaking === 'nudge' || speaking === 'ack'
      if (gateOn && classifySpokenSegment(segment, spokenLineRef.current) !== 'clear') return

      if (!segmentStartedAtRef.current) {
        segmentStartedAtRef.current = Date.now()
      }
      lastActivityAtRef.current = Math.max(lastActivityAtRef.current, Date.now())

      if (finalChunk) {
        // One stamp, on the accepted final. Interim never moves lastSpeechAt.
        applyTranscriptSegmentRef.current(finalChunk, Date.now())
        segmentStartedAtRef.current = 0
        markSttPhase('idle')
        return
      }

      const display = `${transcriptCommittedRef.current} ${interimChunk}`.trim()
      if (display && !answerTakenRef.current) {
        setDraft(display)
        draftRef.current = display
      }
      markSttPhase('capturing')
      tickKickRef.current()
      if (speaking === 'question') handleBargeIn()
    }
    recognition.onerror = (event: Event) => {
      if (recognitionRef.current !== recognition) return
      setListening(false)
      listeningRef.current = false
      markSttPhase('idle')
      const code = (event as Event & { error?: string })?.error || ''
      if (code === 'no-speech' || code === 'aborted') return
      if (code === 'not-allowed' || code === 'service-not-allowed' || code === 'audio-capture') {
        fatalRecognitionError = true
      }
      setDeviceError(`${describeRecognitionError(code)} You can type your answer below.`)
      setShowTypeFallback(true)
    }
    recognition.onend = () => {
      if (recognitionRef.current !== recognition) return
      setListening(false)
      listeningRef.current = false
      markSttPhase('idle')
      if (fatalRecognitionError) return
      const duringQuestion = speakingKindRef.current === 'question'
      if (
        listenAfterTtsRef.current &&
        (duringQuestion || !aiSpeakingRef.current) &&
        stageRef.current === 'interview' &&
        micOnRef.current &&
        !finishingRef.current &&
        !advancingRef.current
      ) {
        try {
          recognition.start()
          setListening(true)
          listeningRef.current = true
        } catch {
          // already started
        }
      }
    }
    recognitionRef.current = recognition
    try {
      recognition.start()
      setListening(true)
      listeningRef.current = true
    } catch {
      setListening(false)
      listeningRef.current = false
    }
  }

  function startListening() {
    if (!speechSupported || !micOnRef.current) return
    if (aiSpeakingRef.current && speakingKindRef.current !== 'question') return
    baseDraftRef.current = draftRef.current.trim()
    transcriptCommittedRef.current = baseDraftRef.current

    if (shouldUseMoonshineVad()) {
      const prev = recognitionRef.current
      recognitionRef.current = null
      try {
        prev?.stop()
      } catch {
        // ignore
      }
      void moonshineVadRef.current!
        .start()
        .then(() => {
          setListening(true)
          listeningRef.current = true
        })
        .catch(() => {
          const fallbackStarter = batchFallbackStarterRef.current
          if (fallbackStarter) {
            batchFallbackStarterRef.current = null
            void fallbackStarter()
            return
          }
          markWebSpeechFallback()
          setDeviceError('Switched to your browser’s speech recognition for voice answers.')
          startWebSpeechListening()
        })
      return
    }

    stopListening()
    startWebSpeechListening()
  }

  useEffect(() => {
    if (stage !== 'interview' || !sttBackendReady || !moonshineVadReady) return
    if (webSpeechFallbackRef.current || !micOnRef.current) return
    if (finishingRef.current || advancingRef.current) return
    if (aiSpeakingRef.current && speakingKindRef.current !== 'question') return
    if (!shouldUseMoonshineVad()) return
    // Already listening via VAD + Gemini/Moonshine: do not interrupt.
    if (listeningRef.current && !recognitionRef.current) return
    stopListening()
    startListening()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, sttBackendReady, moonshineVadReady])
  useEffect(() => {
    if (stage !== 'interview' || !question) return

    const gen = ++speakGenRef.current
    turnGenRef.current += 1
    ignoreTranscriptRef.current = false
    nudgeMutedUntilRef.current = 0
    lastSpeechAtRef.current = 0
    answerWindowStartedAtRef.current = 0
    noAnswerSkipTriggeredRef.current = false
    nudgeEndedAtRef.current = 0
    lastActivityAtRef.current = 0
    setSkipWarnedAt(0)
    typedDraftRef.current = false
    continueNudgedAtRef.current = 0
    timeUpAtRef.current = 0
    saveFailCountRef.current = 0
    resubmitNotBeforeRef.current = 0
    timeNudgedRef.current = false
    timeUpRef.current = false
    secondsLeftRef.current = QUESTION_SECONDS
    setNoAnswerNotice('')
    setDraft('')
    draftRef.current = ''
    baseDraftRef.current = ''
    transcriptCommittedRef.current = ''
    markSttPhase('idle')
    setAiSpeaking(true)
    aiSpeakingRef.current = true

    // Must match the prefetch key exactly (interviewTurnFlow.questionSpokenText).
    // Only the question the interview resumed at matches (later questions have higher indexes).
    const resumedHere = resumedAtIndexRef.current === current
    const spoken = questionSpokenText(question, current, firstName, undefined, {
      resumed: resumedHere,
      seed: sessionIdRef.current || '',
    })
    // Every question gets a fresh 3:00; the clock itself only runs once Ava has finished asking.
    setSecondsLeft(QUESTION_SECONDS)
    const closing = isClosingStatement(question)

    const endQuestionUtterance = () => {
      if (speakingKindRef.current === 'question') speakingKindRef.current = null
      setAiSpeaking(false)
      aiSpeakingRef.current = false
    }
    /** The answer window opens: start the clock, prefetch what Ava says next while the candidate answers. */
    const openAnswerWindow = () => {
      listenAfterTtsRef.current = true
      answerWindowStartedAtRef.current = Date.now()
      const nextLine = nextPrefetchText(questionsRef.current, current, firstName)
      if (nextLine) prefetchSpeech(nextLine)
      tickKickRef.current()
    }

    const beginQuestion = () => {
      if (gen !== speakGenRef.current || stageRef.current !== 'interview') return
      questionStartedAtRef.current = Date.now()
      setAiSpeaking(true)
      aiSpeakingRef.current = true
      if (!closing) {
        // Mic stays up while she asks. The echo gate drops her own line.
        speakingKindRef.current = 'question'
        spokenLineRef.current = spoken
        listenAfterTtsRef.current = true
        if (micOnRef.current && speechSupported) startListening()
      } else {
        speakingKindRef.current = null
        spokenLineRef.current = ''
        listenAfterTtsRef.current = false
      }
      speakQuestion()
    }

    const speakQuestion = () => speakText(spoken, {
      onStart: () => {
        if (gen === speakGenRef.current) {
          setAiSpeaking(true)
          aiSpeakingRef.current = true
        }
      },
      onEnd: () => {
        if (gen !== speakGenRef.current) return
        endQuestionUtterance()
        if (closing) {
          finishAfterClosing()
          return
        }
        openAnswerWindow()
        if (
          stageRef.current === 'interview' &&
          micOnRef.current &&
          !listeningRef.current
        ) {
          startListening()
        }
      },
      onError: () => {
        if (gen !== speakGenRef.current) return
        endQuestionUtterance()
        if (closing) {
          finishAfterClosing()
          return
        }
        openAnswerWindow()
        if (stageRef.current === 'interview' && micOnRef.current) startListening()
      },
    })

    // The acknowledgement of the last answer may still be playing: the question follows it back to back (its audio
    // is usually prefetched, so there is no network wait in between). The mic opens when the question starts.
    const ack = ackPlaybackRef.current
    if (ack) void ack.then(beginQuestion)
    else beginQuestion()

    return () => {
      speakGenRef.current += 1
      // The acknowledgement carries on into the next question; everything else Ava was saying stops.
      if (speakingKindRef.current !== 'ack') {
        speakingKindRef.current = null
        cancelSpeech()
      }
      stopListening()
      setAiSpeaking(false)
      aiSpeakingRef.current = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, current, question?.text])

  useEffect(() => {
    if (stage !== 'interview') return
    // Event-driven answer loop: runs at the exact moment a decision can change (answerTickWakeAt), whenever new
    // speech / a phase change / the answer window kicks it, and at least once a second as a safety net (answer
    // clock, time-up, a stuck capture). It used to poll every 400 ms, which added up to 0.4 s per step.
    let timer: number | undefined
    let alive = true
    const tick = () => {
      if (
        finishingRef.current ||
        advancingRef.current ||
        aiSpeakingRef.current ||
        interviewBanned ||
        isClosingQuestionAt(questionsRef.current, currentRef.current)
      ) {
        return
      }
      const now = Date.now()
      const vadSpeaking = moonshineVadRef.current?.isSpeaking() ?? false
      const transcribeInFlight = moonshineVadRef.current?.transcribeInFlight() ?? false
      // Recover cleanly across all STT paths if 'capturing' stalled without active VAD or transcription.
      if (
        sttPhaseRef.current === 'capturing' &&
        sttPhaseSinceRef.current > 0 &&
        (now - sttPhaseSinceRef.current >= CAPTURE_STUCK_MS ||
          (!vadSpeaking && !transcribeInFlight && now - sttPhaseSinceRef.current >= 1_800))
      ) {
        markSttPhase('idle')
      }
      const effectivePhase = effectiveAnswerSttPhase({
        sttPhase: sttPhaseRef.current,
        vadSpeaking,
        transcribeInFlight,
      })
      const turnSignals = {
        transcript: draftRef.current,
        lastSpeechAt: lastSpeechAtRef.current,
        sttPhase: effectivePhase,
        vadSpeaking,
        transcribeInFlight,
        typedDraft: typedDraftRef.current,
      }
      // Rules (and the no-answer timeout) live in answerTiming.decideAnswerTick.
      const decision = decideAnswerTick({
        now,
        transcript: draftRef.current,
        sttPhase: effectivePhase,
        lastSpeechAt: lastSpeechAtRef.current,
        answerWindowStartedAt: answerWindowStartedAtRef.current,
        nudged: noAnswerSkipTriggeredRef.current,
        secondsLeft: secondsLeftRef.current,
        timeNudged: timeNudgedRef.current,
        countdownStartedAt: countdownStartedAtRef.current,
        commandsMuted: Date.now() < nudgeMutedUntilRef.current,
        nudgeEndedAt: nudgeEndedAtRef.current,
        lipsMoving: lipRef.current.moving(now),
        lipsStill: lipRef.current.still(now),
        lastActivityAt: lastActivityAtRef.current,
        typedDraft: typedDraftRef.current,
        muted: !micOnRef.current,
        continueNudgedAt: continueNudgedAtRef.current,
      })
      // A failed save is retried with a growing pause (2 s, 4 s, 8 s), not every tick. Time-up bypasses backoff.
      if (
        !timeUpRef.current &&
        now < resubmitNotBeforeRef.current &&
        (decision === 'start-countdown' || decision === 'submit' || decision === 'submit-now')
      ) {
        return
      }
      if (decision === 'start-countdown') {
        countdownStartedAtRef.current = Date.now()
        setEndingCountdown(true)
        return
      }
      if (decision === 'cancel-countdown') {
        countdownStartedAtRef.current = 0
        setEndingCountdown(false)
        return
      }
      if (decision === 'submit' || decision === 'submit-now') {
        countdownStartedAtRef.current = 0
        setEndingCountdown(false)
        submitAnswerRef.current(decision === 'submit' ? 'voice-complete' : 'said-next')
      } else if (timeUpRef.current) {
        // A live transcription joins for up to 12 s. The 4 s grace is only when nothing is in flight.
        if (
          transcribeInFlight ||
          timeUpCanAdvance({
            now,
            lastSpeechAt: lastSpeechAtRef.current,
            sttPhase: effectivePhase,
            answerWindowStartedAt: answerWindowStartedAtRef.current,
            phaseSince: sttPhaseSinceRef.current,
            transcribeInFlight,
            vadSpeaking,
            timeUpAt: timeUpAtRef.current,
          })
        ) {
          submitAnswerRef.current('time-up')
        }
      } else if (decision === 'nudge') {
        if (shouldSuppressNoAnswerAdvance(decision, turnSignals)) {
          noAnswerSkipTriggeredRef.current = false
          nudgeEndedAtRef.current = 0
          setSkipWarnedAt(0)
          return
        }
        noAnswerSkipTriggeredRef.current = true
        nudgeEndedAtRef.current = 0
        nudgeCandidate(SILENCE_NUDGE_PROMPT, SILENCE_NUDGE_SPOKEN, () => {
          // The 5 s grace starts when Ava has finished the warning, not when she began it; the screen counts it down.
          nudgeEndedAtRef.current = Date.now()
          setSkipWarnedAt(nudgeEndedAtRef.current)
          tickKickRef.current()
        })
      } else if (decision === 'no-answer-skip') {
        if (shouldSuppressNoAnswerAdvance(decision, turnSignals)) {
          noAnswerSkipTriggeredRef.current = false
          nudgeEndedAtRef.current = 0
          setSkipWarnedAt(0)
          setNoAnswerNotice('')
          return
        }
        setNoAnswerNotice('')
        submitAnswerRef.current('no-answer')
      } else if (decision === 'time-nudge') {
        timeNudgedRef.current = true
        if (shouldSpeakMidTurnNudge(decision, turnSignals)) {
          nudgeCandidate(TIME_LEFT_NUDGE_PROMPT)
        } else {
          showSilentNotice(TIME_LEFT_NUDGE_PROMPT)
        }
      } else if (decision === 'continue-nudge') {
        continueNudgedAtRef.current = Date.now()
        showSilentNotice(CONTINUE_NUDGE_SPOKEN)
      }
    }
    const nextDelay = () => {
      const now = Date.now()
      const effectivePhase = effectiveAnswerSttPhase({
        sttPhase: sttPhaseRef.current,
        vadSpeaking: moonshineVadRef.current?.isSpeaking() ?? false,
        transcribeInFlight: moonshineVadRef.current?.transcribeInFlight() ?? false,
      })
      const wake = answerTickWakeAt({
        now,
        transcript: draftRef.current,
        sttPhase: effectivePhase,
        lastSpeechAt: lastSpeechAtRef.current,
        answerWindowStartedAt: answerWindowStartedAtRef.current,
        nudged: noAnswerSkipTriggeredRef.current,
        countdownStartedAt: countdownStartedAtRef.current,
        nudgeEndedAt: nudgeEndedAtRef.current,
        lipsMoving: lipRef.current.moving(now),
        lipsStill: lipRef.current.still(now),
        lastActivityAt: lastActivityAtRef.current,
        typedDraft: typedDraftRef.current,
        muted: !micOnRef.current,
        continueNudgedAt: continueNudgedAtRef.current,
      })
      if (!wake) return 1_000
      return Math.min(1_000, Math.max(15, wake - now + 15))
    }
    const run = () => {
      window.clearTimeout(timer)
      if (!alive) return
      tick()
      timer = window.setTimeout(run, nextDelay())
    }
    tickKickRef.current = () => {
      if (!alive) return
      window.clearTimeout(timer)
      timer = window.setTimeout(run, 0)
    }
    run()
    return () => {
      alive = false
      window.clearTimeout(timer)
      tickKickRef.current = () => { }
    }
    // Reads the live question through questionsRef. Do not add `questions` here: that would restart the tick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, current, interviewBanned])

  useEffect(() => {
    if (stage !== 'interview') return
    setSecondsLeft(QUESTION_SECONDS)
    let alive = true
    const id = window.setInterval(() => {
      // The 3:00 starts when Ava has finished asking (never while she speaks, never for the closing line).
      if (
        !answerClockRunning({
          answerWindowStartedAt: answerWindowStartedAtRef.current,
          aiSpeaking: aiSpeakingRef.current,
          closing: isClosingQuestionAt(questionsRef.current, currentRef.current),
        }) ||
        advancingRef.current
      ) {
        return
      }
      setSecondsLeft((s) => {
        if (s <= 1) {
          window.clearInterval(id)
          // The answer loop moves on once the candidate is not mid-sentence (answerTiming.timeUpCanAdvance).
          if (alive) {
            timeUpRef.current = true
            timeUpAtRef.current = Date.now()
          }
          secondsLeftRef.current = 0
          return 0
        }
        secondsLeftRef.current = s - 1
        return s - 1
      })
    }, 1000)
    return () => {
      alive = false
      window.clearInterval(id)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, current])

  useEffect(() => {
    if (stage !== 'interview') return
    let inFlight = false
    // What the server already has: only a change is sent (it used to POST the whole list every 5 s per interview,
    // which at scale was most of the API's traffic). The final sync after the interview is unchanged.
    let syncedFingerprint = ''
    const timer = window.setInterval(() => {
      const sid = sessionIdRef.current
      if (!isServerInterviewSession(sid) || inFlight) return
      const events = reviewRef.current.events
      const fingerprint = reviewEventsFingerprint(events)
      if (fingerprint === syncedFingerprint) return
      inFlight = true
      void saveReviewEvents(sid, events)
        .then(() => {
          syncedFingerprint = fingerprint
          setReviewSyncError('')
        })
        .catch(e => setReviewSyncError(candidateSyncErrorMessage(e)))
        .finally(() => { inFlight = false })
    }, REVIEW_SYNC_INTERVAL_MS)
    return () => window.clearInterval(timer)
  }, [stage])

  async function joinInterviewRoom() {
    if (!canStart || starting) return
    // Inside the click, before any await: iOS Safari only lets audio start from a user gesture (B11).
    unlockSpeechAudio()
    const vadCtx = ensureVadAudioContext()
    if (vadCtx && vadCtx.state === 'suspended') {
      void vadCtx.resume().catch(() => undefined)
    }

    const camLabel = streamRef.current?.getVideoTracks()[0]?.label
    if (looksLikeVirtualCamera(camLabel)) {
      setDeviceError(
        `A virtual camera was detected (${camLabel}). Switch to your real webcam and turn off camera software such as OBS or ManyCam to join.`,
      )
      return
    }
    const extended = Boolean((window.screen as unknown as { isExtended?: boolean }).isExtended)
    if (extended && import.meta.env.VITE_BLOCK_MULTI_MONITOR === 'true') {
      setDeviceError('More than one display is connected. Disconnect extra monitors and join again.')
      return
    }

    interviewLockRequireFullscreenRef.current = shouldRequireInterviewFullscreen()
    if (interviewLockRequireFullscreenRef.current) {
      const fs = await requestInterviewFullscreen()
      if (fs.result !== 'granted') {
        setDeviceError(
          fs.result === 'unsupported'
            ? 'This browser cannot enter fullscreen. Use a browser and device that support fullscreen to join the interview.'
            : fullscreenDeniedUserMessage(fs),
        )
        return
      }
    }

    await startInterview()
  }

  useEffect(() => {
    if (!syncingReadinessProfile) return
    let cancelled = false
    void pullProfileFromApi()
      .then((remote) => {
        if (!cancelled && remote) setLiveProfile(remote)
      })
      .finally(() => {
        if (!cancelled) setSyncingReadinessProfile(false)
      })
    return () => {
      cancelled = true
    }
  }, [syncingReadinessProfile])

  async function startInterview() {
    let enteredRoom = false
    try {
      if (syncingReadinessProfile || !interviewReadiness.ready) {
        setDeviceError(
          interviewReadiness.ready
            ? 'Checking your onboarding and resume profile...'
            : interviewReadiness.message,
        )
        setStartRetryable(false)
        setReadinessBlocked(true)
        return
      }
      if (!streamReady) {
        setDeviceError('Allow microphone access before joining the interview room.')
        return
      }
      if (!skipCamera) {
        if (faceStatus.issue === 'multi_person' || faceStatus.severity === 'ban') {
          setDeviceError('More than one person detected — clear the frame to only you before joining.')
          return
        }
        if (faceStatus.severity === 'block' || faceStatus.faceCount !== 1) {
          setDeviceError(`Face check: sit where ${interviewerName} can see your face (move closer if you are far).`)
          return
        }
        if (faceStatus.issue === 'looking_away' && !faceStatus.lookingForward) {
          setDeviceError('Face the camera straight-on before joining.')
          return
        }
      }
      setStarting(true)
      setDeviceError('')
      finishingRef.current = false
      setInterviewBanned(false)
      setBanMessage('')
      multiBanRef.current = 0
      answersRef.current = []
      savedAnswersRef.current = new Map()
      ackedIndexRef.current = null
      ackPlaybackRef.current = null
      integrityRef.current = {
        faceViolations: 0,
        singlePersonOk: true,
        maxFacesSeen: Math.max(1, faceStatus.faceCount),
        multiplePeopleIncidents: 0,
        multiplePeopleSeconds: 0,
        sideLookWarnings: 0,
        tooFarWarnings: 0,
        banned: false,
        // "Continue without camera" chosen explicitly: no "no face" penalty, the recruiter sees "camera off by choice".
        cameraOffByChoice: skipCamera,
      }
      stopAllSpeech()
      try {
        historyRef.current = []
        interviewStartedAtRef.current = Date.now()
        // Session + question batch may already be in flight from the waiting room (no extra UI for that).
        // The voice model gets only a short wait at join: with browser speech available the room opens at once and
        // switches to the on-device model at the next question once it is ready (it never blocks the join for 12 s).
        setJoinPhase('session')
        const voicePromise = prepareVoiceForRoom('join')
        const ackWarmPromise =
          voicePathPromiseRef.current ??
          prepareInterviewVoice(ACK_LINES).catch(() => undefined)
        const sessionPromise = beginLobbySessionPrep(lobbySessionKey, () =>
          runLobbySessionPrep({
            role,
            level,
            profile,
            customJd,
            targetJobRaw,
            roleTrackExplicit: roleTrackExplicitRef.current,
            interviewConsent,
          }),
        )
        const preparedPayload = await sessionPromise
        setJoinPhase('entering')
        // Entering is what makes the interview count (free interview / paid credit), never the waiting room. It runs
        // while the voice model finishes, not after it.
        const sessionPayload = await enterPreparedSession(preparedPayload, () =>
          beginLobbySessionPrep(lobbySessionKey, () =>
            runLobbySessionPrep({
              role,
              level,
              profile,
              customJd,
              targetJobRaw,
              roleTrackExplicit: roleTrackExplicitRef.current,
              interviewConsent,
            }),
          ),
        )
        setJoinPhase('voice')
        const [voice] = await Promise.all([
          voicePromise,
          Promise.race([ackWarmPromise, new Promise((r) => window.setTimeout(r, 2500))]),
        ])
        if (!geminiSttReadyRef.current) {
          void chooseGeminiSttPath().then((path) => {
            if (path === 'gemini') {
              geminiSttReadyRef.current = true
              sttReadyRef.current = true
              setGeminiSttReady(true)
            }
          })
        }
        const { started, targetJob, mergedProfile } = sessionPayload
        activeJobRef.current = targetJob
        const nameFromProfile = displayNameFromSessionProfile(mergedProfile, candidateDisplayName)
        if (nameFromProfile && nameFromProfile !== candidateDisplayName) {
          setCandidateDisplayName(nameFromProfile)
        }
        adaptiveRef.current = started.adaptive !== false
        budgetMinutesRef.current = started.jdFirst ? interviewDurationMinutes(targetJob, started.durationMinutes) : 0
        sessionIdRef.current = started.sessionId
        applyInterviewerSession(started.sessionId || null, started.persona ?? null)
        varietySeedRef.current = started.varietySeed || varietySeedRef.current
        totalTurnsRef.current =
          started.total && started.total > 0
            ? started.total
            : started.questions?.length || MAX_ADAPTIVE_QUESTIONS
        setQuestions(started.questions)
        // Back after a reload / crash: same session, same questions, answers kept; continue where it stopped.
        const resumePoint = resumePointFromStart(started)
        resumedAtIndexRef.current = started.resumed ? resumePoint.current : -1
        const hydratedAnswers = [...resumePoint.answers]
        const hydratedSaved = new Map<number, string>()
        resumePoint.answers.forEach((ans, idx) => {
          if (ans && ans.trim()) hydratedSaved.set(idx, ans)
        })
        if (started.sessionId) {
          for (const [idx, queuedAns] of getQueuedAnswersMap(started.sessionId)) {
            hydratedAnswers[idx] = queuedAns
            if (queuedAns.trim()) hydratedSaved.set(idx, queuedAns)
          }
          void flushInterviewAnswerOutbox(started.sessionId)
        }
        answersRef.current = hydratedAnswers
        savedAnswersRef.current = hydratedSaved
        historyRef.current = resumePoint.history
        setCurrent(resumePoint.current)
        setLobbyNotice('')
        setDraft('')
        setResult(null)
        setRecordingUrl(null)
        // Without browser speech, a still-loading voice model means typed answers until it is ready.
        setShowTypeFallback(!speechSupported || (voice === 'fallback' && !webSpeechSupported))
        if (recordingConsent && !sessionIdRef.current) throw new Error('We could not connect to your interview. Please reconnect before starting a recording.')

        markInterviewStartedFlag()
        void markCandidateOnboardingCompleteAfterInterview()
        setStage('interview')
        enteredRoom = true
        reviewRef.current = new ReviewEventTracker({ externalMultiPerson: true })
        multiPersonRef.current = new MultiPersonMonitor(onMultiPersonIncident)
        setMultiPersonActive(false)
        interviewStartedAtRef.current = Date.now()
        // This epoch is also the recording timeline origin.
        if (streamRef.current && recordingConsent && isServerInterviewSession(sessionIdRef.current)) {
          const ok = recorderRef.current.start(streamRef.current)
          setIsRecording(ok)
          if (!ok) {
            console.warn('[InterviewPage] recording unavailable in this browser — answers still score')
          }
        } else if (streamRef.current && recordingConsent) {
          console.warn('[InterviewPage] interview server unreachable — session not recorded, answers still score')
        }

        window.setTimeout(() => attachStream(roomVideoRef.current), 50)
        window.setTimeout(() => attachStream(roomVideoRef.current), 300)
      } catch (err) {
        if (err instanceof InterviewBookedError || (err instanceof Error && err.name === INTERVIEW_BOOKED_ERROR)) {
          // A booked slot that has not opened (enforced by the server in every tab): show the lock and countdown.
          invalidateLobbySessionPrep()
          const booked = err as InterviewBookedError
          if (storeBookingLock(booked.booking, booked.serverNow)) setBookingVersion((v) => v + 1)
          setStartRetryable(false)
          setDeviceError(booked.message)
          return
        }
        const paymentRequired = err instanceof Error && err.name === RETAKE_PAYMENT_REQUIRED_ERROR
        const blockedByReadiness =
          err instanceof Error &&
          (err.name === RESUME_REQUIRED_ERROR || err.name === ONBOARDING_INCOMPLETE_ERROR)
        setRetakePaymentRequired(paymentRequired)
        setReadinessBlocked(blockedByReadiness)
        setStartRetryable(!paymentRequired && !blockedByReadiness)
        // Never developer text (API keys, "Failed to fetch") in front of the candidate.
        setDeviceError(
          (paymentRequired || blockedByReadiness) && err instanceof Error
            ? err.message
            : candidateStartErrorMessage(err),
        )
      } finally {
        setStarting(false)
        setJoinPhase('')
      }
    } finally {
      if (!enteredRoom) exitInterviewFullscreen()
    }
  }

  /**
   * Waits for the on-device voice model. In the lobby ('lobby') it only warms the model and never gives up on it.
   * At join ('join') the wait is short when the browser has its own speech recognition: the room opens on that and
   * moves to the on-device model at the next question once it is ready. Only a real failure (not a slow download)
   * switches the whole session to browser speech. Without browser speech the join waits up to
   * LOBBY_STT_WAIT_CAP_MS, then typed answers are offered until the model is ready.
   */
  async function prepareVoiceForRoom(mode: 'lobby' | 'join' = 'lobby'): Promise<'done' | 'fallback'> {
    if (webSpeechFallbackRef.current) return 'done'
    if (isLobbySttReady(lobbySttSnapshotRef.current)) return 'done'
    if (!geminiSttReadyRef.current) {
      const path = await chooseGeminiSttPath()
      if (path === 'gemini') {
        geminiSttReadyRef.current = true
        sttReadyRef.current = true
        setGeminiSttReady(true)
        lobbySttSnapshotRef.current = { ...lobbySttSnapshotRef.current, geminiSttReady: true }
        if (isLobbySttReady(lobbySttSnapshotRef.current)) return 'done'
      } else if (path === 'unavailable') {
        moonshineStt.preloadNow()
      }
    }
    const failed = (): 'fallback' => {
      if (webSpeechSupported) markWebSpeechFallback()
      return 'fallback'
    }
    if (
      moonshineInitFailed ||
      (!geminiSttReadyRef.current && lobbySttSnapshotRef.current.moonshineStatus === 'error')
    ) {
      return failed()
    }
    const capMs = mode === 'lobby' ? 120_000 : webSpeechSupported ? JOIN_STT_WAIT_WITH_WEB_SPEECH_MS : LOBBY_STT_WAIT_CAP_MS
    const gate = await Promise.race([
      waitForLobbyLocalStt(() => lobbySttSnapshotRef.current, {
        waitMoonshine: async (maxMs) => {
          if (geminiSttReadyRef.current) return true
          return moonshineStt.waitUntilReady(maxMs)
        },
        waitVad: async (maxMs) => {
          const deadline = Date.now() + maxMs
          while (Date.now() < deadline) {
            if (lobbySttSnapshotRef.current.vadReady) return true
            await new Promise((r) => setTimeout(r, 200))
          }
          return lobbySttSnapshotRef.current.vadReady
        },
        moonshineMaxMs: capMs,
        vadMaxMs: capMs,
        pollMs: 250,
      }),
      new Promise<{ ok: false; reason: string }>((resolve) =>
        window.setTimeout(() => resolve({ ok: false, reason: 'timeout' }), capMs),
      ),
    ])
    if (gate.ok) return 'done'
    // Still downloading is not a failure: keep the on-device model for later questions.
    // The snapshot is a ref and may have changed while waiting (TypeScript still narrows it from above).
    const statusNow: string = lobbySttSnapshotRef.current.moonshineStatus
    if ((statusNow === 'error' && !geminiSttReadyRef.current) || moonshineInitFailed) return failed()
    return 'fallback'
  }

  /** Warm voice models in the lobby so join only waits on the session API (no step list in UI). */
  useEffect(() => {
    if (stage !== 'setup' || !streamReady || !interviewConsent || lobbyVoicePrepRef.current) return
    lobbyVoicePrepRef.current = true
    void prepareVoiceForRoom('lobby')
    // prepareVoiceForRoom is stable for lobby lifecycle
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, streamReady, interviewConsent])

  /**
   * Ava's voice, decided once in the lobby: the acknowledgement clips are downloaded (kept in memory for the whole
   * interview) and, if the neural voice cannot deliver them, the interview uses the device voice from the start
   * instead of paying a timeout on every line.
   */
  useEffect(() => {
    if (stage !== 'setup' || !interviewConsent || voicePathPrepRef.current) return
    voicePathPrepRef.current = true
    voicePathPromiseRef.current = prepareInterviewVoice(ACK_LINES)
      .then(() => {
        // Kept in memory for the whole interview, so they start instantly in the interviewer's voice.
        prefetchSpeech(MOVE_ON_LINE, { pinned: true })
        prefetchSpeech(SILENCE_NUDGE_SPOKEN, { pinned: true })
      })
      .catch(() => undefined)
  }, [stage, interviewConsent])

  /** Question batch + session start run silently while the candidate is in the waiting room. */
  useEffect(() => {
    if (stage !== 'setup' || !interviewConsent) return
    if (syncingReadinessProfile || !interviewReadiness.ready) return
    if (scheduledInviteAccess && !scheduledInviteAccess.canStart) return
    void beginLobbySessionPrep(lobbySessionKey, () =>
      runLobbySessionPrep({
        role,
        level,
        profile,
        customJd,
        targetJobRaw,
        roleTrackExplicit: roleTrackExplicitRef.current,
        interviewConsent,
      }),
    )
      .then(({ started }) => {
        // One identity for the whole interview: the server's persona (name, face, voice) is applied BEFORE the
        // introduction is prefetched, so the lobby, the screen and the spoken "I am …" all match.
        applyInterviewerSession(started.sessionId || null, started.persona ?? null)
        // The first question (with the introduction) downloads while the candidate is in the lobby.
        const at = resumePointFromStart(started).current
        const firstLine = questionSpokenText(started.questions?.[at], at, firstName, undefined, {
          resumed: Boolean(started.resumed),
          seed: started.sessionId || '',
        })
        if (firstLine) prefetchSpeech(firstLine)
        if (started.resumed) {
          const n = (started.questionIndex ?? 0) + 1
          setLobbyNotice(`You have an interview in progress. Enter the room to continue from question ${n} — your earlier answers are saved.`)
        } else if (started.previousAttempt?.message) {
          setLobbyNotice(started.previousAttempt.message)
        }
      })
      .catch((err) => {
        if (err instanceof InterviewBookedError) {
          invalidateLobbySessionPrep()
          if (storeBookingLock(err.booking, err.serverNow)) setBookingVersion((v) => v + 1)
          return
        }
        // A retake that needs payment is known now: say so in the lobby instead of after the device check and Enter.
        if (err instanceof Error && err.name === RETAKE_PAYMENT_REQUIRED_ERROR) {
          invalidateLobbySessionPrep()
          setRetakePaymentRequired(true)
          setStartRetryable(false)
          setDeviceError(err.message)
          // They cannot start from here: release the camera and microphone instead of keeping them on.
          stopTracks()
        } else if (
          err instanceof Error &&
          (err.name === RESUME_REQUIRED_ERROR || err.name === ONBOARDING_INCOMPLETE_ERROR)
        ) {
          invalidateLobbySessionPrep()
          setReadinessBlocked(true)
          setStartRetryable(false)
          setDeviceError(err.message)
          stopTracks()
        }
        /* otherwise join will retry; never surface “preparing questions” in the lobby */
      })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, interviewConsent, lobbySessionKey, scheduledInviteAccess?.canStart, syncingReadinessProfile, interviewReadiness.ready])

  async function endInterviewEarly() {
    if (advancingRef.current || finishingRef.current || stage !== 'interview') return
    advancingRef.current = true
    setLeaveConfirm(false)
    // An answer still being spoken/transcribed belongs to the interview: flush and wait briefly before snapshotting.
    await moonshineVadRef.current?.flush()
    await moonshineVadRef.current?.joinTranscript(LEAVE_TRANSCRIPT_JOIN_MS)
    if (finishingRef.current || stageRef.current !== 'interview') {
      advancingRef.current = false
      return
    }
    stopAllSpeech()
    const next = [...answersRef.current]
    next[current] = draftRef.current.trim()
    answersRef.current = next
    if (
      !hasSubstantiveInterviewProgress(
        next,
        historyRef.current,
        draftRef.current,
        MIN_ANSWER_CHARS,
      )
    ) {
      advancingRef.current = false
      void recorderRef.current.stop()
      leaveInterviewRoom(navigate)
      return
    }
    finishingRef.current = true
    advancingRef.current = false
    finish(next, false)
  }

  /** Ava has said the closing line (a goodbye, not a question): finish without waiting for an "answer". */
  function finishAfterClosing() {
    if (finishingRef.current || stageRef.current !== 'interview') return
    stopListening()
    const next = [...answersRef.current]
    next[currentRef.current] = ''
    answersRef.current = next
    finishingRef.current = true
    finish(next, false)
  }

  /** Show a non-speaking status prompt on screen without interrupting candidate speech with TTS. */
  function showSilentNotice(text: string) {
    const forIndex = currentRef.current
    setNoAnswerNotice(text)
    window.setTimeout(() => {
      if (currentRef.current === forIndex) setNoAnswerNotice((n) => (n === text ? '' : n))
    }, 6000)
  }

  /**
   * The candidate has been quiet: Ava says `text` (on screen too) and then KEEPS LISTENING. Silence never moves to
   * the next question (owner rule); only an answer, a skip, or the time running out does.
   */
  function nudgeCandidate(text: string, spoken: string = text, onDone?: () => void) {
    const forIndex = currentRef.current
    // The microphone keeps running: nothing the candidate says during the nudge is lost. Ava's own words are
    // kept out of the spoken-command check while she talks (and the spoken line has no "next question" in it).
    setNoAnswerNotice(text)
    nudgeMutedUntilRef.current = Date.now() + 60_000
    speakingKindRef.current = 'nudge'
    spokenLineRef.current = spoken
    setAiSpeaking(true)
    aiSpeakingRef.current = true
    let done = false
    const after = () => {
      if (done) return
      done = true
      if (speakingKindRef.current === 'nudge') speakingKindRef.current = null
      setAiSpeaking(false)
      aiSpeakingRef.current = false
      nudgeMutedUntilRef.current = Date.now() + 1_500
      if (currentRef.current === forIndex) onDone?.()
      window.setTimeout(() => {
        if (currentRef.current === forIndex) setNoAnswerNotice((n) => (n === text ? '' : n))
      }, 6000)
      if (finishingRef.current || stageRef.current !== 'interview' || currentRef.current !== forIndex) return
      if (micOnRef.current && !listeningRef.current && !aiSpeakingRef.current) startListening()
    }
    speakText(spoken, { onEnd: after, onError: after })
  }

  /** "Skip question": the candidate chose to move on without answering this one. No transcript join. */
  function skipQuestion() {
    if (finishingRef.current || advancingRef.current || stage !== 'interview') return
    ignoreTranscriptRef.current = true
    void submitAnswer('skip')
  }

  /**
   * The acknowledgement after an answer ("Thank you." / "Got it." / "Okay, thanks."), played from memory (downloaded
   * once in the lobby) or straight away by the device voice: never a live TTS request per turn. Said once per
   * question (B5: retries of the same question never repeat it). Nothing waits on it except the next question's
   * audio, which follows it back to back; it resolves after at most ACK_MAX_MS whatever happens.
   */
  function speakSaveAck(index: number, answered = true): Promise<void> | null {
    if (!shouldSpeakAck(ackedIndexRef.current, index)) return null
    ackedIndexRef.current = index
    const line = answered ? pickAckLine(lastAckLineRef.current) : MOVE_ON_LINE
    if (answered) lastAckLineRef.current = line
    return playAckLine(line)
  }

  /** Play a short interviewer line between turns (acknowledgement / bridge); the next question waits for it. */
  function playAckLine(line: string): Promise<void> | null {
    spokenLineRef.current = line
    speakingKindRef.current = 'ack'
    setAiSpeaking(true)
    aiSpeakingRef.current = true
    let settled = false
    let playback: Promise<void> | null = null
    playback = new Promise<void>((resolve) => {
      let cap: number | undefined
      const done = () => {
        if (settled) return
        settled = true
        window.clearTimeout(cap)
        if (playback && ackPlaybackRef.current === playback) ackPlaybackRef.current = null
        // The next question may already have taken over: only clear what still belongs to the acknowledgement.
        if (speakingKindRef.current === 'ack') {
          speakingKindRef.current = null
          setAiSpeaking(false)
          aiSpeakingRef.current = false
        }
        resolve()
      }
      cap = window.setTimeout(done, ACK_MAX_MS)
      speakTextInstant(line, { onEnd: done, onError: done })
    })
    if (!settled) ackPlaybackRef.current = playback
    return playback
  }

  /** Stop an acknowledgement that is still playing (the question stays on screen after a failure). */
  function stopAck() {
    if (speakingKindRef.current === 'ack') {
      cancelSpeech()
      speakingKindRef.current = null
      setAiSpeaking(false)
      aiSpeakingRef.current = false
    }
    ackPlaybackRef.current = null
  }

  async function submitAnswer(reason: AdvanceReason = 'submit') {
    if (finishingRef.current || stage !== 'interview' || questions.length === 0) {
      return
    }
    if (interviewBanned || advancingRef.current) return
    lastAdvanceReasonRef.current = reason
    countdownStartedAtRef.current = 0
    setEndingCountdown(false)
    setSaveFailedNotice('')

    const waitsForTranscript =
      reason === 'submit' || reason === 'voice-complete' || reason === 'said-next' || reason === 'time-up'

    // Before any await, so a second tick cannot submit again while the join or the save is running.
    advancingRef.current = true
    setAdvancing(true)
    const index = current
    const draftBeforeSubmit = draftRef.current
    let answer = ''

    /**
     * The question stays on screen (the answer could not be saved, or the next question could not be loaded, B1):
     * the draft gets the answer back plus any words said meanwhile, the answer window stays open, and a Retry is
     * shown. After a next-question failure the loop does not auto-resubmit (lastSpeechAt cleared) until the
     * candidate speaks again or presses Retry / Submit / Skip, none of which can send an empty answer over the
     * saved one (answerToSend).
     */
    const stayOnQuestion = (notice: string, opts: { autoResubmit: boolean }) => {
      answerTakenRef.current = false
      const baseRestore = reason === 'skip' && !answer.trim() ? draftBeforeSubmit : answer
      const back = mergeLateWords(baseRestore, lateWordsRef.current)
      lateWordsRef.current = ''
      ignoreTranscriptRef.current = false
      draftRef.current = back
      setDraft(back)
      transcriptCommittedRef.current = back
      baseDraftRef.current = back
      let autoResubmit = opts.autoResubmit
      let shown = notice
      if (autoResubmit) {
        // Back off (2 s, 4 s, 8 s) instead of re-sending on the next tick: an always-failing save sent 66 requests in
        // 40 s and the status flickered. After MAX_AUTO_SAVE_RETRIES the candidate presses Retry (or we retry online).
        saveFailCountRef.current += 1
        if (saveFailCountRef.current > MAX_AUTO_SAVE_RETRIES) {
          autoResubmit = false
          shown = `${notice} Check your connection, then press Retry.`
        } else {
          const waitMs = 2_000 * 2 ** (saveFailCountRef.current - 1)
          resubmitNotBeforeRef.current = Date.now() + waitMs
          shown = `${notice} Retrying in ${Math.round(waitMs / 1000)} s…`
          window.setTimeout(() => tickKickRef.current(), waitMs + 20)
        }
      }
      if (!autoResubmit) {
        lastSpeechAtRef.current = 0
        timeUpRef.current = false
      }
      if (!answerWindowStartedAtRef.current) answerWindowStartedAtRef.current = Date.now()
      stopAck()
      setSaveFailedNotice(shown)
      listenAfterTtsRef.current = true
      if (micOnRef.current) startListening()
    }

    /** Move to question `to`; the per-question state is reset first so no tick acts on the old answer meanwhile. */
    const moveTo = (to: number) => {
      // A spoken answer may continue after a thinking pause that looked like its end: keep it open briefly.
      carryOverRef.current =
        reason === 'voice-complete' && answer.trim()
          ? { index, question: questions[index], answer, until: Date.now() + CARRY_OVER_MS }
          : null
      currentRef.current = to
      turnGenRef.current += 1
      segmentStartedAtRef.current = 0
      questionStartedAtRef.current = 0
      lastSpeechAtRef.current = 0
      answerWindowStartedAtRef.current = 0
      countdownStartedAtRef.current = 0
      setEndingCountdown(false)
      draftRef.current = ''
      setDraft('')
      transcriptCommittedRef.current = ''
      baseDraftRef.current = ''
      timeUpRef.current = false
      if (answer) setDeviceError('')
      setCurrent(to)
    }

    try {
      if (reason === 'skip') {
        ignoreTranscriptRef.current = true
        draftRef.current = ''
        setDraft('')
        transcriptCommittedRef.current = ''
        baseDraftRef.current = ''
        listenAfterTtsRef.current = false
        stopAllSpeech()
      } else if (waitsForTranscript) {
        const submitStartedAt = Date.now()
        const draftBeforeFlush = draftRef.current
        // Cancel her voice only. Flush any active speech segment so clicking Submit never drops the tail, then wait.
        speakGenRef.current += 1
        cancelSpeech()
        setAiSpeaking(false)
        aiSpeakingRef.current = false
        await moonshineVadRef.current?.flush()
        await moonshineVadRef.current?.joinTranscript(TRANSCRIPT_JOIN_MS)
        if (finishingRef.current || stageRef.current !== 'interview') return
        const newSpeechDuringFlush = segmentStartedAtRef.current > submitStartedAt
        if (
          shouldResumeListeningInsteadOfSubmitting({
            reason,
            timeUp: timeUpRef.current,
            vadSpeaking: moonshineVadRef.current?.isSpeaking() ?? false,
            transcribeInFlight: moonshineVadRef.current?.transcribeInFlight() ?? false,
            sttPhase: sttPhaseRef.current,
            transcriptBeforeJoin: newSpeechDuringFlush ? '' : draftBeforeFlush,
            transcriptAfterJoin: draftRef.current,
          })
        ) {
          listenAfterTtsRef.current = true
          if (micOnRef.current && speechSupported) startListening()
          tickKickRef.current()
          return
        }
        speakingKindRef.current = null
      } else {
        listenAfterTtsRef.current = false
        stopAllSpeech()
      }

      // Never an empty answer over one this question already saved (B1).
      answer = answerToSend({ reason, draft: reason === 'skip' ? '' : draftRef.current, savedAnswer: savedAnswersRef.current.get(index) })
      // B7: from here on, new words are held (lateWordsRef) instead of joining the answer that is being sent.
      answerTakenRef.current = true
      lateWordsRef.current = ''
      const next = [...answersRef.current]
      next[index] = answer
      answersRef.current = next

      const priorAnsweredCount = next.slice(0, index).filter((a) => a && a.trim()).length
      if (isEndInterviewCommand(answer)) {
        if (
          priorAnsweredCount < 1 &&
          !answer.replace(/\b(please|can|could|we|let|us|want|to|end|stop|finish|done|the|this|interview)\b/gi, '').trim()
        ) {
          answerTakenRef.current = false
          setDeviceError('Share at least one answer first, then say "end the interview".')
          listenAfterTtsRef.current = true
          speakingKindRef.current = null
          if (micOnRef.current) startListening()
          return
        }
        finishingRef.current = true
        finish(next, false)
        return
      }

      if (
        !adaptiveRef.current &&
        index >= questions.length - 1
      ) {
        finishingRef.current = true
        finish(next, false)
        return
      }

      const currentQuestion = questions[index]
      const nextHistory = [...historyRef.current]
      while (nextHistory.length < index) {
        const gapIdx = nextHistory.length
        nextHistory.push({ question: questions[gapIdx] || currentQuestion, answer: answersRef.current[gapIdx] || '' })
      }
      nextHistory[index] = { question: currentQuestion, answer }
      historyRef.current = nextHistory
      // Last turn, or a job-link interview past its 20-minute budget: save, then wrap up.
      const finishesHere =
        (adaptiveRef.current && historyRef.current.length >= totalTurnsRef.current) ||
        isInterviewOverBudget(interviewStartedAtRef.current, Date.now(), budgetMinutesRef.current)
      const nextIdx = index + 1
      const preloaded = questions[nextIdx]
      const serverSession = isServerInterviewSession(sessionIdRef.current)
      const hasPreloadedNext =
        isPreloadedInterviewQuestion(preloaded) && !isDeferredAdaptiveQuestion(preloaded)
      const usePreloaded =
        !serverSession ||
        finishesHere ||
        !adaptiveRef.current ||
        hasPreloadedNext

      // Ava acknowledges at once, from memory. Next question speech queues cleanly behind ackPlaybackRef in beginQuestion.
      if (serverSession) speakSaveAck(index, Boolean(answer.trim()) && reason !== 'skip')

      // Persist the answer in the background durable outbox immediately so advancing to the next question never stalls.
      if (serverSession && sessionIdRef.current) {
        if (answer.trim()) savedAnswersRef.current.set(index, answer)
        enqueueInterviewAnswer(
          {
            sessionId: sessionIdRef.current,
            questionIndex: index,
            question: currentQuestion,
            answer,
            advanceReason: reason,
          },
          {
            onTerminal: (detail) => {
              if (detail.ended) {
                setConnectionNotice('Your interview session has ended.')
              }
            },
          },
        )
      }

      const flushFinalTurnLateWords = () => {
        if (!lateWordsRef.current.trim()) return
        const merged = mergeLateWords(next[index] ?? '', lateWordsRef.current)
        next[index] = merged
        answersRef.current = next
        if (nextHistory[index]) nextHistory[index] = { question: currentQuestion, answer: merged }
        historyRef.current = nextHistory
        if (merged.trim()) savedAnswersRef.current.set(index, merged)
        lateWordsRef.current = ''
        if (serverSession && sessionIdRef.current) {
          clearAnswerDraft(sessionIdRef.current, index)
          enqueueInterviewAnswer({
            sessionId: sessionIdRef.current,
            questionIndex: index,
            question: currentQuestion,
            answer: merged,
            advanceReason: reason,
          })
        }
      }

      if (finishesHere) {
        flushFinalTurnLateWords()
        finishingRef.current = true
        finish(next, false)
        return
      }

      if (usePreloaded) {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          setConnectionNotice(OFFLINE_ANSWER_MESSAGE)
          const onBack = () => {
            window.removeEventListener('online', onBack)
            setConnectionNotice(ANSWER_SAVED_MESSAGE)
            window.setTimeout(() => setConnectionNotice((n) => (n === ANSWER_SAVED_MESSAGE ? '' : n)), 5000)
          }
          window.addEventListener('online', onBack)
        }
        const preloadedSpoken = questionSpokenText(preloaded, nextIdx, firstName)
        if (preloadedSpoken) prefetchSpeech(preloadedSpoken)
        moveTo(nextIdx)
        return
      }

      // Deferred adaptive turn (e.g. live follow-up or dynamic turn): request from /api/interview/next now.
      const controller = new AbortController()
      nextAbortRef.current = controller
      const fetchNext = () =>
        sendWithReconnect(
          () =>
            fetchNextAdaptiveQuestion({
              sessionId: sessionIdRef.current,
              role,
              level,
              profile: getProfile(),
              jobDescription: customJd,
              explicitRoleTrack:
                roleTrackExplicitRef.current ||
                Boolean(targetJobRaw) ||
                customJd.trim().length >= 40,
              totalTurns: totalTurnsRef.current,
              history: historyRef.current,
              lastQuestion: currentQuestion,
              lastAnswer: answer,
              varietySeed: varietySeedRef.current,
              questionIndex: index,
              advanceReason: reason,
              signal: controller.signal,
            }),
          {
            onOffline: () => setConnectionNotice(OFFLINE_ANSWER_MESSAGE),
            onSaved: () => {
              setConnectionNotice(ANSWER_SAVED_MESSAGE)
              window.setTimeout(() => setConnectionNotice((n) => (n === ANSWER_SAVED_MESSAGE ? '' : n)), 5000)
            },
            cancelled: () => finishingRef.current || stageRef.current !== 'interview',
            signal: controller.signal,
          },
        )

      let nextQuestion: Question
      try {
        nextQuestion = await fetchNext()
      } catch (nextErr) {
        if (finishingRef.current || stageRef.current !== 'interview') return
        if (nextErr instanceof Error && nextErr.message === 'INTERVIEW_COMPLETE') {
          finishingRef.current = true
          finish([...answersRef.current], false)
          return
        }
        if (isPreloadedInterviewQuestion(preloaded)) {
          nextQuestion = preloaded
        } else {
          stayOnQuestion(NEXT_QUESTION_FAILED_MESSAGE, { autoResubmit: false })
          return
        }
      }
      if (finishingRef.current || stageRef.current !== 'interview') return

      if (!nextQuestion) throw new Error('No next question.')
      prefetchSpeech(questionSpokenText(nextQuestion, nextIdx, firstName))
      if (historyRef.current.length >= totalTurnsRef.current) {
        flushFinalTurnLateWords()
        finishingRef.current = true
        finish(next, false)
        return
      }
      setQuestions((prev) => {
        const copy = [...prev]
        while (copy.length <= nextIdx) {
          copy.push(nextQuestion)
        }
        copy[nextIdx] = nextQuestion
        return copy
      })
      moveTo(nextIdx)
    } catch (err) {
      if (finishingRef.current || stageRef.current !== 'interview') return
      if (err instanceof Error && err.message === 'INTERVIEW_COMPLETE') {
        finishingRef.current = true
        finish([...answersRef.current], false)
        return
      }
      stayOnQuestion(NEXT_QUESTION_FAILED_MESSAGE, { autoResubmit: false })
    } finally {
      // Words said while the answer was being sent belong to it: once the interview has moved on they are appended
      // to that answer (they used to be dropped).
      if (lateWordsRef.current.trim() && carryOverRef.current && currentRef.current !== carryOverRef.current.index) {
        appendToPreviousAnswer(lateWordsRef.current)
      }
      answerTakenRef.current = false
      lateWordsRef.current = ''
      nextAbortRef.current = null
      advancingRef.current = false
      setAdvancing(false)
    }
  }

  submitAnswerRef.current = (reason?: AdvanceReason) => {
    void submitAnswer(reason)
  }

  /**
   * Ends the interview and sends the candidate straight to the completion page. Everything after that — syncing the
   * integrity log, uploading the recording, scoring the answers and saving the report — runs in the background; the
   * completion page waits on the scoring job (see lib/interviewFinishJob).
   */
  function finish(finalAnswers: string[], banned: boolean, banReason?: string) {
    const liveQuestions = questionsRef.current.length ? questionsRef.current : questions
    const paired = collectInterviewPairs(liveQuestions, finalAnswers, historyRef.current)
    if (!paired.questions.length) {
      finishingRef.current = false
      setDeviceError('No answered questions to score yet. Answer at least one question, or use Leave to exit.')
      return
    }

    stageRef.current = 'analyzing'
    // Nothing more will be said: stop downloads and free the cached audio.
    nextAbortRef.current?.abort()
    clearSpeechCache()
    // Close an open multi-person incident first: its end feeds the review log, the flags and the counts below.
    multiPersonRef.current?.finish(Date.now() - interviewStartedAtRef.current)
    setMultiPersonActive(false)
    reviewRef.current.finish((Date.now() - interviewStartedAtRef.current) / 1000)
    integrityRef.current.logs = reviewRef.current.events
    if (proctorRef.current && !proctorStoppedRef.current) {
      proctorStoppedRef.current = true
      let sections = proctorRef.current.stop()
      if (!sections.length && reviewRef.current.events.length) {
        sections = reviewEventsToFlagSections(reviewRef.current.events, questions)
      }
      integrityRef.current.flaggedSections = sections.map(({ snapshotDataUrl: _s, snapshotS3Key: _k, ...rest }) => rest)
      proctorRef.current = null
    } else if (!integrityRef.current.flaggedSections?.length && reviewRef.current.events.length) {
      integrityRef.current.flaggedSections = reviewEventsToFlagSections(
        reviewRef.current.events,
        questions,
      )
    }
    setStage('analyzing')
    setIsRecording(false)
    exitInterviewFullscreen()
    if (banned) {
      integrityRef.current.banned = true
      integrityRef.current.banReason =
        banReason ||
        banMessage ||
        integrityRef.current.banReason ||
        'Interview banned: more than one person was detected on camera.'
      integrityRef.current.singlePersonOk = false
    }

    // Snapshot everything the background work needs: this component unmounts as soon as we navigate.
    const sessionId = sessionIdRef.current
    const serverSessionId = isServerInterviewSession(sessionId) ? sessionId : null
    const reviewEvents = [...reviewRef.current.events]
    const integrity = { ...integrityRef.current, logs: reviewEvents }
    const targetJob = activeJobRef.current ?? targetJobRaw
    const scoreProfile = getProfile() ?? profile

    const clipPromise = pendingClipRef.current
      ? Promise.resolve(pendingClipRef.current)
      : recorderRef.current.stop().catch(() => null)

    // Background: integrity log + recording. Never blocks the candidate or the score.
    void (async () => {
      if (serverSessionId) {
        try {
          await saveReviewEvents(serverSessionId, reviewEvents)
        } catch (syncErr) {
          // Review events also ride along on the score payload.
          console.warn('[InterviewPage] final review-event sync failed', syncErr)
        }
      }
      try {
        const clip = await clipPromise
        pendingClipRef.current = clip
        if (!clip || !serverSessionId) return
        const { uploadInterviewRecordingToS3 } = await import('../lib/interviewRecordingUpload')
        const cloud = await uploadInterviewRecordingToS3({
          sessionId: serverSessionId,
          blob: clip.blob,
          durationMs: clip.durationMs,
        })
        if (!cloud.ok && !cloud.skipped) {
          console.warn('[InterviewPage] recording upload failed:', cloud.error)
          await enqueuePendingRecording({
            sessionId: serverSessionId,
            blob: clip.blob,
            mimeType: clip.blob.type || 'video/webm',
            createdAt: new Date().toISOString(),
          })
        }
      } catch (error) {
        console.warn('[InterviewPage] recording upload error', error)
        if (pendingClipRef.current && serverSessionId) {
          await enqueuePendingRecording({
            sessionId: serverSessionId,
            blob: pendingClipRef.current.blob,
            mimeType: pendingClipRef.current.blob.type || 'video/webm',
            createdAt: new Date().toISOString(),
          })
        }
      }
    })()

    // Background: score the answers and save the report. The completion page waits on this job.
    startInterviewFinishJob(
      {
        role,
        level,
        startedAt: new Date(interviewStartedAtRef.current || Date.now()).toISOString(),
        qa: paired.questions.map((q, idx) => ({
          category: q.category || '',
          topic: q.topic || '',
          question: q.text,
          answer: paired.answers[idx] ?? '',
        })),
      },
      async () => {
        if (serverSessionId) {
          await flushInterviewAnswerOutbox(serverSessionId, { maxRetries: 3 })
        }
        const request = {
          role,
          level,
          questions: paired.questions,
          answers: paired.answers,
          profile: scoreProfile,
          integrity,
        }
        let scored: InterviewResult
        try {
          scored = await scoreInterviewRemote({ ...request, sessionId })
        } catch (scoreErr) {
          if (serverSessionId) {
            throw scoreErr
          }
          console.warn('[InterviewPage] offline score fallback triggered', scoreErr)
          scored = await scoreInterviewRemote({ ...request, sessionId: null })
        }
        if (serverSessionId) clearAnswerOutbox(serverSessionId)
        scored.sessionId = sessionId || undefined
        scored.integrity = { ...integrity, ...(scored.integrity ?? {}) }
        saveInterviewResult(stripProctoringForCandidateView(scored))
        if (sessionId) {
          sessionStorage.setItem('hireright.lastInterviewSessionId', sessionId)
        }
        sessionStorage.setItem(PENDING_REPORT_UPLOAD_KEY, '1')
        if (targetJob?.applicationId) {
          attachInterviewToApplicant(targetJob.applicationId, scored)
        }
        if (targetJob && !integrity.banned) {
          try {
            applyToJob({
              title: targetJob.title,
              company: targetJob.company,
              location: 'Remote',
              match: scored.overall,
            })
          } catch {
            // ignore if already applied or score too low
          }
          sessionStorage.removeItem('hireright.targetJob')
          clearPendingJob() // this job's interview is done; the next one is not for it
        }
        try {
          await markCandidateOnboardingCompleteAfterInterview()
        } catch (err) {
          // The completion page retries this before opening the dashboard.
          console.warn('[InterviewPage] onboarding completion sync failed', err)
        }
      },
    )

    // Give the recorder a brief moment to hand over the clip (it needs the camera tracks we stop on unmount),
    // then go straight to the next page.
    void Promise.race([clipPromise, new Promise((resolve) => window.setTimeout(resolve, 1500))]).then(() => {
      finishingRef.current = false
      goToInterviewReportAfterCompletion(navigate)
    })
  }

  function retake() {
    invalidateLobbySessionPrep()
    resetGeminiSttState()
    resetWebSpeechFallback()
    lobbyVoicePrepRef.current = false
    voicePathPrepRef.current = false
    voicePathPromiseRef.current = null
    ackedIndexRef.current = null
    ackPlaybackRef.current = null
    savedAnswersRef.current = new Map()
    historyRef.current = []
    nudgeMutedUntilRef.current = 0
    finishingRef.current = false
    answersRef.current = []
    sessionIdRef.current = null
    varietySeedRef.current = ''
    setSttRetryNonce((n) => n + 1)
    multiBanRef.current = 0
    multiPersonRef.current = null
    setMultiPersonActive(false)
    setInterviewBanned(false)
    setBanMessage('')
    setIsRecording(false)
    void recorderRef.current.stop()
    if (recordingBlobUrlRef.current) {
      URL.revokeObjectURL(recordingBlobUrlRef.current)
      recordingBlobUrlRef.current = null
    }
    setRecordingUrl(null)
    stopAllSpeech()
    setQuestions([])
    setCurrent(0)
    setDraft('')
    setResult(null)
    setSecondsLeft(QUESTION_SECONDS)
    setChecklist([false])
    setDeviceError('')
    setSkipCamera(false)
    setStage('setup')
    if (streamRef.current) {
      setStreamReady(true)
      window.setTimeout(() => attachStream(lobbyVideoRef.current), 50)
    }
  }

  const timeLabel = useMemo(() => {
    const m = Math.floor(secondsLeft / 60)
    const s = secondsLeft % 60
    return `${m}:${s.toString().padStart(2, '0')}`
  }, [secondsLeft])

  const faceBlocks =
    stage === 'setup' && !skipCamera &&
    (faceStatus.severity === 'block' ||
      faceStatus.severity === 'ban' ||
      faceStatus.issue === 'multi_person' ||
      (faceStatus.issue === 'looking_away' && Math.abs(faceStatus.yaw) >= 0.48))
  const faceWarnOnly =
    !skipCamera && faceStatus.severity === 'warn' && !faceBlocks
  const scheduleAllowsStart =
    !scheduledInviteAccess || scheduledInviteAccess.canStart
  const canStart =
    recordingConsent &&
    checklist.every(Boolean) &&
    !starting &&
    !retakePaymentRequired &&
    !readinessBlocked &&
    !syncingReadinessProfile &&
    interviewReadiness.ready &&
    scheduleAllowsStart &&
    (skipCamera || (streamReady && !faceBlocks && faceStatus.faceCount === 1 && framingStable))
  const closingTurn = stage === 'interview' && isClosingStatement(question)
  // While the interviewer is speaking that is what the status says: room noise picked up by the microphone used to
  // flip it to "Recording your answer…" several times a second. A real interruption stops her voice (aiSpeaking
  // turns false), and the recording states show from then on.
  const callStatus = closingTurn
    ? `${interviewerName} is wrapping up — no answer needed`
    : endingCountdown
      ? ENDING_COUNTDOWN_LABEL
      : advancing
        ? slowSave
          ? 'Still saving — your connection is slow, please wait…'
          : 'Saving your answer…'
        : aiSpeaking
          ? noAnswerNotice
            ? `${interviewerName} is checking in — just start talking to answer`
            : `${interviewerName} is speaking — you can answer now or when the question ends`
          : !micOn
            ? 'You’re muted — unmute to answer, or type your answer'
            : sttPhase === 'capturing'
              ? 'Listening to your answer…'
              : sttPhase === 'transcribing'
                ? slowTranscribe
                  ? 'Processing your answer…'
                  : 'Got that — still listening'
                : listening
                  ? 'Your turn — answer when you’re ready, and pause when you’re done'
                  : `Live call with ${interviewerName}`

  const canSubmit =
    !closingTurn &&
    draft.trim().length >= 1 &&
    !aiSpeaking &&
    !faceBlocks &&
    !interviewBanned &&
    !advancing
  return (
    <main className={`${styles.page} ${stage === 'interview' ? styles.pageLocked : ''}`}>
      {stage === 'interview' ? (
        <>
          {guardNotice ? (
            <div className={styles.guardNotice} role="status">
              {guardNotice}
            </div>
          ) : null}
        </>
      ) : null}
      <header className={styles.appBar}>
        <div className={styles.appBrand}>
          <BrandLogo size="md" />
        </div>

        {stage === 'interview' && question ? (
          <div className={styles.appMeta}>
            <span className={styles.livePill} title="Fullscreen and focus are monitored">
              Locked room
            </span>
            {!skipCamera && (
              <span
                className={`${styles.faceBadgeInline} ${faceStatus.severity === 'ok'
                  ? styles.faceOk
                  : faceStatus.severity === 'warn'
                    ? styles.faceWarn
                    : styles.faceBlock
                  }`}
              >
                {faceStatus.label}
              </span>
            )}
            {closingTurn ? null : (
              <span className={secondsLeft < 30 ? styles.timerLow : styles.timer}>
                {timeLabel}
              </span>
            )}
          </div>
        ) : stage === 'analyzing' ? (
          <div className={styles.appMeta}>
            <span className={styles.livePill}>Wrapping up</span>
          </div>
        ) : (
          <button
            type="button"
            className={styles.exitLink}
            onClick={() => leaveInterviewRoom(navigate)}
          >
            Exit
          </button>
        )}
      </header>

      {reviewSyncError && !connectionNotice && <p role="alert" className="ds-alert ds-alert--warning">{reviewSyncError}</p>}
      {connectionNotice && stage === 'interview' && (
        <p role="status" aria-live="polite" className="ds-alert ds-alert--warning">
          {connectionNotice}
        </p>
      )}
      {deviceError && stage === 'interview' && (
        <p role="alert" className={styles.deviceError}>
          {deviceError}
        </p>
      )}
      <AnimatePresence mode="wait">
        {stage === 'setup' && (
          <motion.section
            key="setup"
            className={styles.lobby}
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.4, ease: easeOut }}
          >
            <div className={styles.lobbyHero}>
              <p className={styles.eyebrow}>Waiting room</p>
              <h1>
                {retakePaymentRequired ? (
                  <>Hi {firstName}, you&apos;ve used your free interview</>
                ) : knownInterviewer ? (
                  <>
                    Hi {firstName}, meet your interviewer <em>{knownInterviewer.name}</em>
                  </>
                ) : (
                  <>Hi {firstName}, your interview is almost ready</>
                )}
              </h1>
              <p className={styles.sub}>
                A live voice call. Speak naturally — your interviewer pauses when you talk, and the next question
                starts after you finish.
              </p>
              <div className={styles.avaIntro}>
                <InterviewerAvatar state="idle" variant="badge" />
                <p>
                  {knownInterviewer ? (
                    <>
                      You&apos;ll be speaking with <strong>{knownInterviewer.name}</strong> · AI interviewer
                    </>
                  ) : (
                    <>Setting up your AI interviewer…</>
                  )}
                </p>
              </div>
            </div>

            <div className={styles.lobbyGrid}>
              <div className={styles.previewCard}>
                <div className={styles.previewFrame}>
                  {streamReady && camOn ? (
                    <>
                      <video
                        ref={bindLobbyVideo}
                        className={styles.previewVideo}
                        autoPlay
                        muted
                        playsInline
                      />
                      {!skipCamera && (
                        <div
                          className={`${styles.framingOverlay} ${
                            faceFraming.tone === 'green'
                              ? styles.framingGreen
                              : faceFraming.tone === 'red'
                                ? styles.framingRed
                                : styles.framingAmber
                          }`}
                          aria-hidden="true"
                        >
                          <svg
                            className={styles.framingSvg}
                            viewBox="0 0 320 200"
                            preserveAspectRatio="xMidYMid slice"
                          >
                            <defs>
                              <mask id="lobby-face-cutout">
                                <rect x="0" y="0" width="320" height="200" fill="white" />
                                <ellipse cx="160" cy="88" rx="48" ry="62" fill="black" />
                              </mask>
                            </defs>
                            <rect
                              x="0"
                              y="0"
                              width="320"
                              height="200"
                              className={styles.framingScrim}
                              mask="url(#lobby-face-cutout)"
                            />
                            <ellipse
                              cx="160"
                              cy="88"
                              rx="48"
                              ry="62"
                              className={styles.framingHeadOutline}
                            />
                            <path
                              d="M 88 198 C 94 166, 122 154, 160 154 C 198 154, 226 166, 232 198"
                              className={styles.framingShouldersOutline}
                            />
                          </svg>
                          <div className={styles.framingPill} role="status" aria-live="polite">
                            <span className={styles.framingPillDot} />
                            <span>{faceFraming.title}</span>
                          </div>
                        </div>
                      )}
                    </>
                  ) : (
                    <div className={styles.previewEmpty}>
                      <div className={styles.emptyOrb}>You</div>
                      <p>Turn on your camera to see how you&apos;ll appear</p>
                    </div>
                  )}
                  <div className={styles.previewOverlay}>
                    <span className={styles.youChip}>{name === 'there' ? 'You' : name}</span>
                    {streamReady && <span className={styles.liveBadge}>Camera live</span>}
                  </div>
                </div>

                <div className={styles.deviceStrip}>
                  <span className={streamReady && camOn ? styles.ok : styles.off}>
                    Camera
                  </span>
                  <span className={streamReady && micOn ? styles.ok : styles.off}>Mic</span>
                  <span className={speechSupported || moonshineSttLoading ? styles.ok : styles.warn}>
                    {speechSupported || moonshineSttLoading ? 'Voice answers' : 'Typed answers'}
                  </span>
                  <span className={ttsSupported ? styles.ok : styles.warn}>Interviewer&apos;s voice</span>
                  {roomNoiseNotice ? <span className={styles.ok}>{roomNoiseNotice}</span> : null}
                </div>

                <div className={styles.lobbyActions}>
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    onClick={() => void enableDevices()}
                    disabled={mediaBusy}
                  >
                    {mediaBusy ? 'Connecting…' : streamReady ? 'Recheck devices' : 'Allow camera & mic'}
                  </button>
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    onClick={() => {
                      setSkipCamera((prev) => !prev)
                      setDeviceError('')
                    }}
                  >
                    {skipCamera ? 'Use camera check' : 'Continue without camera'}
                  </button>
                </div>
                <p className={styles.joinHint}>
                  {skipCamera
                    ? 'Without the camera check, your interview may be flagged for the recruiter to review.'
                    : 'Your camera stays on for the whole interview.'}
                </p>
                <p className={styles.joinHint}>
                  Tip: headphones work best — your interviewer&apos;s voice then can&apos;t be picked up as part of your
                  answer.
                </p>
                {lobbyNotice && !deviceError && (
                  <p className={styles.joinHint} role="status">
                    {lobbyNotice}
                  </p>
                )}
                {deviceError && (
                  <p className={styles.deviceError} role="alert">
                    {deviceError}
                    {startRetryable && !retakePaymentRequired && !starting && canStart ? (
                      <>
                        {' '}
                        <button
                          type="button"
                          className={styles.textBtn}
                          onClick={() => {
                            setStartRetryable(false)
                            void joinInterviewRoom()
                          }}
                        >
                          Retry
                        </button>
                      </>
                    ) : null}
                    {retakePaymentRequired ? (
                      <>
                        {' '}
                        <Link to="/pricing/retake">See retake options</Link>
                      </>
                    ) : null}
                    {readinessBlocked ? (
                      <>
                        {' '}
                        <Link to={readinessRedirect}>
                          {readinessHasResume
                            ? 'Complete onboarding profile'
                            : 'Upload resume & complete onboarding'}
                        </Link>
                      </>
                    ) : null}
                  </p>
                )}
                {!syncingReadinessProfile &&
                  !interviewReadiness.ready &&
                  !retakePaymentRequired &&
                  !deviceError && (
                    <div
                      role="alert"
                      className="ds-alert ds-alert--warning"
                      data-testid="interview-readiness-gate"
                    >
                      <span>{interviewReadiness.message}</span>{' '}
                      <Link to={interviewReadiness.redirectTo}>
                        {interviewReadiness.reason === 'incomplete_onboarding'
                          ? 'Complete onboarding profile'
                          : 'Upload resume & complete onboarding'}
                      </Link>
                    </div>
                  )}
                {!skipCamera && (
                  <div
                    className={`${styles.faceBadge} ${faceStatus.severity === 'ok'
                      ? styles.faceOk
                      : faceStatus.severity === 'warn'
                        ? styles.faceWarn
                        : styles.faceBlock
                      }`}
                    role="status"
                  >
                    <span className={styles.faceDot} aria-hidden="true" />
                    {faceStatus.label}
                  </div>
                )}
              </div>

              <div className={styles.lobbySide}>
                {targetJobRaw && (
                  <div className={styles.jobCard}>
                    <div className={styles.autoConfigBanner}>
                      <div className={styles.autoConfigLeft}>
                        <span className={styles.autoConfigIcon}>
                          <HrIcon name="target" size={20} />
                        </span>
                        <div className={styles.autoConfigCopy}>
                          <span className={styles.autoConfigEyebrow}>Interview for this job</span>
                          <strong className={styles.autoConfigTitle}>{targetJobRaw.title}</strong>
                          <p className={styles.autoConfigMeta}>
                            {targetJobRaw.company}
                            {targetJobRaw.role ? ` · ${targetJobRaw.role}` : ''}
                          </p>
                          {waitingRoomJobExperience(targetJobRaw.level, profile?.totalExperience) ? (
                            <span className="ds-pill ds-pill--neutral" data-testid="job-experience">
                              {waitingRoomJobExperience(targetJobRaw.level, profile?.totalExperience)}
                            </span>
                          ) : null}
                          <p className={styles.autoConfigBlurb}>
                            About{' '}
                            {interviewDurationMinutes(
                              targetJobRaw,
                              null,
                              Boolean(readStoredInterviewInvite()?.token),
                            )}{' '}
                            minutes · tailored questions from this role and your profile
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        className={styles.jobDetailsToggle}
                        aria-expanded={jobDetailsOpen}
                        aria-controls="interview-job-details"
                        onClick={() => setJobDetailsOpen((open) => !open)}
                      >
                        {jobDetailsOpen ? 'Hide job details' : 'View job details'}
                      </button>
                    </div>
                    {jobDetailsOpen ? (
                      <div id="interview-job-details" className={styles.jobDetailsPanel}>
                        <dl className={styles.jobDetailsStats}>
                          {targetJobRaw.atsScore != null ? (
                            <div>
                              <dt>ATS fit</dt>
                              <dd>{Math.round(targetJobRaw.atsScore)}%</dd>
                            </div>
                          ) : null}
                          {targetJobRaw.jdMatchScore != null ? (
                            <div>
                              <dt>JD match</dt>
                              <dd>{Math.round(targetJobRaw.jdMatchScore)}%</dd>
                            </div>
                          ) : null}
                        </dl>
                        {targetJobRaw.primarySkills && targetJobRaw.primarySkills.length > 0 ? (
                          <div className={styles.jobSkills}>
                            <p className={styles.jobSkillsLabel}>Skills we may ask about</p>
                            <ul>
                              {targetJobRaw.primarySkills.map((skill) => (
                                <li key={skill}>{skill}</li>
                              ))}
                            </ul>
                          </div>
                        ) : null}
                        {targetJobRaw.jd?.trim() ? (
                          <div className={styles.jobDescription}>
                            <p className={styles.jobSkillsLabel}>Job description</p>
                            <div
                              className={styles.jobDescriptionBody}
                              tabIndex={0}
                              role="region"
                              aria-label="Job description"
                            >
                              {targetJobRaw.jd.trim()}
                            </div>
                          </div>
                        ) : (
                          <p className={styles.jobDescriptionEmpty}>
                            Full description wasn&apos;t saved with this application. Questions still follow the role
                            and company you applied for.
                          </p>
                        )}
                      </div>
                    ) : null}
                  </div>
                )}

                <div className={styles.tips}>
                  <h2>Before you join</h2>
                  <ul>
                    {LOBBY_TIPS.map((tip) => (
                      <li key={tip}>{tip}</li>
                    ))}
                  </ul>
                </div>

                <div className={styles.checkList}>
                  <label className={styles.checkItem}>
                    <input
                      type="checkbox"
                      checked={checklist[0]}
                      onChange={(e) => setChecklist([e.target.checked])}
                    />
                    <span>I&apos;m alone in a quiet place and I&apos;ll stay in fullscreen until I finish.</span>
                  </label>
                </div>

                <motion.button
                  type="button"
                  className={styles.joinBtn}
                  onClick={() => void joinInterviewRoom()}
                  disabled={!canStart}
                  aria-busy={starting}
                >
                  {lobbyEnterButtonLabel({ starting })}
                </motion.button>
                {startingSlow && (
                  <p className={styles.joinHint} role="status" aria-live="polite">
                    {joinHintMessage(joinPhase)}
                  </p>
                )}
                {savedReport && !starting && (
                  <button
                    type="button"
                    id="view-saved-report-btn"
                    className={styles.savedReportBtn}
                    onClick={() => navigate('/dashboard/report')}
                  >
                    <HrIcon name="chart" size={18} /> View your last report
                  </button>
                )}
                {!canStart && !starting && (
                  <p className={styles.joinHint}>
                    {retakePaymentRequired
                      ? 'Choose a retake above to take another interview.'
                      : scheduledInviteAccess?.status === 'too_early'
                        ? `Your interview is booked for ${slotStoredInvite?.scheduledStart
                          ? new Date(slotStoredInvite.scheduledStart).toLocaleString(undefined, {
                            weekday: 'short',
                            day: 'numeric',
                            month: 'short',
                            hour: 'numeric',
                            minute: '2-digit',
                          })
                          : 'your scheduled time'
                        }. It opens in ${formatSlotCountdown(slotMsLeft ?? 0)}.`
                        : scheduledInviteAccess?.status === 'expired'
                          ? 'Your interview window has ended. Ask your recruiter for a new invite link.'
                          : faceBlocks
                            ? faceStatus.issue === 'multi_person'
                              ? 'Only you should be on camera.'
                              : faceStatus.issue === 'looking_away'
                                ? 'Face the camera to join.'
                                : 'Sit in front of the camera so we can see your face.'
                            : !streamReady
                              ? 'Allow your camera and microphone to join.'
                              : !skipCamera && (faceStatus.faceCount !== 1 || !framingStable)
                                ? faceFraming.hint
                                : 'Tick the box above to join.'}
                  </p>
                )}
              </div>
            </div>
          </motion.section>
        )}

        {stage === 'interview' && question && (
          <motion.section
            key="call"
            className={styles.call}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
          >
            {/* Another person on camera: a debounced, polite notice instead of the per-frame "multiple people" banner. */}
            <MultiPersonNotice
              active={multiPersonActive && !interviewBanned}
              className={`${styles.proctorBanner} ${styles.proctorWarn}`}
            />
            {(faceBlocks || (faceWarnOnly && faceStatus.issue !== 'multi_person') || interviewBanned) && (
              <div
                className={`${styles.proctorBanner} ${faceStatus.severity === 'ban' ||
                  faceStatus.issue === 'multi_person' ||
                  interviewBanned
                  ? styles.proctorBan
                  : faceStatus.severity === 'block'
                    ? styles.proctorBlock
                    : styles.proctorWarn
                  }`}
                role="alert"
              >
                <strong>
                  {interviewBanned
                    ? 'Interview banned'
                    : faceStatus.issue === 'multi_person'
                      ? 'Multiple people detected'
                      : faceStatus.issue === 'looking_away'
                        ? 'Look at the camera'
                        : faceStatus.issue === 'too_far'
                          ? 'Move closer'
                          : faceStatus.issue === 'no_face'
                            ? 'Face not detected'
                            : 'Camera check'}
                </strong>
                <span>{interviewBanned ? banMessage : faceStatus.label}</span>
              </div>
            )}

            <div className={styles.callStage}>
              {(webSpeechFallback || sttStatus === 'error') && (
                <div className={styles.moonshineSttPill} aria-live="polite">
                  {webSpeechFallback && webSpeechSupported
                    ? 'Using browser speech for captions.'
                    : 'Voice model unavailable — using browser speech.'}
                </div>
              )}

              {/* Main: your webcam (recorded live) */}
              <div className={`${styles.mainTile} ${styles.youMain}`}>
                {streamReady && camOn ? (
                  <video
                    ref={bindRoomVideo}
                    className={styles.youVideo}
                    autoPlay
                    muted
                    playsInline
                  />
                ) : (
                  <div className={styles.youFallback}>
                    <span>{name.slice(0, 1).toUpperCase()}</span>
                    <p>Camera off — turn it on to continue</p>
                  </div>
                )}

                {/* No question number / topic on screen: the interview reads as a conversation, not a numbered test. */}

                <div className={styles.ccBox}>
                  <p>{question.text}</p>
                  {(noAnswerNotice || skipCountdown !== null) ? (
                    <p className={styles.noAnswerNotice} role="status" aria-live="polite">
                      {skipCountdown !== null
                        ? `I haven’t heard an answer yet — moving to the next question in ${skipCountdown} s. Start speaking to answer.`
                        : noAnswerNotice}
                    </p>
                  ) : !closingTurn &&
                    !advancing &&
                    !aiSpeaking &&
                    sttPhase === 'idle' &&
                    !endingCountdown &&
                    draft.trim() &&
                    countWords(draft) < MIN_ANSWER_WORDS ? (
                    <p className={styles.noAnswerNotice} role="status">
                      Keep speaking to add a few more details, or click Submit answer now when finished.
                    </p>
                  ) : null}
                </div>

                <div className={styles.youLabel}>
                  <span>You · live</span>
                  {sttPhase === 'capturing' && <em className={styles.sttRecEm}>Recording</em>}
                  {sttPhase === 'transcribing' && <em>Transcribing</em>}
                  {listening && sttPhase === 'idle' && draft.trim() && <em>On mic</em>}
                  {isRecording && <em className={styles.recEm}>REC</em>}
                </div>
              </div>

              {/* Ava: the interviewer's call tile (face follows her voice and the turn state) */}
              <InterviewerAvatar
                className={styles.pip}
                state={avatarStateFromRoom({
                  stage,
                  aiSpeaking,
                  listening,
                  sttPhase,
                  advancing,
                  endingCountdown,
                  interviewBanned,
                  micOn,
                })}
                candidateActivity={draft.length}
              />
            </div>

            <footer className={styles.dock}>
              {!closingTurn && (showTypeFallback || !speechSupported) && (
                <textarea
                  className={styles.typeFallback}
                  value={draft}
                  rows={3}
                  placeholder="Type your answer…"
                  onChange={(e) => {
                    const value = e.target.value
                    setDraft(value)
                    draftRef.current = value
                    // Typing is activity (no "haven't heard you" warning), and spoken words are added after the typed
                    // text instead of replacing it.
                    typedDraftRef.current = value.trim().length > 0
                    lastActivityAtRef.current = Date.now()
                    transcriptCommittedRef.current = value
                    tickKickRef.current()
                  }}
                />
              )}
              {speechSupported && !closingTurn && (
                <button
                  type="button"
                  className={styles.textBtn}
                  onClick={() => setShowTypeFallback((v) => !v)}
                >
                  {showTypeFallback ? 'Hide keyboard' : 'Use keyboard'}
                </button>
              )}
              <div className={styles.dockCluster}>
                <button
                  type="button"
                  className={`${styles.roundBtn} ${!micOn ? styles.roundOff : ''}`}
                  onClick={toggleMic}
                  aria-label={micOn ? 'Mute' : 'Unmute'}
                >
                  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    {micOn ? (
                      <>
                        <rect x="9" y="3" width="6" height="11" rx="3" stroke="currentColor" strokeWidth="1.8" />
                        <path d="M6 11a6 6 0 0 0 12 0M12 17v3" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                      </>
                    ) : (
                      <>
                        <path d="M4 4l16 16" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                        <path d="M9 9V8a3 3 0 0 1 5.2-2" stroke="currentColor" strokeWidth="1.8" />
                        <path d="M15 11v1a3 3 0 0 1-5.2 2M6 11a6 6 0 0 0 8 5.3M12 17v3" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                      </>
                    )}
                  </svg>
                  <span>{micOn ? 'Mute' : 'Unmute'}</span>
                </button>
                <button
                  type="button"
                  className={`${styles.roundBtn} ${!camOn ? styles.roundOff : ''}`}
                  onClick={toggleCamera}
                  disabled={!streamReady}
                  aria-label={camOn ? 'Stop camera' : 'Start camera'}
                >
                  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <rect x="3" y="7" width="12" height="10" rx="2" stroke="currentColor" strokeWidth="1.8" />
                    <path d="M15 10l5-2.5v9L15 14v-4z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
                  </svg>
                  <span>{camOn ? 'Camera' : 'Cam off'}</span>
                </button>
                {speechSupported && (
                  <button
                    type="button"
                    className={`${styles.roundBtn} ${listening ? styles.roundLive : ''}`}
                    onClick={() => (listening ? stopListening() : startListening())}
                    disabled={!micOn}
                  >
                    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                      <circle cx="12" cy="12" r="7" stroke="currentColor" strokeWidth="1.8" />
                      <circle cx="12" cy="12" r="3" fill="currentColor" />
                    </svg>
                    <span>{listening ? 'Listening' : 'Listen'}</span>
                  </button>
                )}
              </div>

              <div className={styles.callStatus} aria-live="polite" data-testid="call-status">
                <MicLevelMeter
                  stream={streamReady ? streamRef.current : null}
                  active={listening && micOn && !aiSpeaking && !closingTurn && !advancing}
                />
                {callStatus}
              </div>

              {saveFailedNotice ? (
                <p className="ds-alert ds-alert--warning" role="alert" data-testid="save-failed">
                  {saveFailedNotice}{' '}
                  <button
                    type="button"
                    className={styles.textBtn}
                    onClick={() => {
                      saveFailCountRef.current = 0
                      resubmitNotBeforeRef.current = 0
                      submitAnswerRef.current(lastAdvanceReasonRef.current)
                    }}
                    disabled={advancing}
                  >
                    Retry
                  </button>
                </p>
              ) : null}

              <motion.button
                type="button"
                className={styles.nextBtnSecondary}
                onClick={() => submitAnswer('submit')}
                disabled={!canSubmit}
              >
                {faceBlocks ? 'Fix face check' : 'Submit answer now'}
              </motion.button>

              {closingTurn ? null : (
                <button
                  type="button"
                  className={styles.textBtn}
                  onClick={skipQuestion}
                  disabled={advancing || interviewBanned}
                  data-testid="skip-question"
                >
                  Skip question
                </button>
              )}

              {leaveConfirm ? (
                <span className={styles.leaveConfirm} role="group" aria-label="Leave the interview?">
                  <span>Leave now? Your answers so far will be scored.</span>
                  <button type="button" className={styles.endBtn} onClick={() => void endInterviewEarly()}>
                    Leave now
                  </button>
                  <button type="button" className={styles.textBtn} onClick={() => setLeaveConfirm(false)}>
                    Keep going
                  </button>
                </span>
              ) : (
                <button type="button" className={styles.endBtn} onClick={() => setLeaveConfirm(true)}>
                  Leave
                </button>
              )}
            </footer>
          </motion.section>
        )}

        {stage === 'analyzing' && (
          <motion.section
            key="analyzing"
            className={styles.lobby}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            role="status"
            aria-live="polite"
            style={{ textAlign: 'center', padding: '48px 20px' }}
          >
            <p className={styles.eyebrow}>Wrapping up</p>
            <h2>Saving your responses and preparing your report…</h2>
          </motion.section>
        )}

        {stage === 'results' && result && (
          <motion.section
            key="results"
            className={styles.results}
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, ease: easeOut }}
          >
            {/* 360° AI Persona & Career Intelligence Dashboard */}
            <CareerIntelligenceDashboard
              result={result}
              candidateName={candidateDisplayName}
              candidateRole={role}
              candidateExperience={level}
              skills={profileSkills.length > 0 ? profileSkills : ['React', 'TypeScript', 'Node.js', 'PostgreSQL', 'Docker', 'AWS', 'REST APIs', 'System Design']}
              interviewSessionId={
                result.sessionId ||
                sessionIdRef.current ||
                (typeof sessionStorage !== 'undefined'
                  ? sessionStorage.getItem('hireright.lastInterviewSessionId')
                  : null)
              }
              localPreviewUrl={recordingUrl}
              onRetake={retake}
              onContinue={() => goToCandidateDashboardAfterInterview(navigate)}
            />


          </motion.section>
        )}
      </AnimatePresence>
    </main>
  )
}
