import { useEffect, useRef, useState, type CSSProperties, type MouseEvent } from 'react'
import { preload } from 'react-dom'
import { Link } from 'react-router-dom'
import { MarketingNavBar } from '../components/MarketingNavBar'
import { MarketingFooter } from '../components/MarketingFooter'
import { JobLinkNotice } from '../components/JobLinkNotice'
import styles from './HomePage.module.css'

type DemoChoice = 'direction' | 'interviews' | 'growth' | 'change'

const STEPS: { title: string; text: string }[] = [
  {
    title: 'tell us about you',
    text: 'upload your resume and we fill in the details for you, or add them yourself in a few minutes.',
  },
  {
    title: 'talk it through with ava',
    text: 'a short voice interview with questions shaped by your background. she waits for your answer. speak or type.',
  },
  {
    title: 'get your career report',
    text: 'a career score, roles that fit you, your strengths, and what to work on next.',
  },
]

const REPORT_INCLUDES = [
  'a career score, plus a score for each area',
  'roles that fit you, with a match for each',
  'your top strengths and growth areas',
  'what to work on next, with coach notes',
  'resume suggestions, if you added a resume',
]

/** Illustrative numbers for the static sample card. Not real results. */
const SAMPLE_AREAS: { label: string; value: number }[] = [
  { label: 'communication', value: 78 },
  { label: 'problem solving', value: 71 },
  { label: 'role knowledge', value: 64 },
]

const SAMPLE_ROLES: { role: string; match: number }[] = [
  { role: 'product analyst', match: 82 },
  { role: 'business analyst', match: 76 },
  { role: 'customer success lead', match: 68 },
]

const SAMPLE_SCORE = 72

const DEMO_ANSWERS: Record<DemoChoice, { label: string; lead: string; follow: string }> = {
  direction: {
    label: "i'm not sure which career is right for me",
    lead: 'let’s look at what you enjoy doing.',
    follow:
      'what’s one thing you’ve done, at college, at work or just for yourself, that you genuinely enjoyed?',
  },
  interviews: {
    label: "i'm applying but not getting interviews",
    lead: 'let’s look at the roles you want.',
    follow:
      'what sort of jobs have you been applying for? and is there one part of your experience you wish stood out more?',
  },
  growth: {
    label: "i'm ready for a bigger opportunity",
    lead: 'what would you like to change?',
    follow: 'more responsibility, a new kind of work, a different pace? what’s the change you’re hoping for?',
  },
  change: {
    label: 'i want to switch careers',
    lead: 'let’s look at the skills you could bring with you.',
    follow: 'which parts of your work would you happily keep doing, even in a completely different job?',
  },
}

/** True when the visitor asked the OS to reduce motion (safe during SSR/tests). */
function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : false
}

