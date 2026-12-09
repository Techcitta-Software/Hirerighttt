import { useEffect, useState, type KeyboardEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { HrIcon } from '../components/HrIcon'
import { MarketingFooter } from '../components/MarketingFooter'
import { MarketingNavBar } from '../components/MarketingNavBar'
import { getUser, type User } from '../lib/store'
import { useMarketingReveal } from '../lib/useMarketingReveal'
import styles from './PricingPage.module.css'

type AudienceTab = 'candidates' | 'organizations'

function safeGetUser(): User | null {
  try {
    return typeof localStorage !== 'undefined' ? getUser() : null
  } catch {
    return null
  }
}

const CANDIDATE_FREE_FEATURES = [
  'Résumé parsing for PDF, DOCX, or TXT up to 2 MB',
  'First 15-minute AI career interview with Ava (Ananya & Arjun guides, voice or keyboard)',
  'Instant 360° Career Scorecard & downloadable PDF',
  'Unlimited ₹0 employer-invited job interviews',
  'Marketplace or private visibility toggle & data export',
] as const

const CANDIDATE_RETAKE_FEATURES = [
  'One additional 15-minute career interview after your free first session',
  'Refreshed 360° Career Scorecard and updated role ranking',
  'Single-person camera check during session (no biometric facial recognition)',
  'Razorpay INR checkout via UPI, cards, and NetBanking',
  'Support-assisted resolution via support@hirerighttt.com if technical issues occur',
] as const

const ORG_WORKSPACE_FEATURES = [
  'JD posting (30–20,000 chars or PDF/DOCX) and shareable /apply/:code links',
  'Up to 50 email invites per day (1–30 day open windows or scheduled slots)',
  'Automated 20-minute JD-first AI interviews — always ₹0 for applicants',
  '65% interview / 35% ATS composite ranking with transcripts & S3 recordings',
  'Employer-only VideoProctorTimeline markers (advisory context for human review)',
  'Boolean résumé search, shortlist with undo, CSV & 25-résumé ZIP export, opt-in talent search',
] as const

const ORG_GUIDED_FEATURES = [
  'Live product walkthrough tailored to your hiring workflow',
  'Guidance on JD templates, invite windows, and human review governance',
  'Direct onboarding conversation for recurring or high-volume hiring',
] as const

const COMPARISON_ROWS: readonly {
  capability: string
  free: string
  retake: string
  org: string
}[] = [
    {
      capability: 'Résumé & JD input',
      free: 'PDF, DOCX, or TXT up to 2 MB',
      retake: 'Uses saved profile or updated résumé (up to 2 MB)',
      org: 'JD text (30–20,000 chars) or PDF/DOCX + /apply/:code link',
    },
    {
      capability: 'Career interview (15 min)',
      free: 'First interview included (₹0)',
      retake: '1 fresh interview per ₹89 credit',
      org: 'Not applicable (employer runs role interviews)',
    },
    {
      capability: 'Employer job interview (20 min, 80/20)',
      free: 'Always ₹0 when invited by an employer',
      retake: 'Always ₹0 when invited by an employer',
      org: 'Included · 9 scored + 1 closing turn (80% JD / 20% career)',
    },
    {
      capability: 'Scorecard & PDF export',
      free: '360° Scorecard & PDF export',
      retake: 'Refreshed 360° Scorecard & ranking update',
      org: '65% interview / 35% ATS composite + transcripts & recordings',
    },
    {
      capability: 'Voice or keyboard toggle',
      free: 'Speak or switch to keyboard anytime',
      retake: 'Speak or switch to keyboard anytime',
      org: 'Supported for all applicants',
    },
    {
      capability: 'Proctoring & integrity',
      free: 'Single-person camera check (no biometric facial ID)',
      retake: 'Single-person camera check (no biometric facial ID)',
      org: 'Employer-only VideoProctorTimeline & recordings (requires human context)',
    },
    {
      capability: 'Search & bulk actions',
      free: 'Download your own report & data anytime',
      retake: 'Download updated report anytime',
      org: 'Boolean search, undo shortlist, CSV & 25-résumé ZIP export',
    },
    {
      capability: 'Billing mechanics',
      free: 'Free account · No subscription',
      retake: 'One-time INR via Razorpay · Consumed on session start',
      org: 'Free workspace signup · Custom walkthroughs via Contact',
    },
  ]

const OPERATIONAL_LIMITS = [
  {
    metric: '1',
    label: 'Free career interview per email',
    detail: 'Includes your first 15-minute session with Ava and 360° Career Report.',
  },
  {
    metric: '₹89',
    label: 'Optional career retake',
    detail: 'One-time Razorpay INR checkout; credit is consumed when the interview starts.',
  },
  {
    metric: '₹0',
    label: 'Employer-invited job interviews',
    detail: 'Always free for applicants invited through /apply/:code or email.',
  },
  {
    metric: '2 MB',
    label: 'Résumé upload limit',
    detail: 'Supports PDF, DOCX, and TXT résumés up to 2 MB.',
  },
  {
    metric: '50 / 25',
    label: 'Daily invites & ZIP export cap',
    detail: 'Up to 50 email invites per day and up to 25 résumés per ZIP export.',
  },
  {
    metric: '730 days',
    label: 'Audit log retention',
    detail: 'Employer shortlisting and review action logs retained for 730 days.',
  },
] as const

const FAQS = [
  {
    q: 'Why ₹89 only for optional career retakes?',
    a: 'Creating an account, uploading a résumé up to 2 MB, taking your first 15-minute career interview, and receiving your 360° Career Report are ₹0. Employer-invited job interviews are also always ₹0. The optional ₹89 fee applies only if you choose to retake your career interview later.',
  },
  {
    q: 'When is a ₹89 retake credit consumed?',
    a: 'A retake credit is consumed only when your new interview session starts. There are no recurring subscriptions or surprise renewals.',
  },
  {
    q: 'What happens if a technical issue disrupts a paid retake?',
    a: 'Reach out via our Contact page or email support@hirerighttt.com with your session details so our team can assist and help resolve the issue.',
  },
  {
    q: 'What payment methods are supported?',
    a: 'Retake purchases use HMAC-verified Razorpay checkout in INR, supporting UPI, debit and credit cards, and NetBanking.',
  },
  {
    q: 'Are employer-invited job interviews really free for candidates?',
    a: 'Yes. Whenever an organisation invites you to apply or take a 20-minute JD-first interview, participating as a candidate is always ₹0.',
  },
  {
    q: 'How do hiring teams get started or discuss higher volume?',
    a: 'Teams can create a free organisation workspace right away, post job descriptions (30–20,000 chars), and invite up to 50 candidates a day. For recurring high-volume workflows, book a walkthrough through Contact.',
  },
] as const

export function PricingPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const initialTab: AudienceTab = searchParams.get('tab') === 'organizations' ? 'organizations' : 'candidates'
  const [tab, setTab] = useState<AudienceTab>(initialTab)
  const [openFaq, setOpenFaq] = useState<number | null>(0)

  const matrixReveal = useMarketingReveal<HTMLDivElement>()
  const limitsReveal = useMarketingReveal<HTMLUListElement>()

  const user = safeGetUser()

  useEffect(() => {
    const paramTab: AudienceTab = searchParams.get('tab') === 'organizations' ? 'organizations' : 'candidates'
    setTab(paramTab)
  }, [searchParams])

  function selectTab(next: AudienceTab) {
    setTab(next)
    setSearchParams(next === 'organizations' ? { tab: 'organizations' } : {}, { replace: true })
  }

  function handleTabKeys(e: KeyboardEvent<HTMLButtonElement>, current: AudienceTab) {
    const order: AudienceTab[] = ['candidates', 'organizations']
    const idx = order.indexOf(current)
    let nextIdx: number | null = null
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % order.length
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + order.length) % order.length
    else if (e.key === 'Home') nextIdx = 0
    else if (e.key === 'End') nextIdx = order.length - 1
    if (nextIdx === null) return

    e.preventDefault()
    const nextTab = order[nextIdx]
    selectTab(nextTab)
    document.getElementById(`pricing-tab-${nextTab}`)?.focus()
  }

  return (
    <div className={styles.page}>
      <a className={styles.skipLink} href="#top">
        Skip to content
      </a>
      <MarketingNavBar />

      <main id="top" tabIndex={-1} className={styles.main}>
        {/* ── Band 1: Uncompressed Hero & Audience Switcher ── */}
        <section className={styles.hero} aria-labelledby="pricing-hero-title">
          <div className={`${styles.mkContainer} ${styles.heroInner}`}>
            <p className={styles.eyebrow}>Transparent pricing</p>
            <h1 id="pricing-hero-title" className={styles.heroTitle}>
              Free to start for candidates and teams. ₹89 only for optional{' '}
              <em className={styles.serif}>career retakes.</em>
            </h1>
            <p className={styles.heroLead}>
              Your first 15-minute career interview and 360° Report are ₹0 — and employer-invited job interviews are
              always ₹0. Hiring workspaces also start free.
            </p>

            <div className={styles.switcher} role="tablist" aria-label="Choose pricing view">
              <button
                type="button"
                role="tab"
                id="pricing-tab-candidates"
                aria-controls="pricing-workspace"
                aria-selected={tab === 'candidates'}
                tabIndex={tab === 'candidates' ? 0 : -1}
                onClick={() => selectTab('candidates')}
                onKeyDown={(e) => handleTabKeys(e, 'candidates')}
              >
                For job seekers
              </button>
              <button
                type="button"
                role="tab"
                id="pricing-tab-organizations"
                aria-controls="pricing-workspace"
                aria-selected={tab === 'organizations'}
                tabIndex={tab === 'organizations' ? 0 : -1}
                onClick={() => selectTab('organizations')}
                onKeyDown={(e) => handleTabKeys(e, 'organizations')}
              >
                For hiring teams
              </button>
            </div>
          </div>
        </section>

        {/* ── Band 2: Wide Audience Workspace (#eef2ff Wash) ── */}
        <section className={styles.workspaceSection} aria-label="Plan options">
          <div className={styles.mkContainer}>
            <div
              id="pricing-workspace"
              role="tabpanel"
              aria-labelledby={`pricing-tab-${tab}`}
              tabIndex={0}
              className={styles.tabpanel}
            >
              {tab === 'candidates' ? (
                <div className={styles.candidateGrid}>
                  <article className={`${styles.card} ${styles.cardHighlighted}`}>
                    <div className={styles.cardHeader}>
                      <span className={`${styles.cardBadge} ${styles.cardBadgeBrand}`}>Start here · Free</span>
                      <h2 className={styles.planName}>Candidate Free</h2>
                      <p className={styles.planDesc}>
                        Upload your résumé, complete your first interview with Ava, and explore roles that fit.
                      </p>
                    </div>

                    <div className={styles.priceBox}>
                      <div className={styles.priceRow}>
                        <span className={styles.price}>₹0</span>
                        <span className={styles.period}>first interview &amp; job invites</span>
                      </div>
                    </div>

                    <ul className={styles.featureList}>
                      {CANDIDATE_FREE_FEATURES.map((feat) => (
                        <li key={feat} className={styles.featureItem}>
                          <span className={styles.checkIcon} aria-hidden="true">
                            <HrIcon name="check" size={16} strokeWidth={2.3} />
                          </span>
                          <span>{feat}</span>
                        </li>
                      ))}
                    </ul>

                    <Link to="/signup" state={{ explicitSignup: true }} className={styles.btnPrimary}>
                      Start for free{' '}
                      <span aria-hidden="true" className={styles.arrow}>
                        →
                      </span>
                    </Link>
                  </article>

                  <article className={styles.card}>
                    <div className={styles.cardHeader}>
                      <span className={styles.cardBadge}>Optional retake</span>
                      <h2 className={styles.planName}>Career Retake Credit</h2>
                      <p className={styles.planDesc}>
                        Take a fresh 15-minute career interview whenever you want to update your 360° Scorecard.
                      </p>
                    </div>

                    <div className={styles.priceBox}>
                      <div className={styles.priceRow}>
                        <span className={styles.price}>₹89</span>
                        <span className={styles.period}>/ retake · optional</span>
                      </div>
                      <p className={styles.priceNote}>One-time INR fee · Credit consumed when session starts</p>
                    </div>

                    <ul className={styles.featureList}>
                      {CANDIDATE_RETAKE_FEATURES.map((feat) => (
                        <li key={feat} className={styles.featureItem}>
                          <span className={styles.checkIcon} aria-hidden="true">
                            <HrIcon name="check" size={16} strokeWidth={2.3} />
                          </span>
                          <span>{feat}</span>
                        </li>
                      ))}
                    </ul>

                    {user?.role === 'jobseeker' ? (
                      <Link to="/pricing/retake" className={styles.btnSecondary}>
                        Buy retake credit (₹89){' '}
                        <span aria-hidden="true" className={styles.arrow}>
                          →
                        </span>
                      </Link>
                    ) : user?.role === 'employer' ? (
                      <div className={styles.authBlock}>
                        <p className={styles.authHint}>Candidate account required for career retakes.</p>
                        <Link to="/signup" state={{ explicitSignup: true }} className={styles.inlineLink}>
                          Create candidate account <span aria-hidden="true">→</span>
                        </Link>
                      </div>
                    ) : (
                      <div className={styles.authBlock}>
                        <Link
                          to="/login"
                          state={{ explicitLogin: true, from: '/pricing/retake' }}
                          className={styles.btnSecondary}
                        >
                          Sign in to buy retake (₹89){' '}
                          <span aria-hidden="true" className={styles.arrow}>
                            →
                          </span>
                        </Link>
                        <p className={styles.authSub}>
                          <Link to="/signup" state={{ explicitSignup: true }} className={styles.inlineLink}>
                            First time here? Start ₹0 free <span aria-hidden="true">→</span>
                          </Link>
                        </p>
                      </div>
                    )}
                  </article>
                </div>
              ) : (
                <div className={styles.orgGrid}>
                  <article className={`${styles.card} ${styles.cardHighlighted}`}>
                    <div className={styles.cardHeader}>
                      <span className={`${styles.cardBadge} ${styles.cardBadgeBrand}`}>Free to start</span>
                      <h2 className={styles.planName}>Organisation Workspace</h2>
                      <p className={styles.planDesc}>
                        Post roles, invite applicants, and inspect structured JD-first interview evidence with full
                        human decision control.
                      </p>
                    </div>

                    <div className={styles.priceBox}>
                      <div className={styles.priceRow}>
                        <span className={styles.price}>₹0</span>
                        <span className={styles.period}>free to start</span>
                      </div>
                    </div>

                    <ul className={styles.featureList}>
                      {ORG_WORKSPACE_FEATURES.map((feat) => (
                        <li key={feat} className={styles.featureItem}>
                          <span className={styles.checkIcon} aria-hidden="true">
                            <HrIcon name="check" size={16} strokeWidth={2.3} />
                          </span>
                          <span>{feat}</span>
                        </li>
                      ))}
                    </ul>

                    <Link to="/organizations/signup" className={styles.btnPrimary}>
                      Create organisation account{' '}
                      <span aria-hidden="true" className={styles.arrow}>
                        →
                      </span>
                    </Link>
                  </article>

                  <article className={styles.card}>
                    <div className={styles.cardHeader}>
                      <span className={styles.cardBadge}>Guided setup</span>
                      <h2 className={styles.planName}>High-Volume &amp; Guided Onboarding</h2>
                      <p className={styles.planDesc}>
                        For hiring teams running recurring campaigns or seeking a tailored team walkthrough.
                      </p>
                    </div>

                    <div className={styles.priceBox}>
                      <div className={styles.priceRow}>
                        <span className={styles.price}>Custom</span>
                        <span className={styles.period}>by discussion</span>
                      </div>
                    </div>

                    <ul className={styles.featureList}>
                      {ORG_GUIDED_FEATURES.map((feat) => (
                        <li key={feat} className={styles.featureItem}>
                          <span className={styles.checkIcon} aria-hidden="true">
                            <HrIcon name="check" size={16} strokeWidth={2.3} />
                          </span>
                          <span>{feat}</span>
                        </li>
                      ))}
                    </ul>

                    <Link to="/contact?demo=1" className={styles.btnSecondary}>
                      Talk to our team{' '}
                      <span aria-hidden="true" className={styles.arrow}>
                        →
                      </span>
                    </Link>
                  </article>
                </div>
              )}

              <p className={styles.paymentStrip}>
                No recurring subscriptions · HMAC-verified Razorpay INR checkout · Billing support at{' '}
                <a href="mailto:support@hirerighttt.com" className={styles.inlineLink}>
                  support@hirerighttt.com
                </a>
              </p>
            </div>
          </div>
        </section>

        {/* ── Band 3: Full 12-Col Side-by-Side Comparison Matrix ── */}
        <section className={styles.matrixSection} aria-labelledby="matrix-title">
          <div className={styles.mkContainer}>
            <div className={styles.sectionHead}>
              <div>
                <p className={styles.eyebrow}>Side-by-side comparison</p>
                <h2 id="matrix-title" className={styles.sectionTitle}>
                  Everything included at each stage.
                </h2>
              </div>
              <p className={styles.scrollCue}>Scroll horizontally on narrow screens to view all columns →</p>
            </div>

            <div
              ref={matrixReveal.ref}
              {...matrixReveal.revealProps}
              className={`${styles.tableRegion} ${styles.reveal}`}
              role="region"
              aria-label="Full pricing comparison table"
              tabIndex={0}
            >
              <table className={styles.matrixTable}>
                <thead>
                  <tr>
                    <th scope="col">Capability</th>
                    <th scope="col" className={styles.highlightColHead}>
                      Candidate Free (₹0)
                    </th>
                    <th scope="col">Career Retake (₹89)</th>
                    <th scope="col">Organisation Workspace</th>
                  </tr>
                </thead>
                <tbody>
                  {COMPARISON_ROWS.map((row) => (
                    <tr key={row.capability}>
                      <th scope="row">{row.capability}</th>
                      <td className={styles.highlightColCell}>{row.free}</td>
                      <td>{row.retake}</td>
                      <td>{row.org}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        {/* ── Band 4: Dedicated 3×2 Operational & Usage Limits Ledger ── */}
        <section className={styles.limitsSection} aria-labelledby="limits-title">
          <div className={styles.mkContainer}>
            <p className={styles.eyebrow}>Operational &amp; usage limits</p>
            <h2 id="limits-title" className={styles.sectionTitle}>
              Clear platform boundaries up front.
            </h2>

            <ul ref={limitsReveal.ref} {...limitsReveal.revealProps} className={`${styles.limitsGrid} ${styles.reveal}`}>
              {OPERATIONAL_LIMITS.map((item) => (
                <li key={item.label} className={styles.limitCell}>
                  <span className={styles.limitMetric}>{item.metric}</span>
                  <h3 className={styles.limitLabel}>{item.label}</h3>
                  <p className={styles.limitDetail}>{item.detail}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* ── Band 5: Grouped FAQ Accordion (4:8 Non-Sticky Split) ── */}
        <section className={styles.faqSection} aria-labelledby="faq-title">
          <div className={`${styles.mkContainer} ${styles.faqSplit}`}>
            <div className={styles.faqIntro}>
              <p className={styles.eyebrow}>Got questions?</p>
              <h2 id="faq-title" className={styles.sectionTitle}>
                Pricing &amp; billing questions.
              </h2>
              <p className={styles.faqSubtitle}>
                Clear answers about interview eligibility, optional retakes, Razorpay checkout, and employer workflows.
              </p>

              <div className={styles.faqActions}>
                <Link to="/contact?demo=1" className={styles.btnPrimary}>
                  Book a team demo{' '}
                  <span aria-hidden="true" className={styles.arrow}>
                    →
                  </span>
                </Link>
                <Link to="/contact" className={styles.btnSecondary}>
                  Billing &amp; general help
                </Link>
              </div>
            </div>

            <div className={styles.faqList}>
              {FAQS.map((faq, index) => {
                const isOpen = openFaq === index
                return (
                  <div key={faq.q} className={`${styles.faqItem} ${isOpen ? styles.faqOpen : ''}`}>
                    <button
                      type="button"
                      className={styles.faqQuestionBtn}
                      onClick={() => setOpenFaq((prev) => (prev === index ? null : index))}
                      aria-expanded={isOpen}
                      aria-controls={`faq-answer-${index}`}
                    >
                      <span className={styles.faqQuestion}>{faq.q}</span>
                      <span className={`${styles.faqChevron} ${isOpen ? styles.chevronRotated : ''}`} aria-hidden="true">
                        <HrIcon name="plus" size={16} />
                      </span>
                    </button>
                    {isOpen && (
                      <div id={`faq-answer-${index}`} className={styles.faqAnswer}>
                        <p>{faq.a}</p>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        </section>

        {/* ── Band 6: Dark #141638 Enterprise Closing Banner ── */}
        <section className={styles.closing} aria-labelledby="pricing-closing-title">
          <div className={`${styles.mkContainer} ${styles.closingInner}`}>
            <div>
              <h2 id="pricing-closing-title" className={styles.closingTitle}>
                Need a guided walkthrough or high-volume hiring workflow?
              </h2>
              <p className={styles.closingLead}>
                Talk with our team about your recruitment setup, or create a free organisation workspace in minutes.
              </p>
            </div>
            <div className={styles.closingActions}>
              <Link to="/contact?demo=1" className={styles.btnInverse}>
                Talk to our team{' '}
                <span aria-hidden="true" className={styles.arrow}>
                  →
                </span>
              </Link>
              <Link to="/organizations/signup" className={styles.btnGhostDark}>
                Open free workspace
              </Link>
            </div>
          </div>
        </section>
      </main>

      <MarketingFooter />
    </div>
  )
}
