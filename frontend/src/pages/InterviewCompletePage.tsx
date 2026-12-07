import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import { BrandLogo } from '../components/BrandLogo'
import { CelebrationMark } from '../components/InterviewCompletionPanel'
import {
  goToCandidateDashboardAfterInterview,
  markCandidateOnboardingCompleteAfterInterview,
} from '../lib/completeOnboardingAfterInterview'
import {
  getInterviewFinishJob,
  retryInterviewFinishJob,
  subscribeInterviewFinishJob,
  type InterviewFinishStatus,
} from '../lib/interviewFinishJob'
import { formatPhoneForDisplay } from '../lib/phone'
import { getInterviewResult, getProfile, getUser } from '../lib/store'
import { interviewCompleteHeadline, interviewEndedEarly, interviewEndedEarlyReason } from '../lib/interviewCompleteCopy'
import styles from './InterviewCompletePage.module.css'

function formatDate(value: string | undefined): string {
  const d = value ? new Date(value) : new Date()
  const safe = Number.isNaN(d.getTime()) ? new Date() : d
  return safe.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
}

type Tone = 'success' | 'warning' | 'neutral'

/** Candidate score bands (same thresholds and labels as the career report). Low bands stay neutral, never red. */
function scoreBand(score: number): { label: string; tone: Tone; note: string } {
  if (score >= 75) return { label: 'Strong', tone: 'success', note: 'Excellent work — clear, confident answers.' }
  if (score >= 50) return { label: 'Moderate', tone: 'warning', note: 'A solid result, with clear room to grow.' }
  if (score >= 25) {
    return { label: 'Developing', tone: 'neutral', note: 'A good start — your report shows exactly what to work on.' }
  }
  return { label: 'Needs work', tone: 'neutral', note: 'Every interview is practice — your report maps out the next steps.' }
}

const RING_RADIUS = 52
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS

/** The overall score as a ring; an animated arc while scoring. */
function ScoreRing({ score, tone, scoring }: { score: number | null; tone: Tone; scoring: boolean }) {
  const fraction = score != null ? Math.max(0, Math.min(100, score)) / 100 : 0
  return (
    <div className={styles.ring} data-tone={tone} data-scoring={scoring || undefined}>
      <svg viewBox="0 0 120 120" aria-hidden="true">
        <circle className={styles.ringTrack} cx="60" cy="60" r={RING_RADIUS} />
        <circle
          className={styles.ringValue}
          cx="60"
          cy="60"
          r={RING_RADIUS}
          strokeDasharray={RING_CIRCUMFERENCE}
          strokeDashoffset={scoring ? RING_CIRCUMFERENCE * 0.72 : RING_CIRCUMFERENCE * (1 - fraction)}
        />
      </svg>
      <div className={styles.ringCenter}>
        <span className={styles.ringScore}>{score != null && !scoring ? score : '—'}</span>
        <span className={styles.ringMax}>out of 100</span>
      </div>
    </div>
  )
}

function Icon({ path }: { path: ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {path}
    </svg>
  )
}

