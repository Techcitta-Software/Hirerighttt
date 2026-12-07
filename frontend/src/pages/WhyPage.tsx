import { useState, type KeyboardEvent } from 'react'
import { Link } from 'react-router-dom'
import { HrIcon, type HrIconName } from '../components/HrIcon'
import { MarketingFooter } from '../components/MarketingFooter'
import { MarketingNavBar } from '../components/MarketingNavBar'
import { useMarketingReveal } from '../lib/useMarketingReveal'
import styles from './WhyPage.module.css'

type Audience = 'candidate' | 'organization'

const AUDIENCES: readonly { id: Audience; label: string }[] = [
  { id: 'candidate', label: "I'm looking for work" },
  { id: 'organization', label: "I'm hiring" },
]

const DIMENSIONS = ['Where it starts', 'Signal captured', 'Flexibility & fairness', 'Who holds control'] as const

const COMPARE: Record<Audience, { usual: readonly string[]; ours: readonly string[] }> = {
  candidate: {
    usual: [
      'Write a résumé and search listings before knowing which roles fit your work.',
      'Job titles and keyword filters that leave out how you actually solved real problems.',
      'Rigid phone screens or one-way prompts with no option to switch format.',
      'Applications disappear into black-box queues with little clarity on what to improve.',
    ],
    ours: [
      'Upload your résumé (PDF, DOCX, or TXT up to 2 MB) or begin straight away — ₹0 first career interview and ₹0 for employer-invited interviews.',
      'Résumé-grounded follow-ups with Ava turn projects into structured evidence across strengths, skills, and role fit.',
      'Speak naturally or switch to the keyboard anytime, with a lightweight single-person camera check (no biometric facial ID).',
      'Get an instant 360° Career Report and choose whether your profile appears in the talent marketplace or stays private.',
    ],
  },
  organization: {
    usual: [
      'Screen large piles of CVs manually and repeat basic background questions on early calls.',
      'Polished bullet formatting on paper, with little visibility into how a candidate thinks.',
      'Ad-hoc screening notes that vary between interviewers and schedules.',
      'Automated keyword rejection tools or scattered tracking spreadsheets.',
    ],
    ours: [
      'Create a free workspace, post a job description (30–20,000 chars), share your /apply link, and invite up to 50 candidates a day.',
      'Applicants take a 20-minute JD-first interview (80% JD depth, 20% career alignment) producing transcripts, recordings, and advisory signals.',
      'Consistent structure across applicants — always ₹0 for invited candidates — with 65% interview / 35% ATS composite views and employer-only proctor timelines.',
      'Human reviewers always decide. AI never auto-rejects — shortlist with undo, run Boolean search, or export CSV and up to 25 résumés in a ZIP.',
    ],
  },
}

type Demo = {
  tab: string
  label: string
  title: string
  desc: string
  quote?: string
  note?: string
  chips?: readonly string[]
  linkTo?: string
  linkLabel?: string
}

const DEMOS: readonly Demo[] = [
  {
    tab: '01 Listening behind the CV',
    label: '01 / First, a conversation',
    title: 'Tell us the parts a CV leaves out.',
    desc: 'No memorised scripts. Ava — guided by one of two consistent session voices and portraits, Ananya or Arjun — adapts follow-up questions to your work by voice or keyboard.',
    quote: 'What kind of work makes you feel most proud of how you solved it?',
    note: '15-minute career interview (or 20-minute JD-first interview when invited by a hiring team).',
  },
  {
    tab: '02 Balanced 360° insights',
    label: '02 / Balanced 360° insights',
    title: 'See a clearer picture of your fit.',
    desc: 'Turn your answers into structured insights highlighting roles that fit, core strengths, growth areas, and coaching notes you can revisit anytime.',
    chips: ['Roles that fit', 'Core strengths', 'Growth areas', 'Coach notes'],
    linkTo: '/career-view',
    linkLabel: 'Explore sample 360° Report',
  },
  {
    tab: '03 Human-guided next steps',
    label: '03 / Human-guided next steps',
    title: 'Take one practical step forward.',
    desc: 'Use your report to focus what to work on next, keep your profile private or discoverable, and step into interviews with real context.',
    chips: ['Revisit 360° Report', 'Marketplace or private', 'Human-led decisions'],
    note: 'AI provides structured advisory signals only — candidates control visibility, and human teams make every hiring choice.',
  },
]

