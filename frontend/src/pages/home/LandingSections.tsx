import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { BrandLogo } from '../../components/BrandLogo'
import { MarketingFooter } from '../../components/MarketingFooter'
import {
  AudioLinesIcon,
  BrainCircuitIcon,
  ChartLineIcon,
  CheckIcon,
  ChevronDownIcon,
  EyeIcon,
  EyeOffIcon,
  FileUpIcon,
  LockIcon,
  MenuIcon,
  ScaleIcon,
  XIcon,
} from './LandingIcons'
import {
  CareerPreviewCard,
  CountUp,
  FadeUp,
  MagneticButton,
  SectionHeading,
  SplitLines,
  StarfieldCanvas,
  TiltCard,
} from './landingMotion'
import {
  heroScrollState,
  journeyScrollState,
  portalScrollState,
  smoothScrollToId,
  useInViewObserver,
  useIsMobile,
  usePrefersReducedMotion,
} from './landingScroll'

const HeroScene = lazy(() => import('./LandingScenes3D').then((m) => ({ default: m.HeroScene })))
const JourneyScene = lazy(() => import('./LandingScenes3D').then((m) => ({ default: m.JourneyScene })))
const PortalScene = lazy(() => import('./LandingScenes3D').then((m) => ({ default: m.PortalScene })))

function clamp01(v: number) {
  return Math.max(0, Math.min(1, v))
}

/* ───────────────────────────── FLOATING GLASS NAVBAR ───────────────────────────── */
const NAV_ITEMS = [
  { label: 'Home', id: 'home' },
  { label: 'How It Works', id: 'how' },
  { label: 'Features', id: 'features' },
  { label: 'For Candidates', id: 'candidates' },
  { label: 'For Recruiters', id: 'recruiters' },
  { label: 'Pricing', id: 'pricing' },
] as const

export function LandingNav() {
  const [scrolled, setScrolled] = useState(false)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState('home')

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 40)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) setActive(entry.target.id)
        })
      },
      { rootMargin: '-45% 0px -50% 0px' },
    )
    NAV_ITEMS.forEach((item) => {
      const el = document.getElementById(item.id)
      if (el) io.observe(el)
    })
    return () => io.disconnect()
  }, [])

  useEffect(() => {
    document.body.style.overflow = open ? 'hidden' : ''
    return () => {
      document.body.style.overflow = ''
    }
  }, [open])

  const jumpTo = (id: string) => {
    const wasOpen = open
    setOpen(false)
    setTimeout(() => smoothScrollToId(id), wasOpen ? 220 : 0)
  }

  return (
    <>
            <header
        className={`fixed top-0 inset-x-0 z-50 bg-white border-b border-[#cfe0fb] transition-all duration-700 ${
          scrolled
            ? 'shadow-[0_20px_60px_-20px_rgba(10,42,134,.55)]'
            : 'shadow-[0_10px_40px_-18px_rgba(10,42,134,.45)]'
        }`}
      >
        <nav
          aria-label="Primary"
          className="mx-auto flex w-full max-w-[1280px] items-center justify-between px-5 py-2.5 md:px-7"
        >
          <BrandLogo
            to="/"
            size="md"
            showTagline
            className="inline-flex items-center px-1"
            onClick={() => smoothScrollToId('home')}
          />

          <ul
            className="hidden lg:flex items-center gap-8 text-[13.5px]"
            style={{ color: '#34508a' }}
          >
            {NAV_ITEMS.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  className="nav-link py-1 transition-colors cursor-pointer"
                  style={{ color: active === item.id ? '#071c63' : '#34508a' }}
                  data-active={active === item.id}
                  onClick={() => jumpTo(item.id)}
                >
                  {item.label}
                </button>
              </li>
            ))}
          </ul>

          <div className="flex items-center gap-3">
            <Link
              to="/login"
              className="hidden sm:block nav-link text-[13.5px] px-2 cursor-pointer"
              style={{ color: '#34508a' }}
            >
              Login
            </Link>
            <div className="hidden sm:block">
              <MagneticButton
                to="/signup"
                state={{ explicitSignup: true }}
                arrow={false}
                className="!py-2.5 !px-5 !text-[13.5px]"
              >
                Get Started
              </MagneticButton>
            </div>
            <button
              type="button"
              aria-label={open ? 'Close menu' : 'Open menu'}
              aria-expanded={open}
              className="lg:hidden p-2 -mr-2 cursor-pointer text-[#0a1a4a]"
              onClick={() => setOpen(!open)}
            >
              {open ? <XIcon size={22} /> : <MenuIcon size={22} />}
            </button>
          </div>
        </nav>
      </header>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, clipPath: 'circle(0% at 90% 5%)' }}
            animate={{ opacity: 1, clipPath: 'circle(150% at 90% 5%)' }}
            exit={{ opacity: 0, clipPath: 'circle(0% at 90% 5%)' }}
            transition={{ duration: 0.55, ease: [0.76, 0, 0.24, 1] }}
            className="fixed inset-0 z-40 bg-[#071c63]/95 backdrop-blur-2xl flex flex-col justify-center px-8 lg:hidden text-white"
          >
            <ul className="space-y-1">
              {NAV_ITEMS.map((item, idx) => (
                <motion.li
                  key={item.id}
                  initial={{ y: 30, opacity: 0 }}
                  animate={{ y: 0, opacity: 1 }}
                  transition={{ delay: 0.12 + idx * 0.05 }}
                >
                  <button
                    type="button"
                    onClick={() => jumpTo(item.id)}
                    className="text-4xl font-light tracking-tight py-2 text-left w-full cursor-pointer text-white"
                  >
                    {item.label}
                  </button>
                </motion.li>
              ))}
            </ul>
            <div className="mt-10 flex flex-wrap gap-3">
              <MagneticButton to="/signup" state={{ explicitSignup: true }} onClick={() => setOpen(false)}>
                Get Started
              </MagneticButton>
              <MagneticButton variant="ghost" arrow={false} to="/login" onClick={() => setOpen(false)}>
                Login
              </MagneticButton>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  )
}

