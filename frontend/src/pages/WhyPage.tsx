import { useState, type KeyboardEvent } from 'react'
import { Link } from 'react-router-dom'
import { MarketingFooter } from '../components/MarketingFooter'
import { MarketingNavBar } from '../components/MarketingNavBar'
import { useMarketingReveal } from '../lib/useMarketingReveal'
import styles from './WhyPage.module.css'

type Audience = 'candidate' | 'organization'

const AUDIENCES: readonly { id: Audience; label: string }[] = [
  { id: 'candidate', label: "I'm looking for work" },
  { id: 'organization', label: "I'm hiring" },
]

const DIMENSIONS = ['Where it starts', 'What you get', 'What comes next'] as const

const COMPARE: Record<Audience, { usual: readonly string[]; ours: readonly string[] }> = {
  candidate: {
    usual: [
      'Write a résumé and search listings before knowing which roles fit.',
      'Openings to apply to, with little clarity about what to improve.',
      'Applications disappear into queues without clear feedback.',
    ],
    ours: [
      'Start with a 15-min career interview (₹0) or 20-min invited job interview (₹0) — speak or type with Ava.',
      'An instant 360° Report of strengths, gaps, and matching roles, with a single-person camera check (no facial recognition).',
      'Choose marketplace visibility or stay private — AI assists human reviewers and never auto-rejects.',
    ],
  },
  organization: {
    usual: [
      'Screen CVs manually and repeat basic questions on early calls.',
      'See polished bullet points, with little view of how someone thinks.',
      'Scattered screening notes or rigid keyword filters.',
    ],
    ours: [
      'Invite candidates to a 20-min JD-first interview (always ₹0 for applicants) where they can speak or type with Ava.',
      'Review structured insights, transcripts, and single-person camera context (no facial recognition) beside their résumé.',
      'Ask sharper follow-up questions and shortlist with confidence — AI assists humans and never auto-rejects.',
    ],
  },
}

type Demo = {
  tab: string
  label: string
  title: string
  desc: string
  quote?: string
  chips?: readonly string[]
  linkTo?: string
  linkLabel?: string
}

const DEMOS: readonly Demo[] = [
  {
    tab: 'The conversation',
    label: '01 / First, a conversation',
    title: 'Tell us the bits a CV leaves out.',
    desc: 'Upload your résumé during onboarding, then speak naturally or type by keyboard — tailored to your real background.',
    quote: 'What kind of work makes you feel most like yourself?',
  },
  {
    tab: 'Your 360° view',
    label: '02 / An initial 360° view',
    title: 'See a little more of the picture.',
    desc: 'Explore strengths, possible paths, things to learn, and interview readiness in your 360° Report.',
    chips: ['Strengths', 'Career direction', 'Skill gaps', 'Next steps'],
    linkTo: '/career-view',
    linkLabel: 'Explore sample 360° Report',
  },
  {
    tab: 'What comes next',
    label: '03 / Your next move',
    title: 'Take one useful step.',
    desc: 'Practise an interview, build a skill, or stay private vs. discoverable — AI assists humans and never auto-rejects.',
    chips: ['Learn', 'Practise', 'Explore jobs'],
    linkTo: '/privacy',
    linkLabel: 'Read our privacy pledge',
  },
]

/** Arrow / Home / End navigation across a WAI-ARIA tablist. */
function handleTabKeyDown(
  e: KeyboardEvent<HTMLButtonElement>,
  index: number,
  count: number,
  go: (next: number) => void,
  focusIds: readonly string[],
  allowVertical = false,
) {
  const prevKeys = allowVertical ? ['ArrowLeft', 'ArrowUp'] : ['ArrowLeft']
  const nextKeys = allowVertical ? ['ArrowRight', 'ArrowDown'] : ['ArrowRight']
  let nextIndex: number | null = null

  if (prevKeys.includes(e.key)) {
    nextIndex = (index - 1 + count) % count
  } else if (nextKeys.includes(e.key)) {
    nextIndex = (index + 1) % count
  } else if (e.key === 'Home') {
    nextIndex = 0
  } else if (e.key === 'End') {
    nextIndex = count - 1
  }

  if (nextIndex === null) return
  e.preventDefault()
  go(nextIndex)
  document.getElementById(focusIds[nextIndex])?.focus()
}

