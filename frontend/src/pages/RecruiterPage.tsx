import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Link } from 'react-router-dom'
import { HrIcon, type HrIconName } from '../components/HrIcon'
import { MarketingFooter } from '../components/MarketingFooter'
import { MarketingNavBar } from '../components/MarketingNavBar'
import { useMarketingReveal } from '../lib/useMarketingReveal'
import styles from './RecruiterPage.module.css'

type RoleKey = 'engineer' | 'analyst' | 'marketing'
type StepKey = 'resume' | 'conversation' | 'review'

function clampReviewMinutes(reviewMinutes: number, currentMinutes: number): number {
  return Math.min(Math.max(3, reviewMinutes), Math.max(3, currentMinutes))
}

const CASES: Record<
  RoleKey,
  { name: string; resume: string; intro: string; question: string; answer: string; evidence: string; followup: string; cue: string }
> = {
  engineer: {
    name: 'Software engineer',
    resume: 'Built internal APIs and fixed production issues.',
    intro: 'A résumé tells you the work happened. It doesn’t tell you what the candidate checked when a service failed.',
    question: '“Tell me about a production issue you had to troubleshoot. Where did you start?”',
    answer: '“I reproduced the error, compared logs across services, and found a retry loop. I tested the fix before we deployed it.”',
    evidence: 'The applicant describes a clear sequence: reproduce, investigate, test. That gives the hiring team a concrete debugging story to explore.',
    followup: '“What alternatives did you rule out before changing the retry logic?”',
    cue: 'Problem solving · Debugging · Ownership',
  },
  analyst: {
    name: 'Business analyst',
    resume: 'Worked on reporting, dashboards, and stakeholder requirements.',
    intro: 'A résumé lists tools and projects. The useful part is how someone chose what mattered when teams disagreed.',
    question: '“Tell me about a time two teams wanted different things from the same report.”',
    answer: '“I met them separately, found the metric they disagreed on, then proposed one definition with separate views for each team.”',
    evidence: 'The applicant explains clarifying conflicting requirements and building a practical compromise.',
    followup: '“How did you verify that the final report answered both teams’ questions?”',
    cue: 'Requirements · Communication · Reasoning',
  },
  marketing: {
    name: 'Marketing lead',
    resume: 'Led campaigns across paid, social, and email channels.',
    intro: 'A list of campaigns doesn’t show how someone reacts when early results move in the wrong direction.',
    question: '“Tell me about a campaign that wasn’t working. What did you do first?”',
    answer: '“I reviewed results by audience segment. One message wasn’t landing, so we changed the creative and tested again.”',
    evidence: 'The applicant shows how they used segmented data to adjust a decision rather than waiting out a weak run.',
    followup: '“What told you the change had worked rather than being normal weekly variation?”',
    cue: 'Measurement · Judgement · Iteration',
  },
}

const ROLES: readonly RoleKey[] = ['engineer', 'analyst', 'marketing']

const STEPS: readonly { key: StepKey; label: string; helper: (c: (typeof CASES)[RoleKey]) => string }[] = [
  { key: 'resume', label: '01 / The résumé', helper: () => 'Next: the follow-up question behind the bullet point →' },
  { key: 'conversation', label: '02 / The conversation', helper: () => 'Next: what your team can take into the live interview →' },
  { key: 'review', label: '03 / The review', helper: (c) => `Areas to explore: ${c.cue}. Your team makes every hiring decision.` },
]

const FILM: readonly [string, string][] = [
  ['01 / What the résumé says', '“Built and maintained internal APIs.”'],
  ['02 / What Ava asks', '“What did you check first when one failed?”'],
  ['03 / What the team learns', 'A specific debugging story and a clearer next probe.'],
]

