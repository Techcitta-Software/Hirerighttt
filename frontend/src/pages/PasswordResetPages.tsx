import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { MarketingNavBar } from '../components/MarketingNavBar'
import { MarketingFooter } from '../components/MarketingFooter'
import { apiRequestPasswordReset, apiResetPassword } from '../lib/api'
import { MIN_PASSWORD_LENGTH } from '../lib/passwordRules'
import { PasswordInput } from '../components/PasswordInput'
import { emailFieldError } from '../lib/authFormValidation'
import { confirmEmailVerification } from '../lib/emailVerification'
import { readStoredInterviewInvite } from '../lib/interviewInviteGate'
import styles from './AuthPages.module.css'


function ResetShell({ children }: { children: React.ReactNode }) {
  return (
    <div className={styles.page}>
      <MarketingNavBar />
      <main className={`${styles.shell} ${styles.authStage}`}>
        <div className={styles.card}>{children}</div>
      </main>
      <MarketingFooter />
    </div>
  )
}

/** Step 1: ask for the account email and send a reset link. */
export function ForgotPasswordPage() {
  const [email, setEmail] = useState('')
  const [sending, setSending] = useState(false)
  const [sentMessage, setSentMessage] = useState('')
  const [error, setError] = useState('')

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (sending) return
    const invalid = emailFieldError(email)
    if (invalid) {
      setError(invalid)
      return
    }
    setSending(true)
    setError('')
    try {
      const message = await apiRequestPasswordReset(email.trim())
      setSentMessage(
        message ||
          "If an account exists for that email, we've sent a link to reset the password. The link expires in 30 minutes.",
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send the reset link. Please try again.')
    } finally {
      setSending(false)
    }
  }

  return (
    <ResetShell>
      <h1>Reset your password</h1>
      {sentMessage ? (
        <>
          <p className={styles.success} role="status">
            {sentMessage}
          </p>
          <p className={styles.cardNote}>
            Didn’t get it? Check your spam folder, or{' '}
            <button type="button" className={styles.switchModeLink} onClick={() => setSentMessage('')}>
              try again
            </button>
            .
          </p>
          <p className={styles.cardNote}>
            <Link to="/login" state={{ explicitLogin: true }} className={styles.switchModeLink}>
              Back to sign in
            </Link>
          </p>
        </>
      ) : (
        <>
          <p>Enter the email you use for HireRighttt and we’ll send you a link to choose a new password.</p>
          <form className={styles.form} onSubmit={handleSubmit} noValidate>
            {error ? (
              <div className={styles.errorBanner} role="alert">
                {error}
              </div>
            ) : null}
            <label>
              Email address
              <input
                type="email"
                name="email"
                autoComplete="email"
                spellCheck={false}
                placeholder="you@example.com"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value)
                  if (error) setError('')
                }}
                required
                autoFocus
                aria-invalid={error ? true : undefined}
              />
            </label>
            <button type="submit" className={styles.submit} disabled={sending} aria-busy={sending || undefined}>
              {sending ? (
                <>
                  <span className="ds-spinner" aria-hidden="true" /> Sending link…
                </>
              ) : (
                'Send reset link'
              )}
            </button>
          </form>
          <p className={styles.cardNote}>
            Remembered it?{' '}
            <Link to="/login" state={{ explicitLogin: true }} className={styles.switchModeLink}>
              Back to sign in
            </Link>
          </p>
        </>
      )}
    </ResetShell>
  )
}