function scrollToCompare() {
  const target = document.getElementById('difference')
  if (!target) return
  const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  target.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' })
  target.focus({ preventScroll: true })
}

export function WhyPage() {
  const [audience, setAudience] = useState<Audience>('candidate')
  const [step, setStep] = useState(0)

  const compareReveal = useMarketingReveal<HTMLDivElement>()
  const methodReveal = useMarketingReveal<HTMLDivElement>()

  const rows = COMPARE[audience]
  const demo = DEMOS[step]

  return (
    <div className={`${styles.page} fyn-marketing-page`}>
      <a className={styles.skipLink} href="#top">
        Skip to content
      </a>
      <MarketingNavBar />

      <main id="top" tabIndex={-1} className={styles.main}>
        {/* ── Band 1: Classic Hero + Restored Orbital ? SVG ── */}
        <section className={styles.hero} aria-labelledby="why-hero-title">
          <div className={`${styles.mkContainer} ${styles.heroGrid}`}>
            <div className={styles.heroCopy}>
              <p className={styles.eyebrow}>Why we exist</p>
              <h1 id="why-hero-title" className={styles.heroTitle}>
                Good people are <em className={styles.serif}>easy to miss.</em>
              </h1>
              <p className={styles.heroLead}>
                Someone can be brilliant at the work without a standout résumé, while hiring teams have more
                applicants than hours. In between, real capability gets missed.
              </p>

              <div className={styles.heroActions}>
                <Link to="/signup" state={{ explicitSignup: true }} className={styles.btnPrimary}>
                  Start free interview{' '}
                  <span aria-hidden="true" className={styles.arrow}>
                    →
                  </span>
                </Link>
                <a
                  href="#difference"
                  className={styles.btnSecondary}
                  onClick={(e) => {
                    e.preventDefault()
                    scrollToCompare()
                  }}
                >
                  Compare the journey <span aria-hidden="true">↓</span>
                </a>
              </div>

              <p className={styles.heroBridge}>
                <Link to="/organizations" className={styles.inlineLink}>
                  For hiring teams <span aria-hidden="true">→</span>
                </Link>
              </p>
            </div>

            <div className={styles.heroVisual} aria-hidden="true">
              <svg viewBox="-16 -16 552 522" role="img" aria-hidden="true">
                <circle cx="253" cy="246" r="170" className={styles.pathBase} />
                <circle cx="253" cy="246" r="121" className={styles.pathBase} />
                <path d="M40 394 C124 370 120 183 249 246 S380 142 488 82" className={styles.pathBase} />
                <path d="M50 75 C177 75 180 318 248 246 S361 390 478 419" className={styles.pathBase} />
                <path d="M40 394 C124 370 120 183 249 246 S380 142 488 82" className={styles.pathTravel} />
                <path
                  d="M50 75 C177 75 180 318 248 246 S361 390 478 419"
                  className={`${styles.pathTravel} ${styles.pathTravelReverse}`}
                />
                <circle cx="51" cy="75" r="6" className={`${styles.point} ${styles.pulse} ${styles.delayed}`} />
                <circle cx="482" cy="82" r="6" className={`${styles.point} ${styles.pulse}`} />
                <circle cx="478" cy="419" r="6" className={`${styles.point} ${styles.pulse} ${styles.delayed}`} />
                <circle cx="40" cy="394" r="6" className={`${styles.point} ${styles.pulse}`} />
                <circle cx="249" cy="246" r="14" className={styles.point} />
                <circle cx="249" cy="246" r="24" fill="none" className={styles.ring} />
                <text x="212" y="98" className={styles.artText}>
                  POSSIBILITY
                </text>
                <text x="327" y="362" className={styles.artText}>
                  OPPORTUNITY
                </text>
                <text x="204" y="217" className={styles.artSerif}>
                  ?
                </text>
              </svg>
            </div>
          </div>
        </section>

        {/* ── Band 2: Audience Comparison (#difference) ── */}
        <section className={styles.compare} id="difference" tabIndex={-1} aria-labelledby="compare-title">
          <div className={styles.mkContainer}>
            <div className={styles.sectionHead}>
              <div className={styles.sectionHeadMain}>
                <p className={styles.eyebrow}>FynTalent vs. the usual way</p>
                <h2 id="compare-title" className={styles.sectionTitle}>
                  A CV is useful. <em className={styles.serif}>It isn&apos;t the whole person.</em>
                </h2>
              </div>
              <p className={styles.sectionAside}>
                Job boards list roles and résumés summarise titles, while explaining how you worked gives both sides
                clearer context.
              </p>
            </div>

            <div className={styles.switcher} role="tablist" aria-label="Compare experiences">
              {AUDIENCES.map((a, i) => (
                <button
                  key={a.id}
                  type="button"
                  role="tab"
                  id={`why-aud-${a.id}`}
                  aria-controls="compare-panel"
                  aria-selected={audience === a.id}
                  tabIndex={audience === a.id ? 0 : -1}
                  onClick={() => setAudience(a.id)}
                  onKeyDown={(e) =>
                    handleTabKeyDown(
                      e,
                      i,
                      AUDIENCES.length,
                      (next) => setAudience(AUDIENCES[next].id),
                      AUDIENCES.map((x) => `why-aud-${x.id}`),
                    )
                  }
                >
                  {a.label}
                </button>
              ))}
            </div>

            <div
              ref={compareReveal.ref}
              {...compareReveal.revealProps}
              id="compare-panel"
              className={`${styles.compareTable} ${styles.reveal}`}
              role="tabpanel"
              tabIndex={0}
              aria-labelledby={`why-aud-${audience}`}
              aria-live="polite"
            >
              <div className={`${styles.compareRow} ${styles.tableHead}`}>
                <div className={styles.dimensionHead}>Stage</div>
                <div className={styles.usualHead}>The usual journey</div>
                <div className={styles.oursHead}>With FynTalent</div>
              </div>

              {DIMENSIONS.map((dimension, i) => (
                <div className={styles.compareRow} key={dimension}>
                  <div className={styles.dimension}>
                    <span className={styles.dimBadge}>{dimension}</span>
                  </div>
                  <div className={styles.usualCol}>
                    <span className={styles.mobileColLabel}>The usual journey</span>
                    <p className={styles.colText}>{rows.usual[i]}</p>
                  </div>
                  <div className={styles.oursCol}>
                    <span className={styles.mobileColLabel}>With FynTalent</span>
                    <p className={styles.colText}>{rows.ours[i]}</p>
                  </div>
                </div>
              ))}
            </div>

            <p className={styles.smallprint}>
              A comparison of common journeys, not every hiring tool. FynTalent signals assist human reviewers and
              candidates — AI never auto-rejects or guarantees a job.
            </p>

            <div className={styles.matrixCta}>
              {audience === 'candidate' ? (
                <>
                  <Link to="/signup" state={{ explicitSignup: true }} className={styles.btnPrimary}>
                    Start your free interview{' '}
                    <span aria-hidden="true" className={styles.arrow}>
                      →
                    </span>
                  </Link>
                  <Link to="/pricing" className={styles.btnSecondary}>
                    See transparent pricing
                  </Link>
                </>
              ) : (
                <>
                  <Link to="/organizations/signup" className={styles.btnPrimary}>
                    Create free workspace{' '}
                    <span aria-hidden="true" className={styles.arrow}>
                      →
                    </span>
                  </Link>
                  <Link to="/contact?demo=1" className={styles.btnSecondary}>
                    Book a walkthrough
                  </Link>
                </>
              )}
            </div>
          </div>
        </section>

        {/* ── Band 3: Classic 3-Tab Listening Showcase (#product) ── */}
        <section className={styles.experience} id="product" tabIndex={-1} aria-labelledby="product-title">
          <div className={`${styles.mkContainer} ${styles.experienceGrid}`}>
            <div>
              <p className={styles.eyebrow}>So what do we do differently?</p>
              <h2 id="product-title" className={styles.sectionTitle}>
                We start by <em className={styles.serif}>listening.</em>
              </h2>
              <p className={styles.desc}>
                Fifteen minutes talking about what you&apos;ve done and where you&apos;d like to go — by voice or
                keyboard. Then a clearer view of your strengths, gaps, and what you could try next.
              </p>

              <div className={styles.stepNav} role="tablist" aria-label="See how FynTalent works">
                {DEMOS.map((d, i) => (
                  <button
                    key={d.tab}
                    type="button"
                    role="tab"
                    id={`why-step-${i}`}
                    aria-controls="demo-panel"
                    aria-selected={step === i}
                    tabIndex={step === i ? 0 : -1}
                    onClick={() => setStep(i)}
                    onKeyDown={(e) =>
                      handleTabKeyDown(
                        e,
                        i,
                        DEMOS.length,
                        setStep,
                        DEMOS.map((_, n) => `why-step-${n}`),
                        true,
                      )
                    }
                  >
                    {d.tab}
                  </button>
                ))}
              </div>
            </div>

            <div
              ref={methodReveal.ref}
              {...methodReveal.revealProps}
              className={`${styles.demoPanel} ${styles.reveal}`}
              id="demo-panel"
              role="tabpanel"
              tabIndex={0}
              aria-labelledby={`why-step-${step}`}
              aria-live="polite"
            >
              <div key={step} className={styles.panelBody}>
                <span className={styles.demoTop}>{demo.label}</span>
                <h3 className={styles.demoTitle}>{demo.title}</h3>
                <p className={styles.demoDesc}>{demo.desc}</p>

                <div className={styles.demoContent}>
                  {demo.quote ? <q className={styles.demoQuote}>{demo.quote}</q> : null}

                  {demo.chips ? (
                    <div className={styles.smallDemo}>
                      {demo.chips.map((c) => (
                        <span className={styles.chip} key={c}>
                          {c}
                        </span>
                      ))}
                    </div>
                  ) : null}

                  {demo.linkTo && demo.linkLabel ? (
                    <p className={styles.demoLinkRow}>
                      <Link to={demo.linkTo} className={styles.inlineLink}>
                        {demo.linkLabel} <span aria-hidden="true">→</span>
                      </Link>
                    </p>
                  ) : null}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ── Band 4: Dark #141638 Closing Band ── */}
        <section className={styles.closing} aria-labelledby="why-closing-title">
          <div className={`${styles.mkContainer} ${styles.closingInner}`}>
            <h2 id="why-closing-title" className={styles.closingTitle}>
              The next opportunity deserves <em className={styles.serifOnDark}>a better conversation.</em>
            </h2>
            <div className={styles.ctaGroup}>
              <Link to="/signup" state={{ explicitSignup: true }} className={styles.btnInverse}>
                Start my conversation{' '}
                <span aria-hidden="true" className={styles.arrow}>
                  →
                </span>
              </Link>
              <Link to="/organizations" className={styles.btnGhostDark}>
                I&apos;m hiring{' '}
                <span aria-hidden="true" className={styles.arrow}>
                  →
                </span>
              </Link>
            </div>
          </div>
        </section>
      </main>

      <MarketingFooter />
    </div>
  )
}