/* ───────────────────────────── BAND 0: HERO ───────────────────────────── */
export function HeroBand() {
  const mobile = useIsMobile()
  const reduced = usePrefersReducedMotion()
  const sectionRef = useRef<HTMLElement | null>(null)
  const copyRef = useRef<HTMLDivElement | null>(null)
  const { ref: canvasWrapRef, seen, visible } = useInViewObserver('0px')

  useEffect(() => {
    const update = () => {
      const sec = sectionRef.current
      if (!sec) return
      const rect = sec.getBoundingClientRect()
      const prog = clamp01(-rect.top / Math.max(1, rect.height))
      heroScrollState.v = prog
      if (copyRef.current && !reduced) {
        copyRef.current.style.transform = `translate3d(0, ${prog * -80}px, 0)`
        copyRef.current.style.opacity = String(Math.max(0, 1 - prog * 1.6))
      }
    }
    update()
    window.addEventListener('scroll', update, { passive: true })
    window.addEventListener('resize', update, { passive: true })
    return () => {
      window.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
    }
  }, [reduced])

  return (
    <section id="home" ref={sectionRef} tabIndex={-1} className="relative min-h-[100svh] w-full overflow-hidden grain">
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_80%_60%_at_70%_40%,#2459e0_0%,#0a2a86_45%,#071c63_80%)]" />
      <div className="absolute -left-40 top-1/3 h-[600px] w-[600px] rounded-full bg-electric/20 blur-[140px]" />
      <div className="absolute right-0 bottom-0 h-[500px] w-[700px] rounded-full bg-cyan/10 blur-[160px]" />

      <div ref={canvasWrapRef} className="absolute inset-0 max-md:bottom-auto max-md:h-[56%]" aria-hidden="true">
        {seen && (
          <Suspense fallback={null}>
            <HeroScene mobile={mobile} reduced={reduced} active={visible} />
          </Suspense>
        )}
      </div>

      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-48 bg-gradient-to-b from-transparent to-[#071c63]" />

      <div
        ref={copyRef}
        className="relative z-10 mx-auto flex min-h-[100svh] max-w-[1280px] flex-col justify-center max-md:justify-end px-6 md:px-10 pt-28 pb-24 pointer-events-none"
      >
        <div className="max-w-[640px] pointer-events-auto">
          <div className="eyebrow flex items-center gap-3 mb-7">
            <span className="relative flex h-2 w-2">
              <span className="absolute inset-0 rounded-full bg-cyan animate-[pulse-ring_2s_infinite]" />
              <span className="h-2 w-2 rounded-full bg-cyan" />
            </span>
            AI interviewer · Live
          </div>

          <SplitLines
            as="h1"
            immediate
            className="text-[clamp(2.6rem,5.6vw,5.2rem)] leading-[0.98] font-medium tracking-[-0.035em]"
            lines={[
              'Your Future',
              'Starts with',
              <span key="u" className="serif-i text-grad pr-2">
                Understanding You.
              </span>,
            ]}
          />

          <p className="mt-8 max-w-[520px] text-[17px] leading-relaxed text-mist/80">
            Experience a smarter way to interview. Meet your AI interviewer, showcase your skills, and discover
            opportunities that match your potential.
          </p>

          <div className="mt-10 flex flex-wrap gap-4">
            <MagneticButton to="/signup" state={{ explicitSignup: true }}>
              Start Your Interview
            </MagneticButton>
            <MagneticButton variant="ghost" arrow={false} target="how">
              Explore the Platform
            </MagneticButton>
          </div>
        </div>
      </div>

      <div className="absolute bottom-8 left-1/2 -translate-x-1/2 z-10 flex flex-col items-center gap-2 text-mist/50">
        <span className="font-mono text-[10px] tracking-[.3em]">SCROLL</span>
        <ChevronDownIcon size={16} className="animate-bounce" />
      </div>
    </section>
  )
}

/* ───────────────────────────── BAND 1: WHY TEAMS SWITCH ───────────────────────────── */
const TRUST_PILLARS = [
  {
    t: 'Smarter Interviews',
    d: 'Conversations that adapt to each person instead of reading from a fixed script.',
    n: 100,
    s: '%',
    tag: 'ADAPTIVE FLOW',
  },
  {
    t: 'Personalized Questions',
    d: 'Every question is built from the candidate’s own resume and answers.',
    n: 100,
    s: '%',
    tag: 'RESUME-GROUNDED',
  },
  {
    t: 'AI-Powered Evaluation',
    d: 'Answers are scored against clear rubrics, with the reasoning shown.',
    n: 100,
    s: '%',
    tag: 'RUBRIC TRANSPARENCY',
  },
  {
    t: 'Faster Hiring Decisions',
    d: 'Structured reports land in the recruiter’s hands as soon as the interview ends.',
    n: 100,
    s: '%',
    tag: 'INSTANT 360° REPORT',
  },
] as const

const PLATFORM_MODES = ['Voice & Keyboard', 'Resume Parsing', 'Structured Rubrics', 'Candidate 360°', 'Recruiter Signal'] as const

export function TrustBand() {
  return (
    <section id="trust" tabIndex={-1} className="on-light relative overflow-hidden py-32 md:py-44">
      <div className="absolute inset-0 bg-[linear-gradient(180deg,#eaf2ff_0%,#ffffff_50%,#eaf2ff_100%)]" />
      <StarfieldCanvas count={50} color="47,107,255" />
      {[18, 42, 66, 88].map((pct, idx) => (
        <div key={pct} className="absolute left-0 right-0 h-px overflow-hidden" style={{ top: `${pct}%` }}>
          <div
            className="h-full w-1/3 bg-gradient-to-r from-transparent via-electric/60 to-transparent"
            style={{ animation: `trail ${7 + idx * 2}s linear ${idx * -2}s infinite` }}
          />
        </div>
      ))}

      <div className="relative mx-auto max-w-[1280px] px-6 md:px-10">
        <SectionHeading eyebrow="Why teams switch">
          <SplitLines
            className="text-[clamp(2.2rem,5vw,4.4rem)] leading-[1.02] font-medium tracking-[-0.03em]"
            lines={[
              'Redefining the Way',
              <span key="b" className="serif-i text-grad">
                the World Interviews.
              </span>,
            ]}
          />
        </SectionHeading>

        <div className="mt-20 grid gap-px bg-white/10 md:grid-cols-2 lg:grid-cols-4 rounded-2xl overflow-hidden border border-[#cfe0fb]">
          {TRUST_PILLARS.map((item, idx) => (
            <FadeUp key={item.t} delay={idx * 0.1} className="bg-white p-8 md:p-9 group relative">
              <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-cyan to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-500" />
              <div className="font-mono text-[11px] tracking-[.2em] text-electric/70">0{idx + 1}</div>
              <div className="mt-10 text-[clamp(3rem,5vw,4.4rem)] font-light tracking-[-0.04em] leading-none text-grad tabular-nums">
                <CountUp to={item.n} suffix={item.s} />
              </div>
              <div className="mt-2 inline-block rounded border border-dashed border-violet/50 px-2 py-0.5 font-mono text-[9px] tracking-widest text-violet">
                {item.tag}
              </div>
              <h3 className="mt-6 text-xl font-medium tracking-tight">{item.t}</h3>
              <p className="mt-2 text-[14.5px] leading-relaxed text-mist/65">{item.d}</p>
            </FadeUp>
          ))}
        </div>

        <FadeUp className="mt-16">
          <p className="font-mono text-[11px] tracking-[.2em] text-mist/45 mb-5">BUILT END-TO-END FOR MODERN HIRING</p>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
            {PLATFORM_MODES.map((label) => (
              <div
                key={label}
                className="flex h-16 items-center justify-center rounded-xl border border-[#cfe0fb] bg-white/75 text-[12px] font-medium text-[#34508a]"
              >
                {label}
              </div>
            ))}
          </div>
        </FadeUp>
      </div>
    </section>
  )
}

/* ───────────────────────────── BAND 2: HOW IT WORKS 4-STEP 3D JOURNEY ───────────────────────────── */
const JOURNEY_STEPS = [
  {
    n: '01',
    icon: FileUpIcon,
    t: 'Upload Your Resume',
    d: 'Drop in a resume and watch it open up. FynTalent reads every role, project and skill and turns the page into structured data.',
  },
  {
    n: '02',
    icon: BrainCircuitIcon,
    t: 'AI Understands Your Profile',
    d: 'A reasoning layer connects your experience, finds the strongest signals and works out what is worth exploring in conversation.',
  },
  {
    n: '03',
    icon: AudioLinesIcon,
    t: 'Meet Your AI Interviewer',
    d: 'Step into the interview room. Your interviewer speaks, listens and follows up in real time, with the waveform alive as you answer.',
  },
  {
    n: '04',
    icon: ChartLineIcon,
    t: 'Discover Your Potential',
    d: 'Scores, skill insights and written feedback arrive as a clear dashboard, so you know exactly where you shine and what to sharpen.',
  },
] as const

export function JourneyBand() {
  const sectionRef = useRef<HTMLElement | null>(null)
  const [stepIdx, setStepIdx] = useState(0)
  const mobile = useIsMobile()
  const reduced = usePrefersReducedMotion()
  const { ref: canvasWrapRef, seen, visible } = useInViewObserver('600px')

  useEffect(() => {
    const onScroll = () => {
      const el = sectionRef.current
      if (!el) return
      const rect = el.getBoundingClientRect()
      const maxScroll = Math.max(1, el.offsetHeight - window.innerHeight)
      const prog = clamp01(-rect.top / maxScroll)
      journeyScrollState.v = prog
      setStepIdx(Math.min(3, Math.round(prog * 3)))
    }
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
    }
  }, [])

  const jumpToStep = (idx: number) => {
    const el = sectionRef.current
    if (!el) return
    const top = window.scrollY + el.getBoundingClientRect().top
    const maxScroll = Math.max(0, el.offsetHeight - window.innerHeight)
    window.scrollTo({ top: top + (idx / 3) * maxScroll, behavior: 'smooth' })
  }

  const cur = JOURNEY_STEPS[stepIdx]
  const StepIcon = cur.icon

  return (
    <section id="how" ref={sectionRef} tabIndex={-1} className="relative h-[420vh] bg-[#071c63]">
      <div className="sticky top-0 h-[100svh] overflow-hidden">
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_70%_70%_at_65%_50%,#1c4cc8_0%,#050e2c_60%,#071c63_100%)]" />
        <div ref={canvasWrapRef} className="absolute inset-0" aria-hidden="true">
          {seen && (
            <Suspense fallback={null}>
              <JourneyScene mobile={mobile} reduced={reduced} active={visible} />
            </Suspense>
          )}
        </div>
        <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(90deg,#071c63_0%,rgba(7,28,99,.8)_30%,transparent_60%)] max-md:bg-[linear-gradient(0deg,#071c63_0%,rgba(7,28,99,.85)_35%,transparent_65%)]" />

        <div className="relative z-10 mx-auto flex h-full max-w-[1280px] flex-col justify-between px-6 md:px-10 pt-28 pb-10">
          <div>
            <div className="eyebrow mb-4">How it works</div>
            <SplitLines
              className="text-[clamp(1.8rem,3.4vw,3rem)] leading-tight font-medium tracking-[-0.02em] max-w-[520px]"
              lines={[
                'From resume to',
                <span key="x" className="serif-i text-grad">
                  real understanding.
                </span>,
              ]}
            />
          </div>

          <div className="max-w-[460px] max-md:max-w-none">
            <AnimatePresence mode="wait">
              <motion.div
                key={cur.n}
                initial={{ opacity: 0, y: 30, filter: 'blur(8px)' }}
                animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
                exit={{ opacity: 0, y: -20, filter: 'blur(6px)' }}
                transition={{ duration: 0.45, ease: [0.2, 0.8, 0.2, 1] }}
              >
                <div className="flex items-center gap-4">
                  <span className="font-mono text-[12px] tracking-[.25em] text-cyan">STEP {cur.n}</span>
                  <span className="h-px flex-1 bg-gradient-to-r from-cyan/50 to-transparent" />
                  <StepIcon size={20} className="text-sky" />
                </div>
                <h3 className="mt-5 text-[clamp(1.9rem,3.2vw,2.8rem)] font-medium leading-[1.05] tracking-[-0.025em]">
                  {cur.t}
                </h3>
                <p className="mt-4 text-[16px] leading-relaxed text-mist/75">{cur.d}</p>
              </motion.div>
            </AnimatePresence>

            <div className="mt-8 flex gap-2" role="tablist" aria-label="Journey steps">
              {JOURNEY_STEPS.map((st, idx) => (
                <button
                  key={st.n}
                  type="button"
                  role="tab"
                  aria-selected={idx === stepIdx}
                  aria-label={`Jump to step ${st.n}: ${st.t}`}
                  onClick={() => jumpToStep(idx)}
                  className="h-[5px] flex-1 overflow-hidden rounded bg-white/10 cursor-pointer"
                >
                  <div
                    className="h-full bg-gradient-to-r from-electric to-cyan transition-all duration-700"
                    style={{ width: idx <= stepIdx ? '100%' : '0%' }}
                  />
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}

export { FeaturesDeck as FeaturesBand } from './FeaturesDeck'

/* ───────────────────────────── BAND 5: FOR CANDIDATES ───────────────────────────── */
const CANDIDATE_POINTS = [
  'Interview by voice or keyboard',
  'Clear feedback you can act on',
  'Roles matched to your strengths',
] as const

const CANDIDATE_ROLES = [
  { role: 'Product analyst', score: 82 },
  { role: 'Business analyst', score: 76 },
] as const

export function CandidatesBand() {
  return (
    <section
      id="candidates"
      tabIndex={-1}
      className="relative overflow-hidden pt-20 pb-24 text-[#0a1a4a]"
      style={{ background: 'linear-gradient(180deg, #ffffff 0%, #f6f9ff 38%, #f8faff 100%)' }}
    >
      <div className="relative mx-auto grid max-w-[1280px] items-center gap-12 px-6 md:px-10 lg:grid-cols-2">
        <div>
          <SectionHeading
            light
            eyebrow="For candidates"
            sub="FynTalent listens to the whole story — your experience, your thinking, the way you explain it — and gives you honest, useful feedback every time."
          >
            <SplitLines
              className="text-[clamp(2rem,3.6vw,3.2rem)] leading-[1.06] font-semibold tracking-[-0.03em] text-[#071436]"
              lines={[
                'Show Your Potential.',
                <span key="a" className="serif-i" style={{ color: '#2557ff' }}>
                  Not Just Your
                  <br />
                  Resume.
                </span>,
              ]}
            />
          </SectionHeading>

          <ul className="mt-8 space-y-3 text-[15px]" style={{ color: '#1b2b52' }}>
            {CANDIDATE_POINTS.map((point) => (
              <li key={point} className="flex items-center gap-3">
                <span
                  className="grid h-6 w-6 shrink-0 place-items-center rounded-full"
                  style={{ backgroundColor: '#eaf1ff', color: '#2557ff' }}
                >
                  <CheckIcon size={13} />
                </span>
                {point}
              </li>
            ))}
          </ul>

          <div className="mt-10 flex flex-wrap items-center gap-6">
            <Link
              to="/signup"
              state={{ explicitSignup: true }}
              className="inline-flex items-center justify-center rounded-xl text-[15px] font-semibold text-white transition-all hover:-translate-y-1"
              style={{
                backgroundColor: '#2557ff',
                padding: '14px 28px',
                boxShadow: '0 14px 32px -10px rgba(37, 87, 255, 0.5)',
              }}
            >
              Start Your Journey
            </Link>
            <Link to="/career-view" className="text-[15px] font-semibold" style={{ color: '#2557ff' }}>
              Explore 360° Career View →
            </Link>
          </div>
        </div>

        <FadeUp className="flex justify-center">
          <TiltCard max={5} className="w-full" >
            <div
              className="mx-auto w-full overflow-hidden rounded-[22px] border bg-white text-[#0a1a4a]"
              style={{
                maxWidth: 540,
                borderColor: '#e3ecfc',
                boxShadow: '0 32px 70px -24px rgba(37, 87, 255, 0.2), 0 6px 20px -8px rgba(10, 26, 74, 0.06)',
              }}
            >
              <div className="flex items-center justify-between gap-3 border-b border-[#e1ecfd] px-6 py-4">
                <div className="flex items-center gap-3">
                  <span
                    className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-sm font-semibold text-white"
                    style={{ backgroundColor: '#2557ff' }}
                  >
                    A
                  </span>
                  <span className="font-semibold text-[#071436]">Ava · Career preview</span>
                </div>
                <span className="rounded-full bg-[#eaf2ff] px-3 py-1 text-[11.5px] font-medium text-[#34508a]">
                  Illustrative sample
                </span>
              </div>

              <div
                className="flex flex-col border-b border-[#e1ecfd] px-6 sm:flex-row sm:items-center"
                style={{ gap: 20, paddingTop: 20, paddingBottom: 20 }}
              >
                <div className="min-w-0 flex-1">
                  <div className="mb-3 text-[11px] font-semibold uppercase tracking-[.14em] text-[#5b78b8]">
                    Roles that fit
                  </div>
                  <div className="space-y-3">
                    {CANDIDATE_ROLES.map(({ role, score }) => (
                      <div key={role}>
                        <div className="flex items-center justify-between text-[14.5px] font-semibold text-[#071436]">
                          <span>{role}</span>
                          <span className="tabular-nums" style={{ color: '#2557ff' }}>
                            {score}%
                          </span>
                        </div>
                        <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-[#eaf2ff]">
                          <div
                            className="h-full rounded-full"
                            style={{ width: `${score}%`, backgroundColor: '#2557ff' }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div
                  className="grid shrink-0 place-items-center rounded-2xl px-6 py-4 text-center"
                  style={{ backgroundColor: '#eef3ff' }}
                >
                  <span className="text-[12px] font-medium text-[#34508a]">Career Score</span>
                  <span
                    className="mt-1 font-bold leading-none tabular-nums"
                    style={{ fontSize: 38, color: '#2557ff' }}
                  >
                    72
                  </span>
                </div>
              </div>

              <div className="px-6" style={{ backgroundColor: '#fafcff', paddingTop: 20, paddingBottom: 20 }}>
                <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-[.14em]">
                  <span className="text-[#5b78b8]">AI asks</span>
                  <span className="normal-case font-medium tracking-normal" style={{ color: '#2557ff' }}>
                    Voice or keyboard
                  </span>
                </div>
                <p className="mt-2 text-[15px] leading-relaxed text-[#0a1a4a]">
                  “Tell me about one project you owned, and what you’d change if you built it again.”
                </p>
              </div>
            </div>
          </TiltCard>
        </FadeUp>
      </div>
    </section>
  )
}

/* ───────────────────────────── BAND 6: FOR RECRUITERS ───────────────────────────── */
export { RecruitersSection as RecruitersBand } from './RecruitersSection'

/* ───────────────────────────── BAND 7: PRODUCT TOUR (PINNED) ───────────────────────────── */
export { ProductTour as ProductBand } from './ProductTour'

/* ───────────────────────────── BAND 8: TRUST & PRIVACY ───────────────────────────── */
const PRIVACY_CARDS = [
  {
    i: LockIcon,
    t: 'Secure interview experience',
    d: 'Interview sessions are designed to be private by default, with access limited to the people who need it.',
  },
  {
    i: ScaleIcon,
    t: 'Responsible AI evaluation',
    d: 'Scoring is anchored to clear, job-relevant criteria. People make the hiring decisions — not the model.',
  },
  {
    i: EyeOffIcon,
    t: 'Privacy-focused design',
    d: 'We collect what an interview needs and nothing more, with plain-language controls over candidate data.',
  },
  {
    i: EyeIcon,
    t: 'Transparent interview insights',
    d: 'Every score comes with its reasoning, so candidates and recruiters can see how a conclusion was reached.',
  },
] as const

export function SecurityBand() {
  return (
    <section id="security" tabIndex={-1} className="on-light relative overflow-hidden py-28 md:py-40 bg-[linear-gradient(180deg,#ffffff,#eaf2ff)]">
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_50%_50%_at_50%_30%,rgba(47,107,255,.2),transparent_70%)]" />
      <div className="relative mx-auto max-w-[1280px] px-6 md:px-10">
        <div className="grid items-center gap-16 lg:grid-cols-2">
          <div>
            <SectionHeading eyebrow="Trust & privacy">
              <SplitLines
                className="text-[clamp(2.2rem,4.6vw,4.2rem)] leading-[1.02] font-medium tracking-[-0.03em]"
                lines={[
                  'Your Interviews.',
                  'Your Data.',
                  <span key="a" className="serif-i text-grad">
                    Your Trust.
                  </span>,
                ]}
              />
            </SectionHeading>
            <p className="mt-8 max-w-md rounded-xl border border-dashed border-violet/40 p-4 text-[12.5px] leading-relaxed text-mist/60">
              We don’t display unverified compliance badges here. Read our full{' '}
              <Link to="/why" className="font-semibold text-electric underline">
                fairness approach
              </Link>{' '}
              and{' '}
              <Link to="/privacy" className="font-semibold text-electric underline">
                Privacy Policy
              </Link>
              .
            </p>
          </div>

          <TiltCard max={10} className="relative mx-auto aspect-square w-full max-w-[460px]">
            <div className="absolute inset-0 grid place-items-center [transform-style:preserve-3d]">
              {[1, 0.78, 0.56].map((scale, idx) => (
                <div
                  key={scale}
                  className="absolute rounded-full border border-electric/30"
                  style={{
                    inset: `${(1 - scale) * 50}%`,
                    transform: `translateZ(${idx * 20}px)`,
                    animation: `pulse-ring ${5 + idx * 2}s ease-out ${idx * -1.5}s infinite`,
                  }}
                />
              ))}
              <div
                className="absolute inset-[8%] rounded-full border border-dashed border-electric/30"
                style={{ animation: 'spin2 40s linear infinite' }}
              />
              <svg
                viewBox="0 0 120 140"
                className="relative h-[56%] drop-shadow-[0_0_40px_rgba(94,242,255,.5)]"
                style={{ transform: 'translateZ(60px)', animation: 'floaty 6s ease-in-out infinite' }}
                aria-label="Privacy Shield"
              >
                <defs>
                  <linearGradient id="sec_sh" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0" stopColor="#8ec5ff" stopOpacity=".9" />
                    <stop offset="1" stopColor="#2f6bff" stopOpacity=".25" />
                  </linearGradient>
                </defs>
                <path d="M60 6 L108 24 V68 C108 100 86 124 60 134 C34 124 12 100 12 68 V24 Z" fill="url(#sec_sh)" stroke="#5ef2ff" strokeWidth="1.5" />
                <path d="M60 14 L100 29 V68 C100 94 82 114 60 123 C38 114 20 94 20 68 V29 Z" fill="none" stroke="#fff" strokeOpacity=".25" />
                <rect x="44" y="62" width="32" height="26" rx="4" fill="#0a2a86" stroke="#5ef2ff" />
                <path d="M50 62 v-8 a10 10 0 0 1 20 0 v8" fill="none" stroke="#5ef2ff" strokeWidth="2.5" />
                <circle cx="60" cy="75" r="3" fill="#5ef2ff" />
              </svg>
            </div>
          </TiltCard>
        </div>

        <div className="mt-20 grid gap-px overflow-hidden rounded-2xl border border-[#cfe0fb] bg-white/10 md:grid-cols-2 lg:grid-cols-4">
          {PRIVACY_CARDS.map((item, idx) => {
            const Icon = item.i
            return (
              <FadeUp key={item.t} delay={idx * 0.08} className="group bg-white p-7 transition-colors hover:bg-[#eef5ff]">
                <Icon size={22} className="text-cyan transition-transform duration-500 group-hover:scale-110" />
                <h3 className="mt-6 text-lg font-medium tracking-tight">{item.t}</h3>
                <p className="mt-2 text-[14px] leading-relaxed text-mist/65">{item.d}</p>
              </FadeUp>
            )
          })}
        </div>
      </div>
    </section>
  )
}

/* ───────────────────────────── BAND 9: PRICING ───────────────────────────── */
export function PricingBand() {
  return (
    <section id="pricing" tabIndex={-1} className="on-light relative py-24 md:py-32 bg-[linear-gradient(180deg,#eaf2ff,#f6faff)]">
      <div className="mx-auto max-w-[1280px] px-6 md:px-10">
        <div className="grid gap-10 md:grid-cols-[1fr_1.4fr] md:items-end">
          <div>
            <div className="eyebrow mb-5">Pricing</div>
            <SplitLines
              className="text-[clamp(2rem,3.6vw,3.2rem)] leading-[1.05] font-medium tracking-[-0.025em]"
              lines={[
                'Simple plans,',
                <span key="a" className="serif-i text-grad">
                  built for growth.
                </span>,
              ]}
            />
          </div>

          <FadeUp className="grid gap-4 sm:grid-cols-2">
            {(
              [
                ['Candidates', '₹0 first AI interview & Career Report', '/pricing'],
                ['Recruiters & enterprise', 'Flexible hiring workspaces & rubrics', '/pricing?tab=organizations'],
              ] as const
            ).map(([tier, summary, href]) => (
              <Link
                key={tier}
                to={href}
                className="glass rounded-2xl p-6 block hover:border-electric/50 transition-colors"
              >
                <div className="font-mono text-[10px] tracking-widest text-cyan">{tier.toUpperCase()}</div>
                <div className="mt-4 text-xl font-light text-[#0a1a4a]">{summary}</div>
                <div className="mt-3 inline-block rounded border border-dashed border-violet/50 px-2 py-0.5 font-mono text-[9px] tracking-widest text-violet">
                  VIEW PLANS →
                </div>
              </Link>
            ))}
            <div className="sm:col-span-2 flex flex-wrap gap-4">
              <MagneticButton variant="ghost" to="/pricing">
                Compare Plans &amp; Pricing
              </MagneticButton>
              <MagneticButton variant="ghost" to="/contact?demo=1">
                Request a Demo
              </MagneticButton>
            </div>
          </FadeUp>
        </div>
      </div>
    </section>
  )
}

/* ───────────────────────────── BAND 10: PORTAL FINALE ───────────────────────────── */
export function PortalBand() {
  const secRef = useRef<HTMLElement | null>(null)
  const mobile = useIsMobile()
  const reduced = usePrefersReducedMotion()
  const { ref: viewRef, seen, visible } = useInViewObserver('400px')

  useEffect(() => {
    if (reduced) {
      portalScrollState.v = 1
      return
    }
    const onScroll = () => {
      if (!secRef.current) return
      const rect = secRef.current.getBoundingClientRect()
      const vp = window.innerHeight
      const start = vp * 0.85
      const end = vp * 0.15
      portalScrollState.v = clamp01((start - rect.top) / Math.max(1, start - end))
    }
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
    }
  }, [reduced])

  return (
    <section id="final" ref={secRef} tabIndex={-1} className="relative flex min-h-[110svh] items-center py-32 justify-center overflow-hidden">
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_60%_60%_at_50%_50%,#1d4ed8_0%,#0a2a86_55%,#051a58_100%)]" />
      <div ref={viewRef} className="absolute inset-0" aria-hidden="true">
        {seen && (
          <Suspense fallback={null}>
            <PortalScene mobile={mobile} reduced={reduced} active={visible} />
          </Suspense>
        )}
      </div>
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_40%_40%_at_50%_50%,rgba(7,28,99,.7),transparent_70%)]" />

      <div className="relative z-10 mx-auto max-w-[820px] px-6 text-center">
        <div className="eyebrow mb-6">The next step</div>
        <SplitLines
          className="text-[clamp(2.6rem,6.4vw,5.8rem)] leading-[0.98] font-medium tracking-[-0.035em]"
          lines={[
            'Your Next',
            <span key="a" className="serif-i text-grad">
              Opportunity
            </span>,
            'Starts Here.',
          ]}
        />
        <p className="mx-auto mt-8 max-w-[520px] text-[17px] leading-relaxed text-mist/85">
          Meet your AI interviewer. Discover your potential. Take the next step toward your future.
        </p>

        <div className="mt-10 flex flex-wrap justify-center gap-4">
          <MagneticButton variant="light" to="/signup" state={{ explicitSignup: true }}>
            Start Your Interview
          </MagneticButton>
          <MagneticButton variant="ghost" to="/organizations/signup">
            Get Started as a Recruiter
          </MagneticButton>
        </div>

        <div className="mx-auto mt-14 max-w-[480px]" style={{ animation: 'floaty 8s ease-in-out infinite' }}>
          <CareerPreviewCard dark />
        </div>
      </div>
    </section>
  )
}

export function LandingFooter() {
  return <MarketingFooter onHomeClick={() => smoothScrollToId('home')} />
}