const WORKFLOW_STEPS = [
  {
    n: '01',
    t: 'Post your JD',
    d: 'Add role details (30–20,000 chars or upload a JD PDF/DOCX) and publish a shareable /apply/:code link.',
  },
  {
    n: '02',
    t: 'Invite at scale',
    d: 'Send up to 50 email invites/day with open windows (1–30 days) or scheduled slots (24h/2h reminders; 3 self-reschedules). Always ₹0 for applicants.',
  },
  {
    n: '03',
    t: '20-min JD interview',
    d: 'Applicants complete 9 scored questions plus 1 closing turn (10 turns; 80% JD depth / 20% career alignment) by voice or keyboard.',
  },
  {
    n: '04',
    t: 'Review & shortlist',
    d: 'Inspect recordings, transcripts, ATS fit, and employer integrity markers, then make your own call.',
  },
] as const

const PROCTOR_MARKERS = [
  { pos: '21%', time: '04:12', label: 'Looking away' },
  { pos: '55%', time: '11:05', label: 'Tab left' },
  { pos: '83%', time: '16:40', label: 'No face' },
] as const

const CAPABILITIES: readonly { icon: HrIconName; title: string; text: string }[] = [
  {
    icon: 'chart',
    title: 'Balanced 65/35 ranking',
    text: 'Combines 65% interview depth with 35% ATS fit (70% skill match / 30% JD overlap) alongside transcripts, S3 recordings, and employer-only review markers.',
  },
  {
    icon: 'search',
    title: 'Boolean filtering & undo shortlist',
    text: 'Filter applicants with Boolean search across résumés and interview skills, shortlist or reject with instant undo, and retain 730-day audit logs.',
  },
  {
    icon: 'download',
    title: 'CSV & 25-résumé ZIP exports',
    text: 'Export structured candidate scorecards as CSV or bundle up to 25 applicant résumés into a ZIP whenever your team reviews offline.',
  },
]

/**
 * Hero preview cycling calmly every 4s. Pauses automatically when reduced motion is active,
 * the card scrolls off-screen, or the browser tab is hidden.
 */