/** Shown right after an AI interview ends: a personal congratulations, the score, what happens next, and next actions. */
export function InterviewCompletePage() {
  const navigate = useNavigate()
  const user = getUser()
  const profile = getProfile()
  // Scoring keeps running in the background after the interview room closes; this page opens straight away and
  // fills in the score when that job finishes.
  const job = useMemo(() => getInterviewFinishJob(), [])
  const [jobStatus, setJobStatus] = useState<InterviewFinishStatus | null>(() => job?.status ?? null)
  const [jobError, setJobError] = useState(() => job?.error ?? '')
  const scoring = jobStatus === 'pending'
  const scoringFailed = jobStatus === 'failed'
  // While a job is in flight, whatever is stored belongs to an earlier interview — never show it.
  const result = useMemo(() => (scoring || scoringFailed ? null : getInterviewResult()), [scoring, scoringFailed])
  const [opening, setOpening] = useState<'' | 'dashboard' | 'report'>('')
  // Filled after mount so screen readers announce the confirmation from the live region.
  const [announced, setAnnounced] = useState(false)

  // Finishing the interview is the last onboarding step. Make sure it is recorded before leaving this page,
  // otherwise a refreshed page (or a failed save) bounces the candidate back to the profile wizard.
  async function leaveTo(target: 'dashboard' | 'report') {
    if (opening) return
    setOpening(target)
    try {
      await markCandidateOnboardingCompleteAfterInterview()
    } catch {
      // the local profile is still marked complete
    }
    if (target === 'report') {
      sessionStorage.removeItem('hireright.returnToWizard')
      sessionStorage.removeItem('hireright.wizardStep')
      navigate('/dashboard/report', { replace: true })
      return
    }
    goToCandidateDashboardAfterInterview(navigate)
  }

  useEffect(() => {
    document.title = 'Interview complete — HireRighttt'
  }, [])

  useEffect(() => {
    if (!job) return
    setJobStatus(job.status)
    setJobError(job.error)
    return subscribeInterviewFinishJob((next) => {
      if (next !== job) return
      setJobStatus(next.status)
      setJobError(next.error)
    })
  }, [job])

  useEffect(() => {
    const id = window.setTimeout(() => setAnnounced(true), 120)
    return () => window.clearTimeout(id)
  }, [])

  if (!result && !scoring && !scoringFailed) return <Navigate to="/dashboard" replace />

  const fullName =
    (profile as { fullName?: string; name?: string } | null)?.fullName ||
    user?.name ||
    'Candidate'
  const location = (profile as { location?: string } | null)?.location || ''
  const first = fullName === 'Candidate' ? '' : fullName.trim().split(/\s+/)[0] || ''
  const completedOn = formatDate(result?.date || job?.meta.startedAt)
  const interviewRole = result?.role || job?.meta.role || ''
  const interviewLevel = result?.level || job?.meta.level || ''

  const provisional = Boolean(result?.scoring && !result.scoring.reliable)
  const score = result && Number.isFinite(result.overall) ? Math.round(result.overall) : null
  const band = score != null ? scoreBand(score) : null
  const endedEarly = interviewEndedEarly(result)
  const headline = interviewCompleteHeadline({ first, score, endedEarly })
  const reportReady = !scoring && !scoringFailed && score != null

  const interviewDetails: { label: string; value: string }[] = [
    { label: 'Role', value: interviewRole || '—' },
    { label: 'Experience level', value: interviewLevel || '—' },
    { label: 'Completed on', value: completedOn },
  ]
  const candidateDetails: { label: string; value: string }[] = [
    { label: 'Name', value: fullName },
    { label: 'Email', value: user?.email || '—' },
    { label: 'Phone', value: formatPhoneForDisplay(user?.phone || '') || '—' },
    ...(location ? [{ label: 'Location', value: location }] : []),
  ]

  const nextSteps: { title: string; body: string; done?: boolean; icon: ReactNode }[] = [
    {
      title: 'Interview submitted',
      body: `Your answers were saved securely on ${completedOn}.`,
      done: true,
      icon: <path d="M5 12.5l4.5 4.5L19 7.5" />,
    },
    {
      title: scoring || scoringFailed ? 'Your career report is on its way' : 'Your career report is ready',
      body: 'Your score for each skill, your strengths, and what to work on next.',
      icon: (
        <>
          <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
        </>
      ),
    },
    {
      title: 'Explore matched jobs',
      body: 'Your dashboard shows roles that fit this interview and your profile.',
      icon: (
        <>
          <rect x="3" y="7" width="18" height="13" rx="2" />
          <path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
        </>
      ),
    },
  ]

  return (
    <div className={styles.page}>
      <header className={styles.top}>
        <BrandLogo to="/" size="md" />
      </header>

      <main className={styles.main}>
        <div className={styles.shell}>
          {/* ── Hero ── */}
          <section className={styles.hero} aria-labelledby="complete-title">
            {headline.celebrate ? <CelebrationMark burst /> : null}
            <p className={styles.status} aria-hidden="true">
              <Icon
                path={
                  <>
                    <rect x="5" y="10.5" width="14" height="9.5" rx="2" />
                    <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />
                  </>
                }
              />
              <span>Interview submitted and saved securely</span>
            </p>
            <h1 id="complete-title" className={styles.title}>
              {headline.title}
            </h1>
            <p className="ds-sr-only" role="status" aria-live="polite">
              {announced ? 'Interview submitted and saved securely.' : ''}
            </p>
            <p className={styles.lede}>
              Thank you for your time
              {first && !headline.title.includes(first) ? `, ${first}` : ''}.{' '}
              {scoring || scoringFailed
                ? 'We are scoring your answers now — it only takes a moment.'
                : 'Here is how it went, and what comes next.'}
            </p>
            {endedEarly ? (
              <p className={styles.notice} role="status" data-testid="ended-early-reason">
                {interviewEndedEarlyReason(result)}
              </p>
            ) : null}
          </section>

          {/* ── Result: score + details ── */}
          <section className={styles.result} aria-labelledby="summary-title">
            <h2 id="summary-title" className="ds-sr-only">
              Interview summary
            </h2>
            <div className={styles.scorePanel} aria-live="polite" aria-busy={scoring || undefined}>
              <span className={styles.panelLabel}>{provisional ? 'Provisional score' : 'Overall score'}</span>
              <ScoreRing score={score} tone={band?.tone ?? 'neutral'} scoring={scoring} />
              {scoring ? (
                <span className="ds-pill ds-pill--neutral">
                  <span className="ds-spinner" aria-hidden="true" />
                  Scoring your answers…
                </span>
              ) : (
                <span className={`ds-pill ds-pill--dot ds-pill--${band ? band.tone : 'neutral'}`}>
                  {band ? band.label : 'Not scored'}
                </span>
              )}
              {band && !scoring ? <p className={styles.scoreNote}>{band.note}</p> : null}
            </div>

            <div className={styles.detailsPanel}>
              <div className={styles.detailGroup}>
                <h3 className={styles.groupTitle}>Interview</h3>
                <dl className={styles.details}>
                  {interviewDetails.map((row) => (
                    <div key={row.label} className={styles.row}>
                      <dt>{row.label}</dt>
                      <dd>{row.value}</dd>
                    </div>
                  ))}
                </dl>
              </div>
              <div className={styles.detailGroup}>
                <h3 className={styles.groupTitle}>You</h3>
                <dl className={styles.details}>
                  {candidateDetails.map((row) => (
                    <div key={row.label} className={styles.row}>
                      <dt>{row.label}</dt>
                      <dd>{row.value}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            </div>
          </section>

          {scoringFailed ? (
            <div className={styles.notice} role="alert">
              <p className={styles.noticeText}>
                Your answers are saved, but we could not finish scoring them{jobError ? ` (${jobError})` : ''}.
              </p>
              <button type="button" className={styles.noticeAction} onClick={() => retryInterviewFinishJob()}>
                Try again
              </button>
            </div>
          ) : null}

          {provisional ? (
            <p className={styles.notice} role="status">
              {result?.scoring?.notice ||
                'The AI evaluator was unavailable, so this score is provisional and will be reviewed.'}
            </p>
          ) : null}

          {/* ── What happens next ── */}
          <section className={styles.next} aria-labelledby="next-title">
            <h2 id="next-title" className={styles.sectionTitle}>
              What happens next
            </h2>
            <ol className={styles.steps}>
              {nextSteps.map((step, i) => (
                <li key={step.title} className={step.done ? `${styles.step} ${styles.stepDone}` : styles.step}>
                  <span className={styles.stepIcon} aria-hidden="true">
                    <Icon path={step.icon} />
                  </span>
                  <span className={styles.stepNumber} aria-hidden="true">
                    {step.done ? 'Done' : `Step ${i + 1}`}
                  </span>
                  <h3 className={styles.stepTitle}>
                    {step.title}
                    {step.done ? <span className="ds-sr-only"> (done)</span> : null}
                  </h3>
                  <p className={styles.stepText}>{step.body}</p>
                </li>
              ))}
            </ol>
          </section>

          {/* ── Actions ── */}
          <div className={styles.actions}>
            <div className={styles.buttons}>
              <button
                type="button"
                className={styles.cta}
                onClick={() => void leaveTo('dashboard')}
                disabled={Boolean(opening)}
                aria-busy={opening === 'dashboard' || undefined}
              >
                {opening === 'dashboard' ? (
                  <>
                    <span className="ds-spinner" aria-hidden="true" />
                    Opening your dashboard…
                  </>
                ) : (
                  <>
                    View dashboard
                    <Icon path={<path d="M5 12h14M13 6l6 6-6 6" />} />
                  </>
                )}
              </button>
              {reportReady ? (
                <button
                  type="button"
                  className={styles.secondary}
                  onClick={() => void leaveTo('report')}
                  disabled={Boolean(opening)}
                  aria-busy={opening === 'report' || undefined}
                >
                  {opening === 'report' ? 'Opening your report…' : 'Open your career report'}
                </button>
              ) : null}
            </div>
            <p className={styles.dispute}>
              Think this score is wrong? <Link to="/contact">Tell us</Link> and we will review it.
            </p>
          </div>
        </div>
      </main>
    </div>
  )
}