export function HomePage() {
  const dialogRef = useRef<HTMLElement>(null)
  const dialogTriggerRef = useRef<HTMLElement | null>(null)
  const heroVideoRef = useRef<HTMLVideoElement>(null)

  const [dialogOpen, setDialogOpen] = useState(false)
  const [demoChoice, setDemoChoice] = useState<DemoChoice | null>(null)
  const [motionPaused, setMotionPaused] = useState(prefersReducedMotion)
  // The hero poster is the LCP element: fetch it at high priority, home page only.
  preload('/hero-motion-poster.jpg', { as: 'image', fetchPriority: 'high' })

  // Dialog: close on Escape, trap Tab, lock page scroll while open, restore focus afterwards.
  useEffect(() => {
    if (!dialogOpen) return
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const dialog = dialogRef.current
    const focusables = () =>
      dialog
        ? Array.from(
            dialog.querySelectorAll<HTMLElement>(
              'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
            ),
          ).filter((el) => !el.hasAttribute('disabled'))
        : []
    window.setTimeout(() => {
      dialog?.querySelector<HTMLElement>('#home-dialog-title')?.focus({ preventScroll: true })
    }, 0)
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        closeDialog()
        return
      }
      if (e.key !== 'Tab' || !dialog) return
      const items = focusables()
      if (items.length === 0) return
      const first = items[0]
      const last = items[items.length - 1]
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = previousOverflow
      document.removeEventListener('keydown', onKey)
      dialogTriggerRef.current?.focus?.()
    }
  }, [dialogOpen, demoChoice])

  // Sync background video motion with prefers-reduced-motion & document visibility.
  useEffect(() => {
    const mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
    if (mediaQuery.matches) {
      setMotionPaused(true)
      heroVideoRef.current?.pause()
    }

    function handleMotionPreference(e: MediaQueryListEvent) {
      if (e.matches) {
        setMotionPaused(true)
        heroVideoRef.current?.pause()
      }
    }

    function handleVisibility() {
      if (document.hidden) {
        heroVideoRef.current?.pause()
      } else if (!motionPaused) {
        heroVideoRef.current?.play().catch(() => {})
      }
    }

    mediaQuery.addEventListener('change', handleMotionPreference)
    document.addEventListener('visibilitychange', handleVisibility)

    return () => {
      mediaQuery.removeEventListener('change', handleMotionPreference)
      document.removeEventListener('visibilitychange', handleVisibility)
    }
  }, [motionPaused])

  function toggleHeroMotion() {
    if (heroVideoRef.current) {
      if (motionPaused) {
        heroVideoRef.current.play().catch(() => {})
        setMotionPaused(false)
      } else {
        heroVideoRef.current.pause()
        setMotionPaused(true)
      }
    } else {
      setMotionPaused((prev) => !prev)
    }
  }

  /** Hero / closing CTAs: in-page conversation sample only (no signup or login redirect). */
  function openConversationPreview() {
    dialogTriggerRef.current = document.activeElement as HTMLElement | null
    setDemoChoice(null)
    setDialogOpen(true)
  }

  function closeDialog() {
    setDialogOpen(false)
    setDemoChoice(null)
  }

  function scrollToId(id: string) {
    const behavior = prefersReducedMotion() ? 'auto' : 'smooth'
    document.getElementById(id)?.scrollIntoView({ behavior, block: 'start' })
  }

  function onAnchorClick(e: MouseEvent<HTMLAnchorElement>, id: string) {
    e.preventDefault()
    scrollToId(id)
  }

  const demo = demoChoice ? DEMO_ANSWERS[demoChoice] : null

  return (
    <div className={styles.page}>
      <MarketingNavBar />

      <main id="top">
        <JobLinkNotice />

        {/* ============================ Hero ============================ */}
        <section className={styles.hero} aria-labelledby="hero-title">
          <div className={styles.heroVideoField} aria-hidden="true">
            <video
              ref={heroVideoRef}
              className={styles.heroVideo}
              src="/hero-motion.mp4"
              poster="/hero-motion-poster.jpg"
              autoPlay={!motionPaused}
              preload={motionPaused ? 'none' : 'auto'}
              loop
              muted
              playsInline
            />
          </div>

          <div className={`${styles.container} ${styles.heroInner}`}>
            <p className={styles.heroEyebrow}>
              <span className={styles.heroEyebrowDot} aria-hidden="true" />
              your ai career interview
            </p>
            <h1 id="hero-title" className={styles.heroTitle}>
              there are plenty of jobs.
              <br />
              which ones <span className={styles.serif}>fit you?</span>
            </h1>
            <p className={styles.heroDesc}>
              talk with ava, our ai interviewer, for about 15 minutes. then get a career report that shows the roles
              that fit you and what to work on next.
            </p>
            <div className={styles.heroActions}>
              <button type="button" className={styles.button} onClick={openConversationPreview}>
                start the conversation <span aria-hidden="true" className={styles.arrow}>→</span>
              </button>
              <a className={styles.heroLink} href="#report" onClick={(e) => onAnchorClick(e, 'report')}>
                see a sample report
              </a>
            </div>
            <ul className={styles.heroFacts} aria-label="At a glance">
              <li>about 15 minutes</li>
              <li>speak or type your answers</li>
              <li>a 360° career report</li>
            </ul>
          </div>

          <button
            type="button"
            className={styles.heroMotionControl}
            onClick={toggleHeroMotion}
            aria-label={motionPaused ? 'Play background motion' : 'Pause background motion'}
            aria-pressed={motionPaused}
          >
            <span className={styles.heroMotionIcon} aria-hidden="true">
              {motionPaused ? '▶' : 'Ⅱ'}
            </span>
            <span>{motionPaused ? 'play motion' : 'pause motion'}</span>
          </button>
        </section>

        {/* ======================== How it works ======================== */}
        <section className={styles.section} id="how" aria-labelledby="how-title">
          <div className={`${styles.container} ${styles.split}`}>
            <div>
              <p className={styles.eyebrow}>how it works</p>
              <h2 id="how-title" className={styles.sectionTitle}>
                three steps. one conversation.
              </h2>
              <ol className={styles.steps}>
                {STEPS.map((step, i) => (
                  <li key={step.title} className={styles.step}>
                    <span className={styles.stepNumber} aria-hidden="true">
                      {String(i + 1).padStart(2, '0')}
                    </span>
                    <div>
                      <h3 className={styles.stepTitle}>{step.title}</h3>
                      <p className={styles.stepText}>{step.text}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>

            <figure className={styles.chat} aria-labelledby="chat-caption">
              <div className={styles.chatHead} aria-hidden="true">
                <span className={styles.chatAvatar}>a</span>
                <span className={styles.chatWho}>
                  <strong>ava</strong>
                  <span>ai interviewer</span>
                </span>
                <span className={styles.chatStatus}>
                  <span className={styles.wave}>
                    <i />
                    <i />
                    <i />
                    <i />
                  </span>
                  listening
                </span>
              </div>
              <div className={styles.chatBody} aria-hidden="true">
                <p className={styles.bubbleAva}>
                  you mentioned a student project you led. which part of it did you enjoy most?
                </p>
                <p className={styles.bubbleYou}>
                  honestly, getting everyone to agree on a plan, then seeing it work.
                </p>
                <p className={styles.bubbleAva}>
                  that sounds like coordination. tell me about a time a plan didn&apos;t go as expected.
                </p>
              </div>
              <div className={styles.chatFoot} aria-hidden="true">
                <span className={styles.chatMic}>
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="9" y="3" width="6" height="11" rx="3" />
                    <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
                  </svg>
                </span>
                <span className={styles.chatInput}>or type your answer…</span>
              </div>
              <figcaption id="chat-caption" className={styles.caption}>
                illustration of an interview. your questions follow your background and answers.
              </figcaption>
            </figure>
          </div>
        </section>

        {/* ========================= What you get ======================== */}
        <section className={`${styles.section} ${styles.sectionTinted}`} id="report" aria-labelledby="report-title">
          <div className={`${styles.container} ${styles.split} ${styles.splitReverse}`}>
            <div className={styles.reportCopy}>
              <p className={styles.eyebrow}>what you get</p>
              <h2 id="report-title" className={styles.sectionTitle}>
                a clear report, not a pass or fail.
              </h2>
              <p className={styles.sectionLead}>
                every interview ends with a career report you can come back to. it is a starting point for your next
                move, not a final verdict.
              </p>
              <ul className={styles.checkList}>
                {REPORT_INCLUDES.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
              <Link to="/career-view" className={styles.textLink}>
                more about the 360° report <span aria-hidden="true" className={styles.arrow}>→</span>
              </Link>
            </div>

            <figure className={styles.sample} aria-labelledby="sample-caption">
              <div className={styles.sampleHead}>
                <span className={styles.sampleBrand}>career report</span>
                <span className={styles.sampleBadge}>sample</span>
              </div>

              <div className={styles.sampleScoreRow}>
                <div
                  className={styles.sampleRing}
                  style={{ '--score': SAMPLE_SCORE } as CSSProperties}
                  role="img"
                  aria-label={`Sample career score ${SAMPLE_SCORE} out of 100`}
                >
                  <span>{SAMPLE_SCORE}</span>
                </div>
                <div>
                  <p className={styles.sampleLabel}>career score</p>
                  <p className={styles.sampleSummary}>clear communicator with strong examples. add numbers to show impact.</p>
                </div>
              </div>

              <div className={styles.sampleBlock}>
                <p className={styles.sampleLabel}>score by area</p>
                <ul className={styles.sampleBars}>
                  {SAMPLE_AREAS.map((a) => (
                    <li key={a.label}>
                      <span className={styles.sampleBarLabel}>{a.label}</span>
                      <span className={styles.sampleValue}>{a.value}</span>
                      <span className={styles.sampleTrack} aria-hidden="true">
                        <span className={styles.sampleFill} style={{ width: `${a.value}%` }} />
                      </span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className={styles.sampleBlock}>
                <p className={styles.sampleLabel}>roles that fit</p>
                <ul className={styles.sampleRoles}>
                  {SAMPLE_ROLES.map((r) => (
                    <li key={r.role}>
                      <span>{r.role}</span>
                      <span className={styles.sampleMatch}>{r.match}% match</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className={`${styles.sampleBlock} ${styles.samplePair}`}>
                <div>
                  <p className={styles.sampleLabel}>strength</p>
                  <p className={styles.sampleNote}>explains ideas simply</p>
                </div>
                <div>
                  <p className={styles.sampleLabel}>work on next</p>
                  <p className={styles.sampleNote}>back answers with results</p>
                </div>
              </div>

              <figcaption id="sample-caption" className={styles.caption}>
                illustrative sample. not a real person&apos;s results.
              </figcaption>
            </figure>
          </div>
        </section>

        {/* ========================== Closing =========================== */}
        <section className={styles.closing} aria-labelledby="closing-title">
          <div className={`${styles.container} ${styles.closingInner}`}>
            <h2 id="closing-title" className={styles.closingTitle}>
              fifteen minutes. <span className={styles.closingSoft}>a clearer next step.</span>
            </h2>
            <p className={styles.closingText}>no long forms. just a conversation about what you&apos;ve done and what you want next.</p>
            <button type="button" className={`${styles.button} ${styles.buttonLight}`} onClick={openConversationPreview}>
              start my conversation <span aria-hidden="true" className={styles.arrow}>→</span>
            </button>
          </div>
        </section>
      </main>

      <MarketingFooter />

      {/* ============================ Dialog =========================== */}
      {dialogOpen && (
        <div
          className={styles.dialogBackdrop}
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeDialog()
          }}
        >
          <section
            className={styles.dialog}
            role="dialog"
            aria-modal="true"
            aria-labelledby="home-dialog-title"
            ref={dialogRef}
          >
            <button type="button" className={styles.dialogClose} aria-label="Close dialog" onClick={closeDialog}>
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>

            {!demo ? (
              <>
                <p className={styles.eyebrow}>a taste of the conversation</p>
                <h3 id="home-dialog-title" tabIndex={-1}>
                  what would you like to work out?
                </h3>
                <p>pick one. we&apos;ll show you the kind of question ava would ask next. nothing is saved here.</p>
                <div className={styles.demoOptions}>
                  {(Object.keys(DEMO_ANSWERS) as DemoChoice[]).map((id) => (
                    <button key={id} type="button" className={styles.demoOption} onClick={() => setDemoChoice(id)}>
                      <span>{DEMO_ANSWERS[id].label}</span>
                      <span aria-hidden="true" className={styles.arrow}>→</span>
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <>
                <p className={styles.eyebrow}>a preview · your next question</p>
                <h3 id="home-dialog-title" tabIndex={-1}>
                  {demo.lead}
                </h3>
                <div className={styles.demoOutput}>
                  <span className={styles.chatAvatar} aria-hidden="true">a</span>
                  <div>
                    <strong>ava asks</strong>
                    <span>{demo.follow}</span>
                  </div>
                </div>
                <p>
                  in the real interview, ava keeps asking follow-ups based on your answers, then prepares your career
                  report.
                </p>
                <div className={styles.demoBottom}>
                  <button type="button" className={`${styles.button} ${styles.buttonSmall}`} onClick={() => setDemoChoice(null)}>
                    try another <span aria-hidden="true">↺</span>
                  </button>
                  <a
                    className={`${styles.button} ${styles.buttonGhost} ${styles.buttonSmall}`}
                    href="#report"
                    onClick={(e) => {
                      closeDialog()
                      onAnchorClick(e, 'report')
                    }}
                  >
                    see the sample report
                  </a>
                </div>
              </>
            )}

            <p className={styles.dialogAccount}>
              ready for the real interview?{' '}
              <Link to="/signup" state={{ explicitSignup: true }} className={styles.dialogAccountLink} onClick={closeDialog}>
                create a free account
              </Link>
            </p>
          </section>
        </div>
      )}
    </div>
  )
}