function HeroFilm() {
  const ref = useRef<HTMLDivElement>(null)
  const [playing, setPlaying] = useState(
    () => !(typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches),
  )
  const [frame, setFrame] = useState(0)
  const [onScreen, setOnScreen] = useState(true)
  const [tabVisible, setTabVisible] = useState(() => typeof document === 'undefined' || !document.hidden)

  useEffect(() => {
    const el = ref.current
    if (!el || typeof IntersectionObserver !== 'function') return
    const io = new IntersectionObserver(([entry]) => setOnScreen(entry.isIntersecting))
    io.observe(el)
    return () => io.disconnect()
  }, [])

  useEffect(() => {
    const onVisibility = () => setTabVisible(!document.hidden)
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [])

  const running = playing && onScreen && tabVisible
  useEffect(() => {
    if (!running) return
    const id = window.setInterval(() => setFrame((f) => (f + 1) % FILM.length), 4000)
    return () => window.clearInterval(id)
  }, [running])

  return (
    <div
      ref={ref}
      role="region"
      aria-label="Preview of how a structured conversation adds context to a résumé"
      className={styles.film}
    >
      <div className={styles.filmTop}>
        <span className={styles.filmBrand}>HireRighttt · Employer preview</span>
        <span className={styles.filmSampleTag}>Illustrative</span>
      </div>

      <div className={styles.filmStrip}>
        <span className={styles.filmChip}>65% Interview · 35% ATS</span>
        <span className={styles.filmChip}>Proctor timeline · Employer review only</span>
      </div>

      <div className={styles.filmBody}>
        <span className={styles.filmKicker}>{FILM[frame][0]}</span>
        <p className={styles.filmQuote} key={frame} aria-live="off">
          {FILM[frame][1]}
        </p>
        <div className={styles.filmProgress} aria-hidden="true">
          <span key={`${frame}-${running}`} data-paused={!running} />
        </div>
      </div>

      <div className={styles.filmControls}>
        <span>Structured context before your first call</span>
        <button
          type="button"
          className={styles.filmToggle}
          onClick={() => setPlaying((p) => !p)}
          aria-pressed={!playing}
          aria-label={playing ? 'Pause motion' : 'Play motion'}
        >
          {playing ? 'Pause motion ‖' : 'Play motion ▶'}
        </button>
      </div>
    </div>
  )
}

export function RecruiterPage() {
  const [role, setRole] = useState<RoleKey>('engineer')
  const [step, setStep] = useState<StepKey>('resume')
  const [count, setCount] = useState(60)
  const [before, setBefore] = useState(30)
  const [after, setAfter] = useState(8)

  const consoleReveal = useMarketingReveal<HTMLDivElement>()
  const workflowReveal = useMarketingReveal<HTMLOListElement>()
  const evidenceReveal = useMarketingReveal<HTMLElement>()
  const estimateReveal = useMarketingReveal<HTMLDivElement>()

  const c = CASES[role]
  const hours = Math.max(0, (count * (before - after)) / 60)

  function handleBeforeChange(nextBefore: number) {
    setBefore(nextBefore)
    setAfter((prevAfter) => clampReviewMinutes(prevAfter, nextBefore))
  }

  function handleAfterChange(nextAfter: number) {
    setAfter(clampReviewMinutes(nextAfter, before))
  }

  function handleStepKeys(e: KeyboardEvent<HTMLButtonElement>, i: number) {
    let next: number | null = null
    if (e.key === 'ArrowRight') next = (i + 1) % STEPS.length
    else if (e.key === 'ArrowLeft') next = (i - 1 + STEPS.length) % STEPS.length
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = STEPS.length - 1
    if (next === null) return

    e.preventDefault()
    const targetKey = STEPS[next].key
    setStep(targetKey)
    document.getElementById(`org-step-${targetKey}`)?.focus()
  }

  const currentStep = STEPS.find((s) => s.key === step) ?? STEPS[0]

  return (
    <div className={styles.page}>
      <a className={styles.skipLink} href="#top">
        Skip to content
      </a>
      <MarketingNavBar />

      <main id="top" tabIndex={-1} className={styles.main}>
        {/* ── Band 1: Unclipped Split Hero (6:6 on --ds-surface-wash) ── */}
        <section className={styles.hero} aria-labelledby="recruiter-hero-title">
          <div className={`${styles.mkContainer} ${styles.heroGrid}`}>
            <div className={styles.heroCopy}>
              <p className={styles.eyebrow}>For hiring teams</p>
              <h1 id="recruiter-hero-title" className={styles.heroTitle}>
                A résumé can’t answer your <em className={styles.italic}>follow-up question.</em>
              </h1>
              <p className={styles.heroLead}>
                Ava runs 20-minute job-description-first interviews — led by consistent voices and portraits (Ananya or
                Arjun) — so your team hears how candidates actually reason before deciding who to meet.
              </p>

              <div className={styles.heroActions}>
                <Link to="/organizations/signup" className={styles.btnPrimary}>
                  Create organisation account{' '}
                  <span aria-hidden="true" className={styles.arrow}>
                    →
                  </span>
                </Link>
                <Link to="/contact?demo=1" className={styles.btnSecondary}>
                  Book a walkthrough
                </Link>
              </div>

              <p className={styles.heroPricing}>
                <Link to="/pricing?tab=organizations" className={styles.inlineLink}>
                  See pricing &amp; limits <span aria-hidden="true">→</span>
                </Link>
              </p>

              <p className={styles.heroFacts}>
                <span>20-min JD interviews</span>
                <span aria-hidden="true">·</span>
                <span>Always ₹0 for applicants</span>
                <span aria-hidden="true">·</span>
                <span>Human decisions</span>
              </p>
            </div>

            <HeroFilm />
          </div>
        </section>

        {/* ── Band 2: Dark #141638 Interactive 3-Role × 3-Step Console (#experience) ── */}
        <section className={styles.story} id="experience" tabIndex={-1} aria-labelledby="experience-title">
          <div className={styles.mkContainer}>
            <div className={styles.storyTop}>
              <div>
                <p className={`${styles.eyebrow} ${styles.eyebrowLight}`}>A closer look</p>
                <h2 id="experience-title" className={styles.storyTitle}>
                  The résumé tells you <em className={styles.italicLight}>what.</em> Not always{' '}
                  <em className={styles.italicLight}>how.</em>
                </h2>
              </div>
              <p className={styles.storyAside}>
                Someone writes “led a project.” Another writes “strong problem solving.” Pick a role to follow one
                bullet from résumé claim to Ava’s follow-up and your team’s review.
              </p>
            </div>

            <div
              ref={consoleReveal.ref}
              {...consoleReveal.revealProps}
              className={`${styles.demo} ${styles.reveal}`}
              aria-label="Interactive example of how candidate interviews add context"
            >
              <div className={styles.demoSide}>
                <p className={styles.hint}>Choose an example role</p>
                <div className={styles.roleGroup} role="group" aria-label="Choose an example role">
                  {ROLES.map((r) => (
                    <button
                      key={r}
                      type="button"
                      className={styles.roleChoice}
                      aria-pressed={role === r}
                      onClick={() => setRole(r)}
                    >
                      {CASES[r].name}
                    </button>
                  ))}
                </div>
                <p className={styles.demoMini}>
                  Illustrative sample only. AI insights support human reviewers and never make automated hiring
                  decisions.
                </p>
              </div>

              <div className={styles.demoMain}>
                <div className={styles.demoTopline}>
                  <span>{c.name} · Sample review</span>
                  <span className={styles.samplePillDark}>Illustrative sample</span>
                </div>

                <div className={styles.demoSwitch} role="tablist" aria-label="Inspect candidate review stage">
                  {STEPS.map((s, i) => (
                    <button
                      key={s.key}
                      type="button"
                      role="tab"
                      id={`org-step-${s.key}`}
                      aria-controls="org-demo-panel"
                      aria-selected={step === s.key}
                      tabIndex={step === s.key ? 0 : -1}
                      onClick={() => setStep(s.key)}
                      onKeyDown={(e) => handleStepKeys(e, i)}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>

                <div
                  id="org-demo-panel"
                  className={styles.demoContent}
                  key={`${role}-${step}`}
                  role="tabpanel"
                  tabIndex={0}
                  aria-labelledby={`org-step-${step}`}
                  aria-live="polite"
                >
                  {step === 'resume' && (
                    <>
                      <h3 className={styles.demoPanelTitle}>{c.resume}</h3>
                      <p className={styles.demoPanelCopy}>{c.intro}</p>
                      <div className={styles.paper}>
                        <span className={`${styles.badge} ${styles.badgeResume}`}>Résumé claim</span>
                        <span>{c.resume}</span>
                      </div>
                    </>
                  )}
                  {step === 'conversation' && (
                    <>
                      <h3 className={styles.demoPanelTitle}>&ldquo;The follow-up is where the details appear.&rdquo;</h3>
                      <div className={`${styles.paper} ${styles.paperQuestion}`}>
                        <span className={`${styles.badge} ${styles.badgeQuestion}`}>Ava asks</span>
                        <span>{c.question}</span>
                      </div>
                      <div className={`${styles.paper} ${styles.paperAnswer}`}>
                        <span className={`${styles.badge} ${styles.badgeAnswer}`}>Applicant</span>
                        <span>{c.answer}</span>
                      </div>
                    </>
                  )}
                  {step === 'review' && (
                    <>
                      <h3 className={styles.demoPanelTitle}>Now your team has concrete questions to explore.</h3>
                      <div className={`${styles.paper} ${styles.paperEvidence}`}>
                        <span className={`${styles.badge} ${styles.badgeEvidence}`}>Evaluation evidence</span>
                        <span>{c.evidence}</span>
                      </div>
                      <div className={`${styles.paper} ${styles.paperFollowup}`}>
                        <span className={`${styles.badge} ${styles.badgeFollowup}`}>Recommended probe</span>
                        <span>{c.followup}</span>
                      </div>
                    </>
                  )}
                </div>

                <p className={styles.demoEnd}>{currentStep.helper(c)}</p>
              </div>
            </div>
          </div>
        </section>

        {/* ── Band 3: 4-Stage Verified Hiring Workflow Rail ── */}
        <section className={styles.workflow} aria-labelledby="workflow-title">
          <div className={styles.mkContainer}>
            <div className={styles.sectionHead}>
              <div className={styles.sectionHeadMain}>
                <p className={styles.eyebrow}>The workflow</p>
                <h2 id="workflow-title" className={styles.sectionTitle}>
                  Four steps from job post <em className={styles.italic}>to shortlist.</em>
                </h2>
              </div>
              <p className={styles.sectionAside}>
                Keep your own hiring bar and final decisions. HireRighttt adds structured depth between application and
                your live interview.
              </p>
            </div>

            <ol ref={workflowReveal.ref} {...workflowReveal.revealProps} className={`${styles.process} ${styles.reveal}`}>
              {WORKFLOW_STEPS.map((item) => (
                <li key={item.n} className={styles.processItem}>
                  <span className={styles.bullet} aria-hidden="true">
                    {item.n}
                  </span>
                  <h3 className={styles.processTitle}>{item.t}</h3>
                  <p className={styles.processDesc}>{item.d}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* ── Band 4: Evidence, Integrity & Team Controls (5:7 Split) ── */}
        <section className={styles.evidenceSection} aria-labelledby="evidence-title">
          <div className={`${styles.mkContainer} ${styles.evidenceGrid}`}>
            <figure
              ref={evidenceReveal.ref}
              {...evidenceReveal.revealProps}
              className={`${styles.evidenceFigure} ${styles.reveal}`}
              aria-labelledby="org-evidence-caption"
            >
              <div className={styles.evidenceCard}>
                <div className={styles.evidenceCardHead}>
                  <span className={styles.evidenceCardTitle}>Composite &amp; integrity view</span>
                  <span className={styles.evidenceBadge}>Illustrative preview</span>
                </div>

                <div className={styles.evidenceBlock}>
                  <div className={styles.compositeLabels}>
                    <span>65% Interview score</span>
                    <span>35% ATS fit</span>
                  </div>
                  <div className={styles.compositeTrack} aria-hidden="true">
                    <span className={styles.compositeInterview} />
                    <span className={styles.compositeAts} />
                  </div>
                  <p className={styles.compositeSub}>
                    ATS fit weights 70% skill match and 30% JD overlap. Advisory composite — never auto-rejects.
                  </p>
                </div>

                <div className={styles.evidenceBlock}>
                  <div className={styles.proctorHead}>
                    <span className={styles.proctorLabel}>Video proctor timeline</span>
                    <span className={styles.proctorTime}>00:00 → 20:00</span>
                  </div>

                  <div className={styles.proctorTrack} aria-hidden="true">
                    {PROCTOR_MARKERS.map((m) => (
                      <span key={m.time} className={styles.proctorPin} style={{ left: m.pos }} />
                    ))}
                  </div>

                  <ul className={styles.proctorLegend}>
                    {PROCTOR_MARKERS.map((m) => (
                      <li key={m.time} className={styles.proctorItem}>
                        <span className={styles.proctorTimestamp}>{m.time}</span>
                        <span>{m.label}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              <figcaption id="org-evidence-caption" className={styles.caption}>
                Illustrative preview · Employer review only · Requires human context.
              </figcaption>
            </figure>

            <div className={styles.evidenceCopy}>
              <p className={styles.eyebrow}>Evidence &amp; controls</p>
              <h2 id="evidence-title" className={styles.sectionTitle}>
                Structured ranking. <em className={styles.italic}>Human judgement at every step.</em>
              </h2>

              <ul className={styles.capList}>
                {CAPABILITIES.map((cap) => (
                  <li key={cap.title} className={styles.capItem}>
                    <span className={styles.capIcon} aria-hidden="true">
                      <HrIcon name={cap.icon} size={20} strokeWidth={1.85} />
                    </span>
                    <div>
                      <h3 className={styles.capTitle}>{cap.title}</h3>
                      <p className={styles.capText}>{cap.text}</p>
                    </div>
                  </li>
                ))}
              </ul>

              <p className={styles.pledgeNote}>
                <strong>Human reviewers decide:</strong> AI never auto-rejects applicants, and proctoring timelines are
                employer review tools that always require human context.
              </p>
            </div>
          </div>
        </section>

        {/* ── Band 5: Always-Open Safeguarded Time-Savings Self-Estimator ── */}
        <section className={styles.estimateSection} aria-labelledby="estimate-title">
          <div className={styles.mkContainer}>
            <div
              ref={estimateReveal.ref}
              {...estimateReveal.revealProps}
              className={`${styles.estimateCard} ${styles.reveal}`}
            >
              <div className={styles.estimateIntro}>
                <p className={styles.eyebrow}>Time to spend where it matters</p>
                <h2 id="estimate-title" className={styles.sectionTitle}>
                  What could a structured first screen <em className={styles.italic}>free up?</em>
                </h2>
                <p className={styles.estimateLead}>
                  Every hiring workflow is different. Adjust the sliders using your team’s own numbers to estimate
                  monthly hours redirected to live interviews.
                </p>

                <div className={styles.estimateActions}>
                  <Link to="/organizations/signup" className={styles.btnPrimary}>
                    Create free workspace{' '}
                    <span aria-hidden="true" className={styles.arrow}>
                      →
                    </span>
                  </Link>
                  <Link to="/contact?demo=1" className={styles.btnSecondary}>
                    Book walkthrough
                  </Link>
                </div>

                <p className={styles.estimateLinkRow}>
                  <Link to="/pricing?tab=organizations" className={styles.inlineLink}>
                    See pricing &amp; limits <span aria-hidden="true">→</span>
                  </Link>
                </p>
              </div>

              <div id="calculator" className={styles.calcs}>
                <div className={styles.calcField}>
                  <div className={styles.calcRow}>
                    <label htmlFor="est-count">Applicants screened per month</label>
                    <strong>{count}</strong>
                  </div>
                  <input
                    id="est-count"
                    aria-label="Applicants screened per month"
                    type="range"
                    min={10}
                    max={300}
                    step={10}
                    value={count}
                    onChange={(e) => setCount(Number(e.target.value))}
                  />
                </div>

                <div className={styles.calcField}>
                  <div className={styles.calcRow}>
                    <label htmlFor="est-before">Current first-screen time</label>
                    <strong>{before} min</strong>
                  </div>
                  <input
                    id="est-before"
                    aria-label="Current first-screen time"
                    type="range"
                    min={10}
                    max={60}
                    step={5}
                    value={before}
                    onChange={(e) => handleBeforeChange(Number(e.target.value))}
                  />
                </div>

                <div className={styles.calcField}>
                  <div className={styles.calcRow}>
                    <label htmlFor="est-after">Illustrative review time</label>
                    <strong>{after} min</strong>
                  </div>
                  <input
                    id="est-after"
                    aria-label="Illustrative review time"
                    type="range"
                    min={3}
                    max={before}
                    step={1}
                    value={after}
                    onChange={(e) => handleAfterChange(Number(e.target.value))}
                  />
                </div>

                <div className={styles.calcResult}>
                  <div className={styles.calcNumber}>
                    <span>{hours.toLocaleString('en-IN', { maximumFractionDigits: 1 })}</span> hours / month
                  </div>
                  <p className={styles.fine}>
                    Illustrative estimate = applicants × (current − review) ÷ 60. Not a benchmark or guarantee.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ── Band 6: Dark #141638 Twin Doorway Closing Card ── */}
        <section className={styles.closing} aria-labelledby="org-closing-title">
          <div className={`${styles.mkContainer} ${styles.closingInner}`}>
            <div>
              <p className={`${styles.eyebrow} ${styles.eyebrowLight}`}>Get started</p>
              <h2 id="org-closing-title" className={styles.closingTitle}>
                Ready to look <em className={styles.italicLight}>past the résumé?</em>
              </h2>
              <p className={styles.closingText}>
                Set up a free workspace, post your JD, and meet applicants with clearer context.
              </p>
              <p className={styles.closingCaption}>Always ₹0 for applicants · Free workspace setup</p>
            </div>

            <div className={styles.closingActions}>
              <Link to="/organizations/signup" className={styles.btnInverse}>
                Create organisation account{' '}
                <span aria-hidden="true" className={styles.arrow}>
                  →
                </span>
              </Link>
              <Link to="/contact?demo=1" className={styles.btnGhostDark}>
                Book a team walkthrough
              </Link>
            </div>
          </div>
        </section>
      </main>

      <MarketingFooter />
    </div>
  )
}
