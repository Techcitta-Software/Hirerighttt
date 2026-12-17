import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { HrIcon } from '../components/HrIcon'
import { ensureApiSession } from '../lib/apiSession'
import { clearInviteInterviewContext, clearStoredInterviewInvite } from '../lib/interviewInviteGate'
import {
  fetchRetakeStatus,
  payForRetake,
  resumePendingRetakeVerification,
  retakeActionFor,
  type RetakeStatus,
} from '../lib/retakePayment'
import { accountDisplayName, getUser } from '../lib/store'
import { clearTargetJob } from '../lib/targetJob'
import styles from './InterviewRetakePricingPage.module.css'

const DEFAULT_RETAKE_PRICE_INR = 89

export function InterviewRetakePricingPage() {
  const navigate = useNavigate()
  const [status, setStatus] = useState<RetakeStatus | null>(null)
  const [statusLoading, setStatusLoading] = useState(true)
  const [statusError, setStatusError] = useState('')
  const [paying, setPaying] = useState(false)
  const [error, setError] = useState('')

  const loadStatus = useCallback(async (isCancelled?: () => boolean) => {
    setStatusLoading(true)
    setStatusError('')
    try {
      await ensureApiSession()
      // A payment that succeeded last time but was never confirmed (page closed): confirm it before showing status.
      await resumePendingRetakeVerification()
      const next = await fetchRetakeStatus()
      if (!isCancelled?.()) setStatus(next)
    } catch (err) {
      if (!isCancelled?.()) {
        setStatus(null)
        setStatusError(
          err instanceof Error && err.message
            ? err.message
            : 'Could not check your retake status. Please try again.',
        )
      }
    } finally {
      if (!isCancelled?.()) setStatusLoading(false)
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    void loadStatus(() => cancelled)
    return () => {
      cancelled = true
    }
  }, [loadStatus])

  const price = status?.priceInr ?? DEFAULT_RETAKE_PRICE_INR
  const action = retakeActionFor(status)

  function startRetakeInterview() {
    clearStoredInterviewInvite()
    clearInviteInterviewContext()
    clearTargetJob()
    sessionStorage.setItem('hireright.retakeAcknowledged', String(Date.now()))
    navigate('/interview')
  }

  async function handlePrimary() {
    if (paying || statusLoading) return
    setError('')
    if (action === 'start-free' || action === 'start-credit') {
      startRetakeInterview()
      return
    }
    if (action !== 'pay') return
    setPaying(true)
    try {
      const user = getUser()
      const next = await payForRetake({ name: accountDisplayName(user), email: user?.email, contact: user?.phone })
      setStatus(next)
      startRetakeInterview()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The payment did not go through. Try again.')
    } finally {
      setPaying(false)
    }
  }

  const buttonLabel = statusLoading
    ? 'Checking your interviews…'
    : paying
      ? 'Opening secure payment…'
      : action === 'start-free'
        ? 'Start your interview'
        : action === 'start-credit'
          ? 'Start your retake (already paid)'
          : action === 'pay'
            ? `Pay ₹${price} and start retake`
            : 'Retakes unavailable'

  return (
    <div className={styles.page}>
      <div className={styles.shell}>
        <Link to="/dashboard" className={styles.backLink}>
          <HrIcon name="arrow-right" size={16} className={styles.backIcon} />
          Back to dashboard
        </Link>

        <header className={styles.header}>
          <h1>Improve your score with a fresh AI session</h1>
          <p className={styles.subtitle}>
            Your first HireRighttt interview is included. Each additional full retake refreshes your report and
            match ranking. Interviews for an employer&apos;s job are always free.
          </p>
        </header>

        <article className={styles.offerCard}>
          <div className={styles.offerTop}>
            <div>
              <h2>Full interview retake</h2>
              <p>New scored session · updated employer report · same role track</p>
            </div>
            {/* The price must agree with the button below: a free or already-paid retake never shows "₹89 one-time". */}
            <div className={styles.priceBlock}>
              {action === 'start-free' && !statusError ? (
                <>
                  <span className={styles.amount}>Free</span>
                  <span className={styles.per}>this time</span>
                </>
              ) : (
                <>
                  <span className={styles.currency}>₹</span>
                  <span className={styles.amount}>{price}</span>
                  <span className={styles.per}>{action === 'start-credit' ? 'already paid' : 'one-time'}</span>
                </>
              )}
            </div>
          </div>

          <ul className={styles.featureList}>
            <li>
              <HrIcon name="check" size={16} />
              Re-run the full AI interview with updated answers
            </li>
            <li>
              <HrIcon name="check" size={16} />
              Replace your score on applications you send next
            </li>
            <li>
              <HrIcon name="check" size={16} />
              Download a refreshed PDF scorecard
            </li>
          </ul>

          {statusError ? (
            <p className="ds-alert ds-alert--error" role="alert">
              {statusError}
            </p>
          ) : error ? (
            <p className="ds-alert ds-alert--error" role="alert">
              {error}
            </p>
          ) : null}

          {statusError && !statusLoading ? (
            <button
              type="button"
              className={styles.payBtn}
              onClick={() => void loadStatus()}
            >
              Retry
            </button>
          ) : (
            <button
              type="button"
              className={styles.payBtn}
              onClick={() => void handlePrimary()}
              disabled={statusLoading || paying || action === 'unavailable'}
              aria-busy={statusLoading || paying || undefined}
            >
              {buttonLabel}
            </button>
          )}
          <p className={styles.disclaimer}>
            {statusError
              ? 'We could not verify your interview status. Retry to continue.'
              : action === 'pay'
                ? 'Secure payment by Razorpay. You are only charged once; the retake credit is used when the interview starts.'
                : action === 'start-credit'
                  ? 'You have a paid retake credit. It is used when the interview starts.'
                  : action === 'unavailable'
                    ? 'Paid retakes are not available yet. Contact support if you need to retake your interview.'
                    : 'No payment needed for this interview.'}
          </p>
        </article>
      </div>
    </div>
  )
}
