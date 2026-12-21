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

function firstContactErrorFieldId(errors: ContactFieldErrors): string | null {
  if (errors.name) return 'contact-name'
  if (errors.email) return 'contact-email'
  if (errors.message) return 'contact-message'
  if (errors.consent) return 'contact-consent'
  return null
}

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
  const initialMode: ContactMode =
    params.get('demo') === '1' ? 'demo' : params.get('complaint') === '1' ? 'complaint' : 'support'
  const [mode, setMode] = useState<ContactMode>(initialMode)
  const isDemo = mode === 'demo'
  const isComplaint = mode === 'complaint'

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
    const urlMode: ContactMode =
      params.get('demo') === '1' ? 'demo' : params.get('complaint') === '1' ? 'complaint' : 'support'
    setMode(urlMode)
  }, [params])

  useEffect(() => {
    if (sent) {
      successRef.current?.focus({ preventScroll: true })
    }
  }, [sent])

  function switchMode(newMode: ContactMode) {
    setMode(newMode)
    setSent(false)
    setError('')
    setFieldErrors({})
    const nextParams = new URLSearchParams(params)
    if (newMode === 'demo') {
      nextParams.set('demo', '1')
      nextParams.delete('complaint')
    } else if (newMode === 'complaint') {
      nextParams.set('complaint', '1')
      nextParams.delete('demo')
    } else {
      nextParams.delete('demo')
      nextParams.delete('complaint')
    }
    setParams(nextParams, { replace: true })
    setMessage((prev) => nextMessageForModeSwitch(prev, newMode))
  }

  function handleTabKeys(e: KeyboardEvent<HTMLButtonElement>, current: ContactMode) {
    const order: ContactMode[] = ['demo', 'support', 'complaint']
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
    const firstInvalidId = firstContactErrorFieldId(errors)
    if (firstInvalidId) {
      document.getElementById(firstInvalidId)?.focus()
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
    <div className={`${styles.page} fyn-marketing-page`}>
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
              Book a live team walkthrough, or ask about your interview, 360° Report, or ₹89 retake.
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
                aria-selected={mode === 'support'}
                tabIndex={mode === 'support' ? 0 : -1}
                className={`${styles.modeBtn} ${mode === 'support' ? styles.modeBtnActive : ''}`}
                onClick={() => switchMode('support')}
                onKeyDown={(e) => handleTabKeys(e, 'support')}
              >
                Candidate &amp; general support
              </button>
              <button
                type="button"
                role="tab"
                id="contact-tab-complaint"
                aria-controls="contact-form-panel"
                aria-selected={isComplaint}
                tabIndex={isComplaint ? 0 : -1}
                className={`${styles.modeBtn} ${isComplaint ? styles.modeBtnActive : ''}`}
                onClick={() => switchMode('complaint')}
                onKeyDown={(e) => handleTabKeys(e, 'complaint')}
              >
                File a complaint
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
              aria-labelledby={`contact-tab-${mode}`}
              tabIndex={0}
              className={styles.formCard}
            >
              <div className={styles.formIntro}>
                <h2 className={styles.formHeading}>
                  {isDemo
                    ? 'See FynTalent in action'
                    : isComplaint
                      ? 'File a formal complaint'
                      : 'Get candidate or billing help'}
                </h2>
                <p className={styles.formSub}>
                  {isDemo
                    ? 'Tell us about your team and the roles you hire for, and we will arrange a walkthrough.'
                    : isComplaint
                      ? 'Tell us what went wrong with your session, payment, or privacy so our team can investigate.'
                      : 'Ask about your interview, 360° Career Report, ₹89 retake, or account data.'}
                </p>
              </div>

              {sent ? (
                <div ref={successRef} className={styles.successBox} role="status" tabIndex={-1}>
                  <span className={styles.successIcon} aria-hidden="true">
                    <HrIcon name="check" size={24} strokeWidth={2.5} />
                  </span>
                  <h3 className={styles.successTitle}>
                    {isComplaint ? 'Complaint logged for review' : 'Message saved to our support queue'}
                  </h3>
                  <p className={styles.successText}>
                    Thanks, <strong>{name.trim() || 'there'}</strong>. Your{' '}
                    {isDemo ? 'team walkthrough enquiry' : isComplaint ? 'complaint report' : 'support message'} from{' '}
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
                      {isDemo
                        ? 'What roles are you hiring for?'
                        : isComplaint
                          ? 'What would you like to report?'
                          : 'How can we help?'}
                    </label>
                    <textarea
                      id="contact-message"
                      className={`${styles.textareaField} ${fieldErrors.message ? styles.inputError : ''}`}
                      name="message"
                      maxLength={CONTACT_MAX_MESSAGE}
                      placeholder={
                        isDemo
                          ? 'Share the roles you hire for, approximate monthly applicant volume, or what you would like to inspect.'
                          : isComplaint
                            ? 'Share what happened, relevant dates or session details, and how we can address it.'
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
                        I consent to FynTalent processing my contact details to reply to this enquiry, as outlined in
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
                  Form enquiries go straight to our support queue for review during IST business hours.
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
                    <li>Posting a role &amp; sharing apply links</li>
                    <li>20-min role interviews (always ₹0 for applicants)</li>
                    <li>Reviewing rankings, transcripts &amp; proctor markers</li>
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
                  Your first 15-minute career interview and all employer-invited interviews are ₹0. An optional career
                  retake is ₹89.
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
                  Open a free workspace, post your role, send up to 50 invites a day, and review 65/35 rankings with
                  transcripts and recordings.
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
                  Interviews start only with consent, single-person camera checks avoid facial recognition, and you
                  control profile visibility.
                </p>
                <p className={styles.quickLinksRow}>
                  <Link to="/why" className={styles.inlineLink}>
                    Why FynTalent <span aria-hidden="true">→</span>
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
