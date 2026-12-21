import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { BrandLogo } from '../components/BrandLogo'
import { apiConnectionHint, apiRequestOrganizationAccess } from '../lib/api'
import { isValidPhone, normalizePhone } from '../lib/phone'
import styles from './OrganizationSignupPage.module.css'

/** What a hiring team actually gets — mirrors the employer workspace. */
const OFFERINGS = [
  {
    title: 'Post a job, share one link',
    desc: 'Create an opening from a job description. Candidates apply and interview from the link.',
  },
  {
    title: 'AI interviews, every candidate',
    desc: 'Each applicant gets a role-specific interview based on the JD and their resume.',
  },
  {
    title: 'Scored reports and recordings',
    desc: 'Review scores, transcripts, recordings and integrity flags in one place.',
  },
  {
    title: 'Shortlist and invite',
    desc: 'Rank applicants, search candidates, and send interview invites by email.',
  },
]

export function OrganizationSignupPage() {
  return <OrganizationRequestForm />
}

function OrganizationRequestForm() {
  const [name, setName] = useState('')
  const [company, setCompany] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [agreed, setAgreed] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [submittedEmail, setSubmittedEmail] = useState('')

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (loading) return
    const cleanEmail = email.trim().toLowerCase()
    if (!name.trim() || !company.trim() || !cleanEmail) {
      setError('Fill in your name, organization name, and work email.')
      return
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Enter a valid work email.')
      return
    }
    if (!isValidPhone(phone)) {
      setError('Enter a valid mobile number (10–15 digits).')
      return
    }
    if (!agreed) {
      setError('Please agree to the Terms of Use and Privacy Policy.')
      return
    }
    setError('')
    setLoading(true)
    try {
      const phoneNorm = normalizePhone(phone) || phone.trim()
      await apiRequestOrganizationAccess({
        name: name.trim(),
        companyName: company.trim(),
        email: cleanEmail,
        phone: phoneNorm,
      })
      setSubmittedEmail(cleanEmail)
    } catch (err) {
      const msg = err instanceof Error ? err.message : ''
      if (/failed to fetch|networkerror|load failed/i.test(msg)) {
        setError(apiConnectionHint())
      } else {
        setError(msg || 'Could not submit your organization request.')
      }
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className={`${styles.page} fyn-marketing-page`}>
      <header className={styles.top}>
        <div className={styles.topInner}>
          <BrandLogo to="/" size="md" dark showTagline />
          <Link to="/login" state={{ explicitLogin: true }} className={styles.topLink}>
            Sign in
          </Link>
        </div>
      </header>

      <div className={styles.stage}>
      <main className={styles.main}>
        <section className={styles.intro} aria-labelledby="org-intro-title">
          <h1 id="org-intro-title" className={styles.title}>
            Screen every candidate with an AI interview
          </h1>
          <p className={styles.lead}>
            For hiring teams: post a role, share a link, and review scored interviews instead of sorting resumes.
          </p>
        </section>

        <section className={styles.card} aria-labelledby="org-signup-title">
          <h2 id="org-signup-title" className={styles.cardTitle}>
            Request organisation access
          </h2>
          {submittedEmail ? (
            <div className={styles.form} role="status">
              <p className="ds-alert ds-alert--success">
                Your request for <strong>{company}</strong> has been received. Our admin team will review it and email
                your temporary login credentials to <strong>{submittedEmail}</strong>.
              </p>
              <p className={styles.help}>
                When you receive your temporary password, sign in and set your own password to unlock the hiring
                workspace.
              </p>
              <Link to="/login?role=employer" state={{ explicitLogin: true }} className={styles.submit}>
                Go to Organisation Sign In
              </Link>
            </div>
          ) : (
            <form className={styles.form} onSubmit={handleSubmit} noValidate aria-describedby={error ? 'org-signup-error' : undefined}>
              <div className={styles.field}>
                <label htmlFor="org-name">Your name</label>
                <input
                  id="org-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Alex Morgan"
                  autoComplete="name"
                />
              </div>
              <div className={styles.field}>
                <label htmlFor="org-company">Organisation name</label>
                <input
                  id="org-company"
                  value={company}
                  onChange={(e) => setCompany(e.target.value)}
                  placeholder="Acme Corp"
                  autoComplete="organization"
                />
              </div>
              <div className={styles.field}>
                <label htmlFor="org-email">Work email</label>
                <input
                  id="org-email"
                  type="email"
                  inputMode="email"
                  autoCapitalize="none"
                  spellCheck={false}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@company.com"
                  autoComplete="email"
                />
              </div>
              <div className={styles.field}>
                <label htmlFor="org-phone">Mobile number</label>
                <input
                  id="org-phone"
                  type="tel"
                  inputMode="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+91 98765 43210"
                  autoComplete="tel"
                />
              </div>
              <label className={styles.check}>
                <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
                <span>
                  I agree to the <Link to="/terms">Terms</Link> and <Link to="/privacy">Privacy Policy</Link>.
                </span>
              </label>
              {error && (
                <p className={`ds-alert ds-alert--error ${styles.error}`} role="alert" id="org-signup-error">
                  {error}
                </p>
              )}
              <button type="submit" className={styles.submit} disabled={loading} aria-busy={loading || undefined}>
                {loading ? (
                  <>
                    <span className="ds-spinner" aria-hidden="true" /> Submitting request…
                  </>
                ) : (
                  'Request organisation access'
                )}
              </button>
            </form>
          )}
          {!submittedEmail && (
            <p className={styles.alt}>
              Already received credentials?{' '}
              <Link to="/login?role=employer" state={{ explicitLogin: true }}>
                Sign in
              </Link>
            </p>
          )}
        </section>

        {/* After the form in the page order, so on a phone the form comes first; beside the intro on wide screens. */}
          <ol className={styles.steps} aria-label="How it works">
            {OFFERINGS.map((o, i) => (
              <li key={o.title}>
                <span className={styles.num} aria-hidden="true">
                  {i + 1}
                </span>
                <div>
                  <h2 className={styles.stepTitle}>{o.title}</h2>
                  <p className={styles.stepText}>{o.desc}</p>
                </div>
              </li>
            ))}
          </ol>
      </main>
      </div>
    </div>
  )
}
