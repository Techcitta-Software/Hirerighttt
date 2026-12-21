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
  'PDF, DOCX, or TXT résumé upload (up to 2 MB)',
  'First 15-minute career interview with Ava (voice or keyboard)',
  'Instant 360° Career Scorecard and PDF export',
  'Unlimited ₹0 employer-invited interviews',
  'Private or marketplace visibility control & data export',
] as const

const CANDIDATE_RETAKE_FEATURES = [
  'One additional 15-minute career interview',
  'Updated 360° Scorecard and role matches',
  'Single-person camera check (no biometric facial ID)',
  'Razorpay INR checkout (UPI, cards, NetBanking)',
  'Technical help at support@fyntalent.com',
] as const

const ORG_WORKSPACE_FEATURES = [
  'JD input (30–20,000 chars or PDF/DOCX) + /apply/:code link',
  'Up to 50 email invites/day with open or scheduled windows',
  '20-minute JD-first AI interviews (always ₹0 for applicants)',
  '65% interview / 35% ATS composite ranking, transcripts & recordings',
  'Employer-only VideoProctorTimeline markers for human review',
  'Boolean search, shortlist undo, CSV & 25-résumé ZIP export',
] as const

const ORG_GUIDED_FEATURES = [
  'Live walkthrough matched to your hiring workflow',
  'Setup guidance on JDs, invite windows, and review governance',
  'Direct onboarding discussion for recurring or high-volume hiring',
] as const

const COMPARISON_ROWS: readonly {
  capability: string
  free: string
  retake: string
  org: string
}[] = [
    {
      capability: 'Résumé & JD input',
      free: 'PDF, DOCX, or TXT (up to 2 MB)',
      retake: 'Saved or updated résumé (up to 2 MB)',
      org: 'JD (30–20,000 chars / file) + /apply/:code',
    },
    {
      capability: 'Career interview (15 min)',
      free: 'First session included (₹0)',
      retake: '1 session per ₹89 credit',
      org: 'Not applicable (employer runs role interviews)',
    },
    {
      capability: 'Job interview (20 min, 80/20)',
      free: 'Always ₹0 when invited',
      retake: 'Always ₹0 when invited',
      org: '9 scored + 1 closing turn (80% JD / 20% career)',
    },
    {
      capability: 'Scorecard & ranking',
      free: '360° Scorecard & PDF export',
      retake: 'Updated 360° Scorecard',
      org: '65% interview / 35% ATS + transcripts & video',
    },
    {
      capability: 'Voice or keyboard',
      free: 'Voice or keyboard anytime',
      retake: 'Voice or keyboard anytime',
      org: 'Supported for all applicants',
    },
    {
      capability: 'Integrity markers',
      free: 'Single-person camera check (no biometric facial ID)',
      retake: 'Single-person camera check (no biometric facial ID)',
      org: 'Employer-only VideoProctorTimeline (advisory only)',
    },
    {
      capability: 'Search & exports',
      free: 'Download report & data anytime',
      retake: 'Download updated report',
      org: 'Boolean search, shortlist undo, CSV & 25-ZIP export',
    },
    {
      capability: 'Billing',
      free: 'Free · No subscription',
      retake: 'One-time INR via Razorpay · Used on start',
      org: 'Free workspace · Walkthroughs via Contact',
    },
  ]

const OPERATIONAL_LIMITS = [
  {
    metric: '1',
    label: 'Free career interview per email',
    detail: 'Includes first 15-min Ava session and 360° Report.',
  },
  {
    metric: '₹89',
    label: 'Optional career retake',
    detail: 'One-time Razorpay INR checkout, used when session starts.',
  },
  {
    metric: '₹0',
    label: 'Employer job interviews',
    detail: 'Always free for applicants invited via /apply/:code or email.',
  },
  {
    metric: '2 MB',
    label: 'Résumé upload limit',
    detail: 'PDF, DOCX, and TXT files up to 2 MB.',
  },
  {
    metric: '50 / 25',
    label: 'Daily invites & ZIP cap',
    detail: 'Up to 50 email invites/day and 25 résumés per ZIP export.',
  },
  {
    metric: '730 days',
    label: 'Audit log retention',
    detail: 'Shortlisting and review logs retained for 730 days.',
  },
] as const

const FAQS = [
  {
    q: 'Why ₹89 only for optional career retakes?',
    a: 'Your account, résumé upload (up to 2 MB), first 15-minute career interview, and 360° Report are ₹0, and employer-invited job interviews are always ₹0. The ₹89 fee applies only if you choose another career retake.',
  },
  {
    q: 'When is a ₹89 retake credit used?',
    a: 'Only when your new interview session starts. There are no recurring subscriptions or auto-renewals.',
  },
  {
    q: 'What if a technical issue disrupts a paid retake?',
    a: 'Use our Contact page or email support@fyntalent.com with your session details so our team can assist.',
  },
  {
    q: 'What payment methods are supported?',
    a: 'HMAC-verified Razorpay checkout in INR supporting UPI, debit/credit cards, and NetBanking.',
  },
  {
    q: 'Are employer-invited job interviews always free?',
    a: 'Yes. Every 20-minute JD-first interview from an organisation invite is ₹0 for candidates.',
  },
  {
    q: 'How do hiring teams start or discuss higher volume?',
    a: 'Open a free workspace, post a JD (30–20,000 chars), and invite up to 50 candidates a day. Book a walkthrough via Contact anytime.',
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
    <div className={`${styles.page} fyn-marketing-page`}>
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
              Your first 15-minute career interview and 360° Report are ₹0 — employer job interviews are always ₹0.
              Hiring workspaces also start free.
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
                        Post jobs, invite applicants, and inspect JD-first interview evidence with full human control.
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
                <a href="mailto:support@fyntalent.com" className={styles.inlineLink}>
                  support@fyntalent.com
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
                      <td className={styles.highlightColCell} data-tier="Candidate Free (₹0)">
                        {row.free}
                      </td>
                      <td data-tier="Career Retake (₹89)">{row.retake}</td>
                      <td data-tier="Organisation Workspace">{row.org}</td>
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
                Answers on interview eligibility, ₹89 retakes, Razorpay checkout, and hiring teams.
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