const GOVERNANCE_ITEMS: readonly { icon: HrIconName; title: string; text: string }[] = [
  {
    icon: 'shield-check',
    title: 'Advisory AI, human decisions',
    text: 'HireRighttt never auto-rejects applicants. AI organises transcripts and structured summaries so people can make fairer, better-informed hiring decisions.',
  },
  {
    icon: 'eye',
    title: 'Single-person camera check',
    text: 'Presence checks verify one person is in view and facing the screen during interviews. No biometric facial recognition is used to identify who you are.',
  },
  {
    icon: 'lock',
    title: 'Essential cookies & 730-day audit logs',
    text: 'Sessions begin only after consent, candidates choose marketplace or private visibility anytime, and employer actions carry 730-day audit log retention.',
  },
]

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
  const governanceReveal = useMarketingReveal<HTMLUListElement>()

  const rows = COMPARE[audience]
  const demo = DEMOS[step]

  return (
    <div className={styles.page}>
      <a className={styles.skipLink} href="#top">
        Skip to content
      </a>
      <MarketingNavBar />

      <main id="top" tabIndex={-1} className={styles.main}>
        {/* ── Band 1: Unclipped Evidence Hero (6:6 Split on --ds-surface-wash) ── */}
        <section className={styles.hero} aria-labelledby="why-hero-title">
          <div className={`${styles.mkContainer} ${styles.heroGrid}`}>
            <div className={styles.heroCopy}>
              <p className={styles.eyebrow}>Why HireRighttt</p>
              <h1 id="why-hero-title" className={styles.heroTitle}>
                Good people are <em className={styles.serif}>easy to miss.</em>
              </h1>
              <p className={styles.heroLead}>
                Someone can be brilliant at the work without writing a standout résumé. A hiring team can have more
                applications than hours. Somewhere between the two, real capability gets overlooked.
              </p>

              <div className={styles.heroActions}>
                <Link to="/signup" state={{ explicitSignup: true }} className={styles.btnPrimary}>
                  Start free interview{' '}
                  <span aria-hidden="true" className={styles.arrow}>
                    →
                  </span>
                </Link>
                <button type="button" className={styles.btnSecondary} onClick={scrollToCompare}>
                  Compare the journey <span aria-hidden="true">↓</span>
                </button>
              </div>

              <p className={styles.heroBridge}>
                <Link to="/organizations" className={styles.inlineLink}>
                  For hiring teams <span aria-hidden="true">→</span>
                </Link>
              </p>
            </div>

            <figure className={styles.heroFigure} aria-labelledby="why-contrast-caption">
              <div className={styles.contrastStack}>
                <div className={styles.cvBulletCard}>
                  <span className={styles.contrastLabel}>Static résumé bullet</span>
                  <p className={styles.cvQuote}>&ldquo;Worked on reporting dashboards and internal tools.&rdquo;</p>
                </div>

                <div className={styles.contrastConnector}>
                  <span className={styles.contrastLine} aria-hidden="true" />
                  <span className={styles.contrastBadge}>Ava asks &ldquo;How?&rdquo;</span>
                  <span className={styles.contrastLine} aria-hidden="true" />
                </div>

                <div className={styles.evidenceCard}>
                  <span className={styles.evidenceLabel}>Conversational evidence</span>
                  <p className={styles.evidenceQuote}>
                    &ldquo;I met both teams separately, aligned on one KPI definition, and built dual views.&rdquo;
                  </p>
                  <div className={styles.evidenceChips}>
                    <span className={styles.evidenceChip}>Problem solving</span>
                    <span className={styles.evidenceChip}>Ownership</span>
                    <span className={`${styles.evidenceChip} ${styles.evidenceChipMuted}`}>Advisory only</span>
                  </div>
                </div>
              </div>

              <figcaption id="why-contrast-caption" className={styles.caption}>
                Illustrative example — HireRighttt assists human reviewers.
              </figcaption>
            </figure>
          </div>
        </section>

        {/* ── Band 2: Audience Comparison Matrix (#difference) ── */}
        <section className={styles.compare} id="difference" tabIndex={-1} aria-labelledby="compare-title">
          <div className={styles.mkContainer}>
            <div className={styles.sectionHead}>
              <div className={styles.sectionHeadMain}>
                <p className={styles.eyebrow}>HireRighttt vs. the usual way</p>
                <h2 id="compare-title" className={styles.sectionTitle}>
                  A CV is useful. <em className={styles.serif}>It isn&apos;t the whole person.</em>
                </h2>
              </div>
              <p className={styles.sectionAside}>
                Job boards help people find listings. Résumés summarise past titles. Explaining how you actually worked
                gives both sides clearer context.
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
                <div className={styles.oursHead}>With HireRighttt</div>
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
                    <span className={styles.mobileColLabel}>With HireRighttt</span>
                    <p className={styles.colText}>{rows.ours[i]}</p>
                  </div>
                </div>
              ))}
            </div>

            <p className={styles.smallprint}>
              A comparison of common journeys, not every hiring tool. HireRighttt signals are advisory guidance for
              candidates and human reviewers — never automated rejection or a guarantee of a job.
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
                  <Link to="/pricing?tab=organizations" className={styles.inlineLink}>
                    See hiring plans <span aria-hidden="true">→</span>
                  </Link>
                </>
              )}
            </div>
          </div>
        </section>

        {/* ── Band 3: Interactive 3-Step Method Workbench (#product) ── */}
        <section className={styles.experience} id="product" tabIndex={-1} aria-labelledby="product-title">
          <div className={`${styles.mkContainer} ${styles.experienceGrid}`}>
            <div>
              <p className={styles.eyebrow}>How we listen</p>
              <h2 id="product-title" className={styles.sectionTitle}>
                We start by <em className={styles.serif}>listening.</em>
              </h2>
              <p className={styles.desc}>
                Fifteen minutes talking through what you have built and where you want to go next — followed by clear,
                structured insight you can review anytime.
              </p>

              <div className={styles.stepNav} role="tablist" aria-label="See how HireRighttt works">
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
              <p className={styles.workbenchFoot}>
                <Link to="/career-view" className={styles.inlineLink}>
                  Explore sample 360° Report <span aria-hidden="true">→</span>
                </Link>
              </p>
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

                  {demo.note ? <p className={styles.demoNote}>{demo.note}</p> : null}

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

        {/* ── Band 4: Ethical AI & Governance Strip ── */}
        <section className={styles.governance} aria-labelledby="governance-title">
          <div className={styles.mkContainer}>
            <div className={styles.sectionHead}>
              <div className={styles.sectionHeadMain}>
                <p className={styles.eyebrow}>Governance &amp; trust</p>
                <h2 id="governance-title" className={styles.sectionTitle}>
                  Built to stay transparent, verifiable, and human-led.
                </h2>
              </div>
              <p className={styles.sectionAside}>
                Clear rules on consent, privacy, and how signals are used.{' '}
                <Link to="/privacy" className={styles.inlineLink}>
                  Read our Privacy Policy <span aria-hidden="true">→</span>
                </Link>
              </p>
            </div>

            <ul ref={governanceReveal.ref} {...governanceReveal.revealProps} className={`${styles.govGrid} ${styles.reveal}`}>
              {GOVERNANCE_ITEMS.map((item) => (
                <li key={item.title} className={styles.govCard}>
                  <span className={styles.govIcon} aria-hidden="true">
                    <HrIcon name={item.icon} size={20} strokeWidth={1.85} />
                  </span>
                  <h3 className={styles.govTitle}>{item.title}</h3>
                  <p className={styles.govText}>{item.text}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* ── Band 5: Dark #141638 Closing Band ── */}
        <section className={styles.closing} aria-labelledby="why-closing-title">
          <div className={`${styles.mkContainer} ${styles.closingInner}`}>
            <h2 id="why-closing-title" className={styles.closingTitle}>
              The next opportunity deserves <em className={styles.serifOnDark}>a better conversation.</em>
            </h2>
            <div className={styles.ctaGroup}>
              <Link to="/signup" state={{ explicitSignup: true }} className={styles.btnInverse}>
                Start free interview{' '}
                <span aria-hidden="true" className={styles.arrow}>
                  →
                </span>
              </Link>
              <Link to="/organizations" className={styles.btnGhostDark}>
                Explore Organisations <span aria-hidden="true">→</span>
              </Link>
            </div>
          </div>
        </section>
      </main>

      <MarketingFooter />
    </div>
  )
}