/** Step 2: the emailed link lands here with ?token=… to set a new password. */
export function ResetPasswordPage() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const token = params.get('token') || ''
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (saving) return
    if (password.length < MIN_PASSWORD_LENGTH) {
      setError(`Use at least ${MIN_PASSWORD_LENGTH} characters.`)
      return
    }
    if (password !== confirm) {
      setError('The two passwords don’t match.')
      return
    }
    setSaving(true)
    setError('')
    try {
      const message = await apiResetPassword(token, password)
      setDone(message || 'Your password has been reset. Sign in with your new password.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reset your password. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  if (!token) {
    return (
      <ResetShell>
        <h1>Reset link missing</h1>
        <p>This page needs the link from your reset email. Request a new link and open it from your inbox.</p>
        <p className={styles.cardNote}>
          <Link to="/forgot-password" className={styles.switchModeLink}>
            Request a new reset link
          </Link>
        </p>
      </ResetShell>
    )
  }

  return (
    <ResetShell>
      <h1>Choose a new password</h1>
      {done ? (
        <>
          <p className={styles.success} role="status">
            {done}
          </p>
          <p className={styles.cardNote}>
            For your security, you’ve been signed out on all devices.
          </p>
          <button
            type="button"
            className={`${styles.submit} ${styles.cardAction}`}
            onClick={() => navigate('/login', { replace: true, state: { explicitLogin: true } })}
          >
            Go to sign in
          </button>
        </>
      ) : (
        <>
          <p>Use at least {MIN_PASSWORD_LENGTH} characters. You’ll be signed out on all devices afterwards.</p>
          <form className={styles.form} onSubmit={handleSubmit} noValidate>
            {error ? (
              <div className={styles.errorBanner} role="alert">
                {error}
                {/expired|invalid|incomplete/i.test(error) ? (
                  <>
                    {' '}
                    <Link to="/forgot-password" className={styles.switchModeLink}>
                      Request a new link
                    </Link>
                  </>
                ) : null}
              </div>
            ) : null}
            <div className={styles.formGroup}>
              <label htmlFor="reset-new-password" className={styles.formLabel}>
                New password
              </label>
              <PasswordInput
                id="reset-new-password"
                name="new-password"
                autoComplete="new-password"
                placeholder={`At least ${MIN_PASSWORD_LENGTH} characters`}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                minLength={MIN_PASSWORD_LENGTH}
                required
                autoFocus
                aria-invalid={/characters/.test(error) ? true : undefined}
                inputClassName={styles.formInput}
              />
            </div>
            <div className={styles.formGroup}>
              <label htmlFor="reset-confirm-password" className={styles.formLabel}>
                Confirm new password
              </label>
              <PasswordInput
                id="reset-confirm-password"
                name="confirm-password"
                autoComplete="new-password"
                placeholder="Type it again"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                minLength={MIN_PASSWORD_LENGTH}
                required
                aria-invalid={/match/.test(error) ? true : undefined}
                inputClassName={styles.formInput}
              />
            </div>
            <button type="submit" className={styles.submit} disabled={saving} aria-busy={saving || undefined}>
              {saving ? (
                <>
                  <span className="ds-spinner" aria-hidden="true" /> Saving…
                </>
              ) : (
                'Save new password'
              )}
            </button>
          </form>
        </>
      )}
    </ResetShell>
  )
}


/** The link from the "Confirm your email" message. */
export function VerifyEmailPage() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const token = params.get('token') || ''
  const [state, setState] = useState<'working' | 'done' | 'error'>(token ? 'working' : 'error')
  const [error, setError] = useState(token ? '' : 'This page needs the link from your confirmation email.')

  useEffect(() => {
    if (!token) return
    let cancelled = false
    confirmEmailVerification(token)
      .then(() => {
        if (!cancelled) setState('done')
      })
      .catch((err: unknown) => {
        if (cancelled) return
        setError(err instanceof Error ? err.message : 'This link is invalid or has expired.')
        setState('error')
      })
    return () => {
      cancelled = true
    }
  }, [token])

  const invite = readStoredInterviewInvite()
  return (
    <ResetShell>
      <h1>{state === 'done' ? 'Email confirmed' : state === 'working' ? 'Confirming your email…' : 'Link not valid'}</h1>
      {state === 'done' ? (
        <>
          <p className={styles.success} role="status">
            Thanks — your email address is confirmed.
          </p>
          <button
            type="button"
            className={`${styles.submit} ${styles.cardAction}`}
            onClick={() => navigate(invite?.token ? `/interview/invite/${invite.token}` : '/dashboard', { replace: true })}
          >
            {invite?.token ? 'Continue to your interview' : 'Go to your dashboard'}
          </button>
        </>
      ) : state === 'error' ? (
        <p className={styles.errorBanner} role="alert">
          {error} Open your interview invitation again and send a new confirmation email.
        </p>
      ) : (
        <p role="status">One moment…</p>
      )}
    </ResetShell>
  )
}
