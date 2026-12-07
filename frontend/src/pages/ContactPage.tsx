import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { HrIcon } from '../components/HrIcon'
import { MarketingFooter } from '../components/MarketingFooter'
import { MarketingNavBar } from '../components/MarketingNavBar'
import {
  CONTACT_MAX_EMAIL,
  CONTACT_MAX_MESSAGE,
  CONTACT_MAX_NAME,
  CONTACT_SUPPORT_EMAIL,
  DEMO_DEFAULT_MESSAGE,
  nextMessageForModeSwitch,
  submitContactEnquiry,
  validateContactForm,
  type ContactFieldErrors,
  type ContactMode,
} from '../lib/contactForm'
import { accountDisplayName, getUser } from '../lib/store'
import { useMarketingReveal } from '../lib/useMarketingReveal'
import styles from './ContactPage.module.css'

function safeAccountName(): string {
  try {
    return typeof localStorage !== 'undefined' ? accountDisplayName() : ''
  } catch {
    return ''
  }
}

function safeUserEmail(): string {
  try {
    return typeof localStorage !== 'undefined' ? getUser()?.email || '' : ''
  } catch {
    return ''
  }
}

export function ContactPage() {
  const [params, setParams] = useSearchParams()
  const initialMode: ContactMode = params.get('demo') === '1' ? 'demo' : 'support'
  const [mode, setMode] = useState<ContactMode>(initialMode)
  const isDemo = mode === 'demo'

  const [sent, setSent] = useState(false)
  const [name, setName] = useState(() => safeAccountName())
  const [email, setEmail] = useState(() => safeUserEmail())
  const [message, setMessage] = useState(() => {
    const queryMsg = (params.get('message') || '').slice(0, 2000)
    if (queryMsg) return queryMsg
    return initialMode === 'demo' ? DEMO_DEFAULT_MESSAGE : ''
  })
  const [dataConsent, setDataConsent] = useState(false)
  const [fieldErrors, setFieldErrors] = useState<ContactFieldErrors>({})
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')

  const successRef = useRef<HTMLDivElement>(null)
  const quickAnswersReveal = useMarketingReveal<HTMLUListElement>()

  useEffect(() => {
    const urlMode: ContactMode = params.get('demo') === '1' ? 'demo' : 'support'
    setMode(urlMode)
  }, [params])

  useEffect(() => {
    if (sent) {
      successRef.current?.focus({ preventScroll: true })
    }
  }, [sent])

  function switchMode(newMode: ContactMode) {
    setMode(newMode)
    setError('')
    setFieldErrors({})
    const nextParams = new URLSearchParams(params)
    if (newMode === 'demo') {
      nextParams.set('demo', '1')
    } else {
      nextParams.delete('demo')
    }
    setParams(nextParams, { replace: true })
    setMessage((prev) => nextMessageForModeSwitch(prev, newMode))
  }

  function handleTabKeys(e: KeyboardEvent<HTMLButtonElement>, current: ContactMode) {
    const order: ContactMode[] = ['demo', 'support']
    const idx = order.indexOf(current)
    let nextIdx: number | null = null
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % order.length
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + order.length) % order.length
    else if (e.key === 'Home') nextIdx = 0
    else if (e.key === 'End') nextIdx = order.length - 1
    if (nextIdx === null) return

    e.preventDefault()
    const nextMode = order[nextIdx]
    switchMode(nextMode)
    document.getElementById(`contact-tab-${nextMode}`)?.focus()
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (sending) return

    const errors = validateContactForm({ name, email, message, dataConsent })
    setFieldErrors(errors)
    if (Object.keys(errors).length > 0) {
      return
    }

    setSending(true)
    setError('')
    const result = await submitContactEnquiry({ name, email, message, type: mode })
    setSending(false)

    if (!result.ok) {
      setError(result.error)
      return
    }

    setSent(true)
  }

  function handleReset() {
    setSent(false)
    setMessage(isDemo ? DEMO_DEFAULT_MESSAGE : '')
    setFieldErrors({})
    setError('')
  }

  const messageDescribedBy = fieldErrors.message
    ? 'contact-message-hint contact-message-error'
    : 'contact-message-hint'

  return (
    <div className={styles.page}>
      <a className={styles.skipLink} href="#top">
        Skip to content
      </a>
      <MarketingNavBar />

      <main id="top" tabIndex={-1} className={styles.main}>
        {/* ── Band 1: Editorial Header & Segmented Intent Switcher ── */}
        <section className={styles.hero} aria-labelledby="contact-hero-title">
          <div className={`${styles.mkContainer} ${styles.heroInner}`}>
            <p className={styles.eyebrow}>Contact us</p>
            <h1 id="contact-hero-title" className={styles.heroTitle}>
              Let&apos;s talk about your <em className={styles.serif}>next step.</em>
            </h1>
            <p className={styles.heroLead}>
              Book a live walkthrough for your hiring team, or send a question about your interview, 360° Career
              Report, or ₹89 retake.
            </p>

            <div className={styles.modeSwitcher} role="tablist" aria-label="Enquiry type">
              <button
                type="button"
                role="tab"
                id="contact-tab-demo"
                aria-controls="contact-form-panel"
                aria-selected={isDemo}
                tabIndex={isDemo ? 0 : -1}
                className={`${styles.modeBtn} ${isDemo ? styles.modeBtnActive : ''}`}
                onClick={() => switchMode('demo')}
                onKeyDown={(e) => handleTabKeys(e, 'demo')}
              >
                Book a team demo
              </button>
              <button
                type="button"
                role="tab"
                id="contact-tab-support"
                aria-controls="contact-form-panel"
                aria-selected={!isDemo}
                tabIndex={!isDemo ? 0 : -1}
                className={`${styles.modeBtn} ${!isDemo ? styles.modeBtnActive : ''}`}
                onClick={() => switchMode('support')}
                onKeyDown={(e) => handleTabKeys(e, 'support')}
              >
                Candidate &amp; general support
              </button>
            </div>
          </div>
        </section>

        {/* ── Band 2: Natural-DOM 7:5 Studio (Form Left 7 Cols | Info Rail Right 5 Cols) ── */}
        <section className={styles.studioSection} aria-label="Enquiry form and contact details">
          <div className={`${styles.mkContainer} ${styles.studioGrid}`}>
            {/* Natural DOM First: Form Card (7 cols) */}
            <div
              id="contact-form-panel"
              role="tabpanel"
              aria-labelledby={isDemo ? 'contact-tab-demo' : 'contact-tab-support'}
              tabIndex={0}
              className={styles.formCard}
            >
              <div className={styles.formIntro}>
                <h2 className={styles.formHeading}>
                  {isDemo ? 'See HireRighttt in action' : 'Get candidate or billing help'}
                </h2>
                <p className={styles.formSub}>
                  {isDemo
                    ? 'Tell us about your team and the roles you hire for. We will arrange a tailored walkthrough.'
                    : 'Have a question about your AI interview, 360° Career Report, ₹89 retake, or account data? Send a note below.'}
                </p>
              </div>

              {sent ? (
                <div ref={successRef} className={styles.successBox} role="status" tabIndex={-1}>
                  <span className={styles.successIcon} aria-hidden="true">
                    <HrIcon name="check" size={24} strokeWidth={2.5} />
                  </span>
                  <h3 className={styles.successTitle}>Message saved to our support queue</h3>
                  <p className={styles.successText}>
                    Thanks, <strong>{name.trim() || 'there'}</strong>. Your{' '}
                    {isDemo ? 'team walkthrough enquiry' : 'support message'} from{' '}
                    <strong>{email.trim() || 'your email'}</strong> has been saved and will be reviewed during business
                    hours (Mon – Fri, 9:00 AM – 7:00 PM IST).
                  </p>
                  <div className={styles.successActions}>
                    {isDemo ? (
                      <Link to="/organizations/signup" className={styles.btnPrimary}>
                        Open free organisation workspace <span aria-hidden="true">→</span>
                      </Link>
                    ) : null}
                    <button type="button" className={styles.btnSecondary} onClick={handleReset}>
                      Send another enquiry
                    </button>
                  </div>
                  <p className={styles.successLinks}>
                    <Link to="/organizations" className={styles.inlineLink}>
                      Explore Organisations
                    </Link>
                    <span aria-hidden="true">·</span>
                    <Link to="/pricing" className={styles.inlineLink}>
                      Pricing &amp; FAQ
                    </Link>
                  </p>
                </div>
              ) : (
                <form className={styles.form} onSubmit={handleSubmit} noValidate>
                  <div className={styles.inputGroup}>
                    <label htmlFor="contact-name" className={styles.label}>
                      Full name
                    </label>
                    <input
                      id="contact-name"
                      className={`${styles.inputField} ${fieldErrors.name ? styles.inputError : ''}`}
                      name="name"
                      autoComplete="name"
                      maxLength={CONTACT_MAX_NAME}
                      placeholder="e.g. Priya Sharma"
                      value={name}
                      aria-invalid={Boolean(fieldErrors.name) || undefined}
                      aria-describedby={fieldErrors.name ? 'contact-name-error' : undefined}
                      onChange={(e) => {
                        setName(e.target.value)
                        if (fieldErrors.name) setFieldErrors((prev) => ({ ...prev, name: undefined }))
                      }}
                    />
                    {fieldErrors.name ? (
                      <span id="contact-name-error" className={styles.fieldError} role="alert">
                        {fieldErrors.name}
                      </span>
                    ) : null}
                  </div>

                  <div className={styles.inputGroup}>
                    <label htmlFor="contact-email" className={styles.label}>
                      {isDemo ? 'Work email' : 'Email address'}
                    </label>
                    <input
                      id="contact-email"
                      className={`${styles.inputField} ${fieldErrors.email ? styles.inputError : ''}`}
                      type="email"
                      name="email"
                      autoComplete="email"
                      spellCheck={false}
                      maxLength={CONTACT_MAX_EMAIL}
                      placeholder={isDemo ? 'name@company.com' : 'you@example.com'}
                      value={email}
                      aria-invalid={Boolean(fieldErrors.email) || undefined}
                      aria-describedby={fieldErrors.email ? 'contact-email-error' : undefined}
                      onChange={(e) => {
                        setEmail(e.target.value)
                        if (fieldErrors.email) setFieldErrors((prev) => ({ ...prev, email: undefined }))
                      }}
                    />
                    {fieldErrors.email ? (
                      <span id="contact-email-error" className={styles.fieldError} role="alert">
                        {fieldErrors.email}
                      </span>
                    ) : null}
                  </div>

                  <div className={styles.inputGroup}>
                    <label htmlFor="contact-message" className={styles.label}>
                      {isDemo ? 'What roles are you hiring for?' : 'How can we help?'}
                    </label>
                    <textarea
                      id="contact-message"
                      className={`${styles.textareaField} ${fieldErrors.message ? styles.inputError : ''}`}
                      name="message"
                      maxLength={CONTACT_MAX_MESSAGE}
                      placeholder={
                        isDemo
                          ? 'Share the roles you hire for, approximate monthly applicant volume, or what you would like to inspect.'
                          : 'Describe your question about your interview, 360° Career Report, ₹89 retake, or account...'
                      }
                      value={message}
                      aria-invalid={Boolean(fieldErrors.message) || undefined}
                      aria-describedby={messageDescribedBy}
                      onChange={(e) => {
                        setMessage(e.target.value)
                        if (fieldErrors.message) setFieldErrors((prev) => ({ ...prev, message: undefined }))
                      }}
                    />
                    <div className={styles.messageMeta} id="contact-message-hint">
                      <span>Minimum 5 characters</span>
                      <span className={styles.charCount}>{message.length.toLocaleString('en-IN')} / 4,000</span>
                    </div>
                    {fieldErrors.message ? (
                      <span id="contact-message-error" className={styles.fieldError} role="alert">
                        {fieldErrors.message}
                      </span>
                    ) : null}
                  </div>

                  <div className={styles.consentBlock}>
                    <label className={styles.termsRow} htmlFor="contact-consent">
                      <input
                        id="contact-consent"
                        type="checkbox"
                        checked={dataConsent}
                        aria-invalid={Boolean(fieldErrors.consent) || undefined}
                        aria-describedby={fieldErrors.consent ? 'contact-consent-error' : undefined}
                        onChange={(e) => {
                          setDataConsent(e.target.checked)
                          if (fieldErrors.consent) setFieldErrors((prev) => ({ ...prev, consent: undefined }))
                        }}
                      />
                      <span>
                        I consent to HireRighttt processing my contact details to reply to this enquiry, as outlined in
                        the{' '}
                        <Link to="/privacy" className={styles.inlineLink}>
                          Privacy Policy
                        </Link>
                        .
                      </span>
                    </label>
                    {fieldErrors.consent ? (
                      <span id="contact-consent-error" className={styles.fieldError} role="alert">
                        {fieldErrors.consent}
                      </span>
                    ) : null}
                  </div>

                  {error ? (
                    <div className={styles.errorBanner} role="alert">
                      <p>{error}</p>
                      <p className={styles.errorMailRow}>
                        Direct email:{' '}
                        <a href={`mailto:${CONTACT_SUPPORT_EMAIL}`} className={styles.inlineLink}>
                          {CONTACT_SUPPORT_EMAIL}
                        </a>
                      </p>
                    </div>
                  ) : null}

                  <button
                    type="submit"
                    className={styles.submitBtn}
                    disabled={sending}
                    aria-busy={sending || undefined}
                  >
                    {sending ? (
                      <>
                        <span className="ds-spinner" aria-hidden="true" />
                        <span>Sending enquiry…</span>
                      </>
                    ) : isDemo ? (
                      'Request team walkthrough →'
                    ) : (
                      'Send message →'
                    )}
                  </button>
                </form>
              )}
            </div>

            {/* Mode-Adaptive Info Rail (5 cols) */}
            <aside className={styles.infoRail} aria-label="Direct contact channels and helpful guides">
              <div className={styles.queueBadge}>
                <span className={styles.staticDot} aria-hidden="true" />
                <span>Mon – Fri, 9:00 AM – 7:00 PM IST · Saved to support queue</span>
              </div>

              <div className={styles.railCard}>
                <div className={styles.railCardHead}>
                  <span className={styles.railIcon} aria-hidden="true">
                    <HrIcon name="message" size={18} strokeWidth={1.9} />
                  </span>
                  <div>
                    <span className={styles.railLabel}>Direct support email</span>
                    <a href={`mailto:${CONTACT_SUPPORT_EMAIL}`} className={styles.railEmail}>
                      {CONTACT_SUPPORT_EMAIL}
                    </a>
                  </div>
                </div>
                <p className={styles.railNote}>
                  Messages sent through the form are stored in our support queue and reviewed during IST business hours.
                </p>
              </div>

              {isDemo ? (
                <div className={styles.railCard}>
                  <div className={styles.railHeaderRow}>
                    <span className={styles.railIcon} aria-hidden="true">
                      <HrIcon name="video" size={18} strokeWidth={1.9} />
                    </span>
                    <h2 className={styles.railTitle}>What we cover in a walkthrough</h2>
                  </div>
                  <ol className={styles.agendaList}>
                    <li>Posting a JD (30–20,000 chars) &amp; generating shareable /apply/:code links</li>
                    <li>Running 20-minute JD-first AI interviews (always ₹0 for applicants)</li>
                    <li>Reviewing 65/35 rankings, transcripts, and employer-only VideoProctorTimeline markers</li>
                  </ol>
                  <p className={styles.railShortcut}>
                    Want to explore right away?{' '}
                    <Link to="/organizations/signup" className={styles.inlineLink}>
                      Create free organisation workspace <span aria-hidden="true">→</span>
                    </Link>
                  </p>
                </div>
              ) : (
                <div className={styles.railCard}>
                  <div className={styles.railHeaderRow}>
                    <span className={styles.railIcon} aria-hidden="true">
                      <HrIcon name="shield-check" size={18} strokeWidth={1.9} />
                    </span>
                    <h2 className={styles.railTitle}>Helpful starting points</h2>
                  </div>
                  <ul className={styles.pointerList}>
                    <li>
                      <strong>₹0 first interview &amp; ₹89 retakes</strong> —{' '}
                      <Link to="/pricing" className={styles.inlineLink}>
                        See Pricing &amp; billing FAQ
                      </Link>
                    </li>
                    <li>
                      <strong>360° Career Report sample</strong> —{' '}
                      <Link to="/career-view" className={styles.inlineLink}>
                        Explore 360° Report
                      </Link>
                    </li>
                    <li>
                      <strong>Account data, exports &amp; visibility</strong> —{' '}
                      <Link to="/privacy" className={styles.inlineLink}>
                        Read Privacy Policy
                      </Link>
                    </li>
                  </ul>
                </div>
              )}
            </aside>
          </div>
        </section>

        {/* ── Band 3: 3-Column Self-Service Quick Answers Strip ── */}
        <section className={styles.quickSection} aria-labelledby="quick-answers-title">
          <div className={styles.mkContainer}>
            <p className={styles.eyebrow}>Quick answers</p>
            <h2 id="quick-answers-title" className={styles.sectionTitle}>
              Common questions answered upfront.
            </h2>

            <ul ref={quickAnswersReveal.ref} {...quickAnswersReveal.revealProps} className={`${styles.quickGrid} ${styles.reveal}`}>
              <li className={styles.quickCell}>
                <span className={styles.quickIcon} aria-hidden="true">
                  <HrIcon name="user" size={20} strokeWidth={1.85} />
                </span>
                <h3 className={styles.quickTitle}>Pricing &amp; ₹89 optional retakes</h3>
                <p className={styles.quickText}>
                  Creating an account, taking your first 15-minute career interview, and completing employer-invited job
                  interviews are ₹0. An optional career retake is ₹89 via Razorpay INR.
                </p>
                <Link to="/pricing" className={styles.inlineLink}>
                  See Pricing &amp; FAQ <span aria-hidden="true">→</span>
                </Link>
              </li>

              <li className={styles.quickCell}>
                <span className={styles.quickIcon} aria-hidden="true">
                  <HrIcon name="building" size={20} strokeWidth={1.85} />
                </span>
                <h3 className={styles.quickTitle}>Hiring team workflow &amp; 360° scorecard</h3>
                <p className={styles.quickText}>
                  Open a free organisation workspace, post a JD (30–20,000 chars), invite up to 50 candidates a day,
                  and inspect recordings with transcripts alongside 65/35 rankings.
                </p>
                <Link to="/organizations" className={styles.inlineLink}>
                  Explore Organisations <span aria-hidden="true">→</span>
                </Link>
              </li>

              <li className={styles.quickCell}>
                <span className={styles.quickIcon} aria-hidden="true">
                  <HrIcon name="lock" size={20} strokeWidth={1.85} />
                </span>
                <h3 className={styles.quickTitle}>AI fairness &amp; data privacy</h3>
                <p className={styles.quickText}>
                  Interviews start only with consent, single-person camera checks avoid biometric facial recognition, and
                  candidates switch marketplace or private visibility anytime.
                </p>
                <p className={styles.quickLinksRow}>
                  <Link to="/why" className={styles.inlineLink}>
                    Why HireRighttt <span aria-hidden="true">→</span>
                  </Link>
                  <span aria-hidden="true">·</span>
                  <Link to="/privacy" className={styles.inlineLink}>
                    Privacy Policy <span aria-hidden="true">→</span>
                  </Link>
                </p>
              </li>
            </ul>
          </div>
        </section>
      </main>

      <MarketingFooter />
    </div>
  )
}
