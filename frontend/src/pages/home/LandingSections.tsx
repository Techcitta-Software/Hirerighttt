import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { BrandLogo } from '../../components/BrandLogo'
import {
  AudioLinesIcon,
  BrainCircuitIcon,
  ChartLineIcon,
  CheckIcon,
  ChevronDownIcon,
  EyeIcon,
  EyeOffIcon,
  FileTextIcon,
  FileUpIcon,
  LoaderCircleIcon,
  LockIcon,
  Maximize2Icon,
  MenuIcon,
  MicIcon,
  QuoteIcon,
  ScaleIcon,
  SearchIcon,
  ShieldCheckIcon,
  SlidersHorizontalIcon,
  SmallBrandRingsIcon,
  SparklesIcon,
  TrendingUpIcon,
  UsersIcon,
  XIcon,
} from './LandingIcons'
import {
  CareerPreviewCard,
  CountUp,
  EqualizerBars,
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
      <header className="fixed top-0 inset-x-0 z-50 flex justify-center px-4 pt-4">
        <nav
          aria-label="Primary"
          className={`flex w-full max-w-[1280px] items-center justify-between rounded-full px-5 py-2.5 md:px-7 transition-all duration-700 bg-white border border-[#cfe0fb] ${
            scrolled
              ? 'shadow-[0_20px_60px_-20px_rgba(10,42,134,.55)]'
              : 'shadow-[0_10px_40px_-18px_rgba(10,42,134,.45)]'
          }`}
        >
          <BrandLogo
            to="/"
            size="md"
            showTagline
            className="inline-flex items-center px-1"
            onClick={() => smoothScrollToId('home')}
          />

          <ul className="hidden lg:flex items-center gap-8 text-[13.5px] text-[#34508a]">
            {NAV_ITEMS.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  className="nav-link py-1 hover:text-[#0a1a4a] transition-colors cursor-pointer"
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
              className="hidden sm:block nav-link text-[13.5px] text-[#34508a] hover:text-[#0a1a4a] px-2 cursor-pointer"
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
        <SectionHeading eyebrow="01 — Why teams switch">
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
            <div className="eyebrow mb-4">02 — How it works</div>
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

/* ───────────────────────────── BAND 3: 9 BENTO FEATURES ───────────────────────────── */
const SMOOTH_3D = 'transition-transform duration-700 ease-[cubic-bezier(.2,.8,.2,1)]'
const zStyle = (z: number) => ({ transform: `translateZ(${z}px)` })

function VisualOrbitOrb() {
  return (
    <div className="relative h-full w-full [transform-style:preserve-3d] [perspective:900px]">
      <div className="absolute inset-0 grid place-items-center [transform-style:preserve-3d] [transform:rotateX(62deg)] group-hover:[transform:rotateX(52deg)] transition-transform duration-700">
        {[260, 200, 140, 80].map((size, idx) => (
          <div
            key={size}
            className="absolute rounded-full border border-cyan/40"
            style={{
              width: size,
              height: size,
              ...zStyle(idx * 6),
              animation: `floaty ${5 + idx}s ease-in-out ${-idx}s infinite`,
            }}
          />
        ))}
      </div>
      <div className="absolute left-1/2 top-1/2 h-16 w-16 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[radial-gradient(circle_at_30%_30%,#fff,#5ef2ff_35%,#2f6bff_80%)] shadow-[0_0_60px_10px_rgba(94,242,255,.55)] group-hover:scale-125 transition-transform duration-700" />
      <div className="absolute inset-x-8 bottom-6 h-10 opacity-80">
        <EqualizerBars bars={40} className="h-full" />
      </div>
    </div>
  )
}

function VisualResumeCard() {
  return (
    <div className="relative h-full grid place-items-center [transform-style:preserve-3d]">
      <div className={`relative h-44 w-32 rounded-lg glass p-3 [transform:rotateY(-18deg)_rotateX(8deg)] group-hover:[transform:rotateY(-6deg)_rotateX(2deg)] ${SMOOTH_3D}`}>
        {[90, 70, 85, 50, 80, 60].map((w, idx) => (
          <div key={idx} className="mb-2 h-1.5 rounded bg-white/20" style={{ width: `${w}%` }} />
        ))}
        <div
          className="absolute inset-x-0 h-10 bg-gradient-to-b from-transparent via-cyan/30 to-transparent"
          style={{ animation: 'scan 3s ease-in-out infinite' }}
        />
        <span
          className="absolute -right-6 top-6 rounded-full border border-cyan/60 bg-[#0a2a86] px-2 py-0.5 text-[9px] text-cyan"
          style={zStyle(40)}
        >
          Leadership
        </span>
        <span
          className="absolute -left-7 bottom-8 rounded-full border border-electric/70 bg-[#0a2a86] px-2 py-0.5 text-[9px] text-sky"
          style={zStyle(30)}
        >
          Python
        </span>
      </div>
    </div>
  )
}

function VisualQuestionCards() {
  return (
    <div className="relative h-full grid place-items-center [transform-style:preserve-3d]">
      {['Why event sourcing?', 'Tell me about a failed launch.', 'How do you coach juniors?'].map((q, idx) => (
        <div
          key={q}
          className={`absolute w-56 rounded-xl glass px-4 py-3 text-[12px] ${SMOOTH_3D} ${
            idx === 0 ? '!border-cyan/50 text-white' : 'text-mist/70'
          }`}
          style={{
            transform: `translateY(${(idx - 1) * 40}px) translateZ(${-idx * 30}px) rotateX(10deg) scale(${1 - idx * 0.06})`,
          }}
        >
          <span className="mr-2 font-mono text-[9px] text-cyan">Q{idx + 1}</span>
          {q}
        </div>
      ))}
    </div>
  )
}

function VisualVoiceMic() {
  return (
    <div className="relative h-full flex flex-col items-center justify-center gap-6">
      <div className="relative grid h-16 w-16 place-items-center rounded-full bg-gradient-to-b from-[#4b83ff] to-[#2250e0] shadow-[0_0_40px_rgba(47,107,255,.7)]">
        <span className="absolute inset-0 rounded-full border border-cyan animate-[pulse-ring_2s_infinite]" />
        <span className="absolute inset-0 rounded-full border border-cyan animate-[pulse-ring_2s_.7s_infinite]" />
        <MicIcon size={24} />
      </div>
      <EqualizerBars bars={36} className="h-12 w-full max-w-[260px]" />
    </div>
  )
}

function VisualRubricBars() {
  return (
    <div className="relative h-full grid place-items-center">
      <div className={`w-72 space-y-3 [transform:rotateX(14deg)_rotateY(-10deg)] group-hover:[transform:rotateX(4deg)_rotateY(-3deg)] ${SMOOTH_3D}`}>
        {(
          [
            ['Clarity', 86],
            ['Depth', 74],
            ['Relevance', 92],
          ] as const
        ).map(([k, v], idx) => (
          <div key={k} className="glass rounded-lg px-4 py-3" style={zStyle(idx * 14)}>
            <div className="flex justify-between text-[11px]">
              <span>{k}</span>
              <span className="font-mono text-cyan">{v}</span>
            </div>
            <div className="mt-2 h-1 rounded bg-white/10">
              <div className="h-full rounded bg-gradient-to-r from-electric to-cyan" style={{ width: `${v}%` }} />
            </div>
          </div>
        ))}
        <div className="flex items-center gap-2 text-[11px] text-cyan">
          <CheckIcon size={14} /> Sample rubric scoring
        </div>
      </div>
    </div>
  )
}

function VisualRadar() {
  const vals = [0.9, 0.62, 0.8, 0.55, 0.85]
  const pt = (r: number, i: number) =>
    `${100 + r * 70 * Math.sin((i * 2 * Math.PI) / 5)},${100 - r * 70 * Math.cos((i * 2 * Math.PI) / 5)}`
  return (
    <svg viewBox="0 0 200 200" className="mx-auto h-full max-h-52 group-hover:scale-110 transition-transform duration-700" aria-hidden="true">
      {[0.33, 0.66, 1].map((s) => (
        <polygon key={s} points={vals.map((_, idx) => pt(s, idx)).join(' ')} fill="none" stroke="rgba(142,197,255,.25)" />
      ))}
      {vals.map((_, idx) => {
        const [x, y] = pt(1, idx).split(',')
        return <line key={idx} x1="100" y1="100" x2={x} y2={y} stroke="rgba(142,197,255,.2)" />
      })}
      <polygon points={vals.map((v, idx) => pt(v, idx)).join(' ')} fill="rgba(47,107,255,.35)" stroke="#5ef2ff" strokeWidth="1.5" />
      {vals.map((v, idx) => {
        const [x, y] = pt(v, idx).split(',')
        return <circle key={idx} cx={x} cy={y} r="3" fill="#fff" />
      })}
    </svg>
  )
}

function VisualCommandLayers() {
  return (
    <div className="relative h-full grid place-items-center [transform-style:preserve-3d]">
      {[0, 1, 2].map((idx) => (
        <div
          key={idx}
          className={`absolute h-24 w-48 rounded-lg glass p-2.5 ${SMOOTH_3D}`}
          style={{ transform: `translateY(${idx * 14 - 14}px) translateZ(${idx * 14}px) rotateX(55deg) rotateZ(-20deg)` }}
        >
          <div className="flex gap-1.5">
            {[1, 2, 3].map((k) => (
              <div key={k} className="h-1 flex-1 rounded bg-cyan/50" />
            ))}
          </div>
          <div className="mt-2 grid grid-cols-3 gap-1.5">
            {Array.from({ length: 6 }).map((_, cell) => (
              <div key={cell} className="h-5 rounded bg-white/10" />
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

function VisualPipelineCols() {
  return (
    <div className="grid h-full grid-cols-3 gap-2 content-center">
      {['Applied', 'Interviewed', 'Shortlist'].map((col, idx) => (
        <div key={col} className="rounded-lg bg-white/[.04] p-2">
          <div className="mb-2 font-mono text-[8px] tracking-widest text-mist/50">{col.toUpperCase()}</div>
          {Array.from({ length: 3 - idx }).map((_, rIdx) => (
            <div key={rIdx} className={`mb-1.5 flex items-center gap-1.5 rounded bg-white/10 p-1.5 ${SMOOTH_3D} group-hover:translate-x-1`}>
              <span className="h-4 w-4 rounded-full bg-gradient-to-br from-sky to-electric" />
              <span className="h-1 flex-1 rounded bg-white/30" />
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

function VisualReportStack() {
  return (
    <div className="relative h-full grid place-items-center [transform-style:preserve-3d]">
      {[2, 1, 0].map((idx) => (
        <div
          key={idx}
          className={`absolute h-36 w-28 rounded-lg ${idx === 0 ? 'glass' : 'bg-white/5 border border-white/10'} ${SMOOTH_3D}`}
          style={{ transform: `translateX(${idx * -14}px) translateZ(${-idx * 18}px) rotateY(-16deg)` }}
        >
          {idx === 0 && (
            <div className="p-3">
              <FileTextIcon size={14} className="text-cyan" />
              <div className="mt-3 space-y-1.5">
                {[100, 80, 90, 60].map((w, rIdx) => (
                  <div key={rIdx} className="h-1 rounded bg-white/25" style={{ width: `${w}%` }} />
                ))}
              </div>
              <div className="absolute -bottom-3 -right-3 grid h-9 w-9 place-items-center rounded-full bg-gradient-to-br from-electric to-cyan shadow-[0_0_20px_rgba(94,242,255,.6)]">
                <CheckIcon size={16} />
              </div>
            </div>
          )}
        </div>
      ))}
    </div>
  )
}

const FEATURES_BENTO = [
  {
    n: '01',
    t: 'AI-Powered Interviews',
    d: 'A voice-first interviewer that holds a natural, adaptive conversation — listening, probing and following up like a thoughtful human panel.',
    v: <VisualOrbitOrb />,
    span: 'lg:col-span-7 lg:row-span-2',
    h: 'min-h-[360px] lg:min-h-[420px]',
  },
  {
    n: '02',
    t: 'Resume Intelligence',
    d: 'Skills, impact and career trajectory extracted and understood in context.',
    v: <VisualResumeCard />,
    span: 'lg:col-span-5',
    h: 'h-44',
  },
  {
    n: '03',
    t: 'Personalized Questions',
    d: 'No two interviews are the same. Questions are generated from the person in front of it.',
    v: <VisualQuestionCards />,
    span: 'lg:col-span-5',
    h: 'h-44',
  },
  {
    n: '04',
    t: 'Real-Time Voice Conversations',
    d: 'Speak naturally and get natural responses, with live transcription alongside.',
    v: <VisualVoiceMic />,
    span: 'lg:col-span-4',
    h: 'h-44',
  },
  {
    n: '05',
    t: 'Intelligent Answer Evaluation',
    d: 'Each answer is assessed against transparent criteria, with the reasoning attached.',
    v: <VisualRubricBars />,
    span: 'lg:col-span-4',
    h: 'h-44',
  },
  {
    n: '06',
    t: 'Interview Performance Analytics',
    d: 'See strengths and growth areas across communication, depth and relevance.',
    v: <VisualRadar />,
    span: 'lg:col-span-4',
    h: 'h-44',
  },
  {
    n: '07',
    t: 'Recruiter Dashboard',
    d: 'A single command view of every role, interview and signal.',
    v: <VisualCommandLayers />,
    span: 'lg:col-span-5',
    h: 'h-40',
  },
  {
    n: '08',
    t: 'Candidate Management',
    d: 'Move people through your pipeline with context that travels with them.',
    v: <VisualPipelineCols />,
    span: 'lg:col-span-4',
    h: 'h-40',
  },
  {
    n: '09',
    t: 'AI Interview Reports',
    d: 'Shareable, structured reports that make decisions faster.',
    v: <VisualReportStack />,
    span: 'lg:col-span-3',
    h: 'h-40',
  },
]

export function FeaturesBand() {
  return (
    <section id="features" tabIndex={-1} className="relative overflow-hidden py-28 md:py-40 bg-[linear-gradient(180deg,#f6faff,#e4efff)]">
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_60%_40%_at_20%_10%,rgba(47,107,255,.14),transparent),radial-gradient(ellipse_50%_40%_at_90%_80%,rgba(94,242,255,.12),transparent)]" />
      <div className="relative mx-auto max-w-[1280px] px-6 md:px-10">
        <div className="on-light flex flex-col gap-10 md:flex-row md:items-end md:justify-between">
          <SectionHeading eyebrow="03 — Features">
            <SplitLines
              className="text-[clamp(2.2rem,5vw,4.4rem)] leading-[1.02] font-medium tracking-[-0.03em]"
              lines={[
                'Nine ways it',
                <span key="a" className="serif-i text-grad">
                  listens closer.
                </span>,
              ]}
            />
          </SectionHeading>
          <FadeUp className="max-w-sm text-[15px] leading-relaxed text-mist/65 flex gap-3">
            <ShieldCheckIcon className="shrink-0 text-cyan mt-1" size={18} />
            One platform for candidates who want to be understood and recruiters who want signal, not noise.
          </FadeUp>
        </div>

        <div className="mt-16 grid gap-4 lg:grid-cols-12">
          {FEATURES_BENTO.map((card, idx) => (
            <FadeUp key={card.n} delay={(idx % 3) * 0.08} className={card.span}>
              <TiltCard className="h-full" max={5}>
                <article className="group relative border border-white/15 bg-gradient-to-br from-[#1c4cc8] to-[#0a2a86] shadow-[0_30px_70px_-30px_rgba(10,42,134,.7)] flex h-full flex-col overflow-hidden rounded-[22px] p-6 md:p-7 [transform-style:preserve-3d]">
                  <div
                    className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-500 group-hover:opacity-100"
                    style={{
                      background:
                        'radial-gradient(400px circle at var(--mx,50%) var(--my,50%), rgba(94,242,255,.12), transparent 60%)',
                    }}
                  />
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[11px] tracking-[.2em] text-sky/60">{card.n}</span>
                    {idx === 6 && <UsersIcon size={16} className="text-sky/60" />}
                  </div>
                  <div className={`relative my-4 flex-1 ${card.h}`}>{card.v}</div>
                  <h3 className="text-[22px] font-medium leading-tight tracking-[-0.015em]" style={zStyle(20)}>
                    {card.t}
                  </h3>
                  <p className="mt-2 max-w-md text-[14.5px] leading-relaxed text-mist/70">{card.d}</p>
                </article>
              </TiltCard>
            </FadeUp>
          ))}
        </div>
      </div>
    </section>
  )
}

/* ───────────────────────────── BAND 4: INTERACTIVE EXPERIENCE ROOM ───────────────────────────── */
const INTERVIEW_TURNS = [
  {
    q: 'You led a payments migration last year. What was the hardest trade-off?',
    a: 'We chose to keep the legacy ledger read-only for a quarter, which slowed new features but removed the risk of double-writes.',
  },
  {
    q: 'Interesting — how did you convince the team that slower was safer?',
    a: 'I ran a small simulation of failure cases and walked product through the numbers, then agreed on explicit exit criteria.',
  },
  {
    q: 'Let’s zoom out. How do you coach engineers through that kind of decision?',
    a: 'I ask them to write the decision record first, then challenge it together, so the reasoning is theirs.',
  },
] as const

function TypeWriter({ text, speed = 22, run }: { text: string; speed?: number; run: boolean }) {
  const [pos, setPos] = useState(0)
  useEffect(() => {
    setPos(0)
  }, [text])
  useEffect(() => {
    if (!run || pos >= text.length) return
    const id = setTimeout(() => setPos((p) => p + 1), speed)
    return () => clearTimeout(id)
  }, [pos, text, speed, run])

  return (
    <>
      {text.slice(0, pos)}
      <span className="ml-0.5 inline-block h-[1em] w-[2px] translate-y-[2px] bg-cyan" style={{ animation: 'blink 1s steps(1) infinite' }} />
    </>
  )
}

export function ExperienceBand() {
  const secRef = useRef<HTMLElement | null>(null)
  const cardRef = useRef<HTMLDivElement | null>(null)
  const reduced = usePrefersReducedMotion()
  const { ref: viewRef, visible } = useInViewObserver('0px')
  const [turnIdx, setTurnIdx] = useState(0)
  const [phase, setPhase] = useState<'ask' | 'listen' | 'think'>('ask')

  useEffect(() => {
    if (reduced) return
    const onScroll = () => {
      if (!secRef.current || !cardRef.current) return
      const rect = secRef.current.getBoundingClientRect()
      const vp = window.innerHeight
      const start = vp * 0.8
      const end = vp * 0.15
      const p = clamp01((start - rect.top) / Math.max(1, start - end))
      cardRef.current.style.transform = `rotateX(${24 * (1 - p)}deg) translateY(${100 * (1 - p)}px) scale(${0.88 + 0.12 * p})`
    }
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
    }
  }, [reduced])

  useEffect(() => {
    if (!visible) return
    const dur = reduced ? 9000 : phase === 'ask' ? 4200 : phase === 'listen' ? 5000 : 2200
    const id = setTimeout(() => {
      if (phase === 'ask') setPhase('listen')
      else if (phase === 'listen') setPhase('think')
      else {
        setTurnIdx((i) => (i + 1) % INTERVIEW_TURNS.length)
        setPhase('ask')
      }
    }, dur)
    return () => clearTimeout(id)
  }, [phase, visible, reduced])

  const cur = INTERVIEW_TURNS[turnIdx]

  return (
    <section ref={secRef} id="experience" tabIndex={-1} className="relative overflow-hidden py-28 md:py-40">
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_90%_60%_at_50%_30%,#2459e0_0%,#0a2a86_50%,#071c63_90%)]" />
      <StarfieldCanvas count={40} />
      <div className="relative mx-auto max-w-[1280px] px-6 md:px-10 text-center">
        <div className="eyebrow mb-6">04 — The experience</div>
        <SplitLines
          className="mx-auto max-w-[1000px] text-[clamp(2.2rem,5.4vw,5rem)] leading-[1.02] font-medium tracking-[-0.035em]"
          lines={[
            'Not Just an Interview.',
            <span key="b" className="serif-i text-grad">
              An Intelligent Conversation.
            </span>,
          ]}
        />
      </div>

      <div ref={viewRef} className="relative mx-auto mt-16 max-w-[1180px] px-4 md:px-10 [perspective:1800px]">
        <div
          ref={cardRef}
          className="relative overflow-hidden rounded-[26px] glass shadow-[0_80px_160px_-40px_rgba(47,107,255,.5)] [transform-style:preserve-3d]"
        >
          <div className="flex items-center gap-2 border-b border-white/10 px-5 py-3">
            <span className="h-2.5 w-2.5 rounded-full bg-white/20" />
            <span className="h-2.5 w-2.5 rounded-full bg-white/20" />
            <span className="h-2.5 w-2.5 rounded-full bg-white/20" />
            <span className="ml-4 font-mono text-[10px] tracking-widest text-mist/50">
              INTERVIEW · SENIOR ENGINEER · SAMPLE SESSION
            </span>
            <span className="ml-auto flex items-center gap-2 font-mono text-[10px] text-cyan">
              <span className="h-1.5 w-1.5 rounded-full bg-red-400 animate-pulse" />
              REC 04:12
            </span>
          </div>

          <div className="grid md:grid-cols-[1.05fr_1.4fr]">
            <div className="relative grid min-h-[320px] place-items-center overflow-hidden border-b border-white/10 md:border-b-0 md:border-r">
              <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_40%,rgba(47,107,255,.35),transparent_65%)]" />
              <svg viewBox="0 0 300 340" className="relative h-[300px] w-[270px]" aria-label="Holographic AI interviewer">
                <defs>
                  <linearGradient id="exp_hb" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" stopColor="#8ec5ff" stopOpacity=".95" />
                    <stop offset="1" stopColor="#2f6bff" stopOpacity=".12" />
                  </linearGradient>
                  <pattern id="exp_sl" width="4" height="4" patternUnits="userSpaceOnUse">
                    <rect width="4" height="1.4" fill="#071c63" opacity=".55" />
                  </pattern>
                  <radialGradient id="exp_ha">
                    <stop offset="0" stopColor="#5ef2ff" stopOpacity=".5" />
                    <stop offset="1" stopColor="#5ef2ff" stopOpacity="0" />
                  </radialGradient>
                </defs>
                <circle cx="150" cy="130" r="120" fill="url(#exp_ha)" />
                <g style={{ animation: 'floaty 6s ease-in-out infinite' }}>
                  <ellipse cx="150" cy="118" rx="52" ry="66" fill="url(#exp_hb)" stroke="#5ef2ff" strokeOpacity=".8" />
                  <rect x="138" y="176" width="24" height="40" fill="url(#exp_hb)" />
                  <path
                    d="M30 330 C30 250 80 218 150 212 C220 218 270 250 270 330 Z"
                    fill="url(#exp_hb)"
                    stroke="#5ef2ff"
                    strokeOpacity=".6"
                  />
                  <rect
                    x="110"
                    y="112"
                    width="80"
                    height="3"
                    rx="1.5"
                    fill="#5ef2ff"
                    style={{
                      transformOrigin: '150px 113px',
                      animation: phase === 'ask' ? 'wv 0.5s ease-in-out infinite alternate' : undefined,
                    }}
                  />
                  <rect x="10" y="0" width="280" height="340" fill="url(#exp_sl)" />
                </g>
                <circle
                  cx="150"
                  cy="130"
                  r="132"
                  fill="none"
                  stroke="#5ef2ff"
                  strokeOpacity=".25"
                  strokeDasharray="2 8"
                  style={{ transformOrigin: '150px 130px', animation: 'spin 24s linear infinite' }}
                />
              </svg>

              <div className="absolute bottom-4 left-4 right-4 flex items-center justify-between">
                <span className="glass rounded-full px-3 py-1 font-mono text-[10px] tracking-widest text-sky">
                  AI INTERVIEWER
                </span>
                <span className="font-mono text-[10px] text-cyan">
                  {phase === 'ask' ? 'SPEAKING' : phase === 'listen' ? 'LISTENING' : 'EVALUATING'}
                </span>
              </div>
            </div>

            <div className="flex min-h-[420px] flex-col p-6 md:p-8 text-left">
              <div className="flex-1 space-y-5">
                <AnimatePresence mode="wait">
                  <motion.div
                    key={`q${turnIdx}`}
                    initial={{ opacity: 0, y: 16 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -10 }}
                    transition={{ duration: 0.45 }}
                  >
                    <div className="mb-2 flex items-center gap-2 font-mono text-[10px] tracking-widest text-cyan">
                      <SparklesIcon size={12} /> QUESTION {turnIdx + 1} · GENERATED FROM RESUME
                    </div>
                    <p className="text-[clamp(1.1rem,1.9vw,1.5rem)] leading-snug tracking-tight">
                      <TypeWriter text={cur.q} run={phase === 'ask' && visible} speed={18} />
                    </p>
                  </motion.div>
                </AnimatePresence>

                <AnimatePresence>
                  {phase !== 'ask' && (
                    <motion.div
                      key={`a${turnIdx}`}
                      initial={{ opacity: 0, y: 16 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0 }}
                      className="ml-auto max-w-[88%] rounded-2xl rounded-br-sm border border-electric/40 bg-electric/15 px-4 py-3"
                    >
                      <div className="mb-1 font-mono text-[10px] tracking-widest text-sky/70">
                        CANDIDATE · LIVE TRANSCRIPT
                      </div>
                      <p className="text-[15px] leading-relaxed text-mist">
                        <TypeWriter text={cur.a} run={phase === 'listen' && visible} speed={20} />
                      </p>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              <div className="mt-6 flex items-center gap-4 rounded-2xl border border-white/10 bg-black/20 px-4 py-3">
                <div
                  className={`grid h-10 w-10 shrink-0 place-items-center rounded-full transition-colors ${
                    phase === 'listen' ? 'bg-electric shadow-[0_0_30px_rgba(47,107,255,.8)]' : 'bg-white/10'
                  }`}
                >
                  <MicIcon size={18} />
                </div>
                <EqualizerBars bars={44} active={phase === 'listen'} className="h-9 flex-1" />
                <div className="hidden w-32 shrink-0 text-right font-mono text-[10px] tracking-widest text-mist/60 sm:block">
                  {phase === 'think' ? (
                    <span className="inline-flex items-center gap-1.5 text-cyan">
                      <LoaderCircleIcon size={12} className="animate-spin" /> NEXT QUESTION…
                    </span>
                  ) : phase === 'listen' ? (
                    'MIC ACTIVE'
                  ) : (
                    'STANDBY'
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
        <p className="mt-5 text-center font-mono text-[10px] tracking-widest text-mist/40">
          ILLUSTRATIVE SAMPLE INTERVIEW — NOT REAL CANDIDATE DATA
        </p>
      </div>
    </section>
  )
}

/* ───────────────────────────── BAND 5: FOR CANDIDATES ───────────────────────────── */
const SAMPLE_SKILLS = [
  ['System design', 86],
  ['Communication', 92],
  ['Leadership', 71],
  ['TypeScript', 88],
] as const

export function CandidatesBand() {
  return (
    <section id="candidates" tabIndex={-1} className="relative overflow-hidden py-28 md:py-40 text-[#0a1a4a]">
      <div className="absolute inset-0 bg-[linear-gradient(180deg,#071c63_0%,#dbe9ff_14%,#f4f9ff_45%,#e3efff_100%)]" />
      <div className="absolute -right-40 top-20 h-[560px] w-[560px] rounded-full bg-sky/50 blur-[120px]" />
      <div className="absolute -left-32 bottom-10 h-[460px] w-[460px] rounded-full bg-cyan/30 blur-[120px]" />

      <div className="relative mx-auto grid max-w-[1280px] items-center gap-16 px-6 md:px-10 lg:grid-cols-[1fr_1.15fr]">
        <div className="pt-16">
          <SectionHeading
            light
            eyebrow="05 — For candidates"
            sub="FynTalent listens to the whole story — your experience, your thinking, the way you explain it — and gives you honest, useful feedback every time."
          >
            <SplitLines
              className="text-[clamp(2.2rem,4.6vw,4.2rem)] leading-[1.02] font-medium tracking-[-0.03em] text-[#071436]"
              lines={[
                'Show Your Potential.',
                <span key="a" className="serif-i text-electric">
                  Not Just Your Resume.
                </span>,
              ]}
            />
          </SectionHeading>

          <ul className="mt-8 space-y-3 text-[15px]">
            {[
              'Practice-friendly, judgement-free interviews',
              'Questions built around your own experience',
              'Clear feedback you can act on',
            ].map((point) => (
              <li key={point} className="flex items-center gap-3">
                <span className="grid h-5 w-5 place-items-center rounded-full bg-electric text-white">
                  <CheckIcon size={12} />
                </span>
                {point}
              </li>
            ))}
          </ul>

          <div className="mt-10 flex flex-wrap items-center gap-4">
            <MagneticButton to="/signup" state={{ explicitSignup: true }}>
              Start Your Journey
            </MagneticButton>
            <Link to="/career-view" className="text-[14px] font-semibold text-electric hover:underline">
              Explore 360° Career View →
            </Link>
          </div>

          <CareerPreviewCard className="mt-12 max-w-[460px]" />
        </div>

        <FadeUp>
          <TiltCard max={7} className="relative mx-auto h-[540px] w-full max-w-[560px]">
            <div className="absolute inset-0 [transform-style:preserve-3d]">
              <div className="glass-light absolute left-0 top-6 w-[62%] rounded-3xl p-5" style={zStyle(40)}>
                <div className="flex items-center gap-3">
                  <div className="h-12 w-12 rounded-full bg-gradient-to-br from-sky to-electric" />
                  <div>
                    <div className="font-medium">Alex Morgan</div>
                    <div className="text-[12px] text-[#4a6399]">Product Engineer · Sample profile</div>
                  </div>
                </div>
                <div className="mt-4 space-y-2">
                  {SAMPLE_SKILLS.map(([k, v]) => (
                    <div key={k}>
                      <div className="flex justify-between text-[11px]">
                        <span>{k}</span>
                        <span className="text-electric">{v}</span>
                      </div>
                      <div className="mt-1 h-1.5 rounded bg-[#d5e4ff]">
                        <div className="h-full rounded bg-gradient-to-r from-electric to-cyan" style={{ width: `${v}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div
                className="glass-light absolute right-0 top-0 w-[38%] rounded-2xl p-4"
                style={{ transform: 'translateZ(90px) rotate(4deg)', animation: 'floaty 7s ease-in-out infinite' }}
              >
                <div className="font-mono text-[9px] tracking-widest text-electric">RESUME</div>
                <div className="mt-3 space-y-1.5">
                  {[100, 80, 90, 60, 75, 85].map((w, idx) => (
                    <div key={idx} className="h-1.5 rounded bg-[#c6d9fb]" style={{ width: `${w}%` }} />
                  ))}
                </div>
              </div>

              <div
                className="glass-light absolute bottom-28 right-2 grid w-[44%] place-items-center rounded-3xl p-5"
                style={{ transform: 'translateZ(120px)', animation: 'floaty 8s ease-in-out -2s infinite' }}
              >
                <div className="relative h-24 w-24">
                  <svg viewBox="0 0 36 36" className="-rotate-90" aria-hidden="true">
                    <circle cx="18" cy="18" r="15" fill="none" stroke="#d5e4ff" strokeWidth="3" />
                    <circle
                      cx="18"
                      cy="18"
                      r="15"
                      fill="none"
                      stroke="#2f6bff"
                      strokeWidth="3"
                      strokeDasharray="70 94"
                      strokeLinecap="round"
                    />
                  </svg>
                  <div className="absolute inset-0 grid place-items-center text-2xl font-light">3/4</div>
                </div>
                <div className="mt-2 text-[11px] text-[#4a6399]">Interview progress</div>
              </div>

              <div
                className="glass-light absolute bottom-0 left-4 w-[52%] rounded-2xl p-4"
                style={{ transform: 'translateZ(60px)', animation: 'floaty 9s ease-in-out -4s infinite' }}
              >
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-mono tracking-widest text-electric">PERFORMANCE</span>
                  <TrendingUpIcon size={14} className="text-electric" />
                </div>
                <svg viewBox="0 0 200 60" className="mt-2 w-full" aria-hidden="true">
                  <path
                    d="M0 50 C30 45 40 30 70 32 S120 18 150 14 S185 6 200 4"
                    fill="none"
                    stroke="#2f6bff"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                  />
                  <path
                    d="M0 50 C30 45 40 30 70 32 S120 18 150 14 S185 6 200 4 V60 H0Z"
                    fill="rgba(47,107,255,.12)"
                  />
                </svg>
              </div>

              <div
                className="glass-light absolute bottom-48 left-[-4%] w-[48%] rounded-2xl p-3.5 text-[12px]"
                style={{ transform: 'translateZ(150px)', animation: 'floaty 6s ease-in-out -1s infinite' }}
              >
                <QuoteIcon size={14} className="text-electric" />
                <p className="mt-1 leading-snug">Great structure. Try opening with the outcome, then the story.</p>
              </div>
            </div>
          </TiltCard>
        </FadeUp>
      </div>
    </section>
  )
}

/* ───────────────────────────── BAND 6: FOR RECRUITERS ───────────────────────────── */
const SAMPLE_CANDIDATES = [
  { n: 'A. Rivera', r: 'Senior Backend', s: 88, tags: ['Go', 'Payments', 'Lead'] },
  { n: 'J. Chen', r: 'Full-stack', s: 81, tags: ['React', 'Node', 'Mentor'] },
  { n: 'M. Okafor', r: 'Platform', s: 79, tags: ['K8s', 'SRE', 'Cloud'] },
  { n: 'S. Patel', r: 'Data Eng.', s: 76, tags: ['Spark', 'SQL', 'ML'] },
] as const

export function RecruitersBand() {
  const boardRef = useRef<HTMLDivElement | null>(null)
  const mobile = useIsMobile()
  const reduced = usePrefersReducedMotion()

  useEffect(() => {
    if (mobile || reduced) return
    const onScroll = () => {
      if (!boardRef.current) return
      const rect = boardRef.current.getBoundingClientRect()
      const vp = window.innerHeight
      const start = vp * 0.9
      const end = vp * 0.25
      const p = clamp01((start - rect.top) / Math.max(1, start - end))
      boardRef.current.style.transform = `rotateX(${38 - p * 24}deg) rotateZ(${-6 + p * 4}deg) translateY(${60 * (1 - p)}px)`
    }
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
    }
  }, [mobile, reduced])

  return (
    <section id="recruiters" tabIndex={-1} className="relative overflow-hidden py-28 md:py-40">
      <div className="absolute inset-0 bg-[linear-gradient(180deg,#e3efff_0%,#1c4cc8_18%,#0d3aa8_60%,#071c63_100%)]" />
      <div className="absolute inset-x-0 bottom-0 h-[60%] opacity-40 [background-image:linear-gradient(rgba(94,242,255,.18)_1px,transparent_1px),linear-gradient(90deg,rgba(94,242,255,.18)_1px,transparent_1px)] [background-size:56px_56px] [mask-image:linear-gradient(0deg,#000,transparent)] [transform:perspective(600px)_rotateX(60deg)_scale(2.2)] origin-bottom" />

      <div className="relative mx-auto max-w-[1280px] px-6 md:px-10">
        <div className="pt-20 text-center">
          <SectionHeading
            align="center"
            eyebrow="06 — For recruiters"
            sub="A command center for modern hiring: every interview scored, every candidate explained, every decision backed by evidence."
          >
            <SplitLines
              className="text-[clamp(2.2rem,5vw,4.6rem)] leading-[1.02] font-medium tracking-[-0.03em]"
              lines={[
                'Find the Right Talent.',
                <span key="a" className="serif-i text-grad">
                  With Intelligence.
                </span>,
              ]}
            />
          </SectionHeading>
        </div>

        <div className="mt-20 [perspective:1800px]">
          <div
            ref={boardRef}
            className="mx-auto max-w-[1100px] rounded-[26px] border border-sky/20 bg-[#0b2f94]/80 p-4 shadow-[0_80px_160px_-40px_rgba(47,107,255,.6),0_0_0_1px_rgba(94,242,255,.08)] backdrop-blur-xl md:p-6 [transform-style:preserve-3d]"
            style={mobile ? undefined : { transform: 'rotateX(14deg) rotateZ(-2deg)' }}
          >
            <div className="flex flex-wrap items-center gap-3 border-b border-white/10 pb-4">
              <div className="flex flex-1 items-center gap-2 rounded-lg bg-white/5 px-3 py-2 text-[13px] text-mist/60">
                <SearchIcon size={14} /> Senior backend engineer · payments · 5+ yrs
              </div>
              <span className="flex items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-[12px] text-mist/70">
                <SlidersHorizontalIcon size={14} /> Filters
              </span>
              <span className="rounded-full bg-cyan/15 px-3 py-1 font-mono text-[10px] tracking-widest text-cyan">
                SAMPLE DATA
              </span>
            </div>

            <div className="mt-5 grid gap-4 lg:grid-cols-[1.5fr_1fr]">
              <div className="grid gap-3 sm:grid-cols-2">
                {SAMPLE_CANDIDATES.map((cand, idx) => (
                  <div
                    key={cand.n}
                    className="glass rounded-2xl p-4 transition-transform duration-500 hover:-translate-y-1"
                    style={mobile ? undefined : { transform: `translateZ(${idx % 2 ? 30 : 0}px)` }}
                  >
                    <div className="flex items-center gap-3">
                      <div className="h-10 w-10 rounded-full bg-gradient-to-br from-sky to-electric" />
                      <div className="flex-1">
                        <div className="text-[14px] font-medium">{cand.n}</div>
                        <div className="text-[11px] text-mist/60">{cand.r}</div>
                      </div>
                      <div className="text-right">
                        <div className="text-xl font-light text-cyan">{cand.s}</div>
                        <div className="font-mono text-[8px] text-mist/50">FIT</div>
                      </div>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {cand.tags.map((tag) => (
                        <span key={tag} className="rounded-full border border-white/15 px-2 py-0.5 text-[10px] text-mist/75">
                          {tag}
                        </span>
                      ))}
                    </div>
                    <div className="mt-3 h-1 rounded bg-white/10">
                      <div className="h-full rounded bg-gradient-to-r from-electric to-cyan" style={{ width: `${cand.s}%` }} />
                    </div>
                  </div>
                ))}
              </div>

              <div className="space-y-3">
                <div className="glass rounded-2xl p-4">
                  <div className="flex items-center gap-2 font-mono text-[10px] tracking-widest text-cyan">
                    <SparklesIcon size={12} /> AI INSIGHT
                  </div>
                  <p className="mt-2 text-[13px] leading-relaxed text-mist/85">
                    A. Rivera shows consistently strong reasoning on distributed-systems questions and explains
                    trade-offs clearly. Recommend a deeper technical round.
                  </p>
                </div>

                <div className="glass rounded-2xl p-4">
                  <div className="font-mono text-[10px] tracking-widest text-sky/70">COMPARISON</div>
                  {(
                    [
                      ['Communication', [88, 82, 76]],
                      ['Technical', [90, 79, 84]],
                      ['Collaboration', [78, 85, 74]],
                    ] as const
                  ).map(([metric, vals]) => (
                    <div key={metric} className="mt-2.5">
                      <div className="text-[11px] text-mist/70">{metric}</div>
                      <div className="mt-1 flex gap-1">
                        {vals.map((val, cIdx) => (
                          <div
                            key={cIdx}
                            className="h-1.5 rounded"
                            style={{ width: `${val / 3.2}%`, background: ['#5ef2ff', '#2f6bff', '#8a7bff'][cIdx] }}
                          />
                        ))}
                      </div>
                    </div>
                  ))}
                </div>

                <div className="glass flex items-end gap-1.5 rounded-2xl p-4 h-24">
                  {[30, 45, 38, 60, 52, 75, 68, 88].map((h, idx) => (
                    <div key={idx} className="flex-1 rounded-t bg-gradient-to-t from-electric to-cyan" style={{ height: `${h}%` }} />
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>

        <FadeUp className="mt-16 text-center">
          <MagneticButton to="/organizations">Explore Recruiter Platform</MagneticButton>
        </FadeUp>
      </div>
    </section>
  )
}

/* ───────────────────────────── BAND 7: 6 INTERACTIVE SPATIAL WINDOWS ───────────────────────────── */
function BrowserFrame({
  url,
  children,
  w = 520,
  h = 330,
}: {
  url: string
  children: ReactNode
  w?: number
  h?: number
}) {
  return (
    <div
      className="overflow-hidden rounded-xl border border-[rgba(160,200,255,.2)] bg-[#081f6b] text-white shadow-[0_40px_80px_-20px_rgba(0,0,0,.8)]"
      style={{ width: w, height: h }}
    >
      <div className="flex h-8 items-center gap-1.5 border-b border-white/10 bg-[#0c2f8f] px-3">
        <i className="h-2 w-2 rounded-full bg-white/20" />
        <i className="h-2 w-2 rounded-full bg-white/20" />
        <i className="h-2 w-2 rounded-full bg-white/20" />
        <span className="mx-auto rounded bg-white/5 px-10 py-0.5 font-mono text-[8px] text-mist/50">{url}</span>
      </div>
      <div className="relative" style={{ height: h - 32 }}>
        {children}
      </div>
    </div>
  )
}

function FrameSidebar({ items, on = 0 }: { items: string[]; on?: number }) {
  return (
    <aside className="w-[88px] shrink-0 border-r border-white/10 p-2.5 text-[8.5px]">
      <div className="mb-3 flex items-center gap-1">
        <SmallBrandRingsIcon size={12} />
        <b className="tracking-widest">FynTalent</b>
      </div>
      {items.map((label, idx) => (
        <div
          key={label}
          className={`mb-0.5 rounded px-1.5 py-1 ${idx === on ? 'bg-electric/30 text-white' : 'text-mist/50'}`}
        >
          {label}
        </div>
      ))}
    </aside>
  )
}

function StatBox({ k, v, c = 'text-white' }: { k: string; v: string; c?: string }) {
  return (
    <div className="rounded-md bg-white/[.05] p-2">
      <div className="text-[7.5px] text-mist/50">{k}</div>
      <div className={`mt-0.5 text-[15px] font-light ${c}`}>{v}</div>
    </div>
  )
}

function WinCandidateDash() {
  return (
    <BrowserFrame url="fyntalent.app/dashboard">
      <div className="flex h-full">
        <FrameSidebar items={['Overview', 'Interviews', 'Resume', 'Feedback']} />
        <div className="flex-1 p-3.5">
          <div className="text-[11px] font-medium">Welcome back, Alex</div>
          <div className="text-[8px] text-mist/50">Sample candidate</div>
          <div className="mt-2.5 grid grid-cols-3 gap-2">
            <StatBox k="Interviews" v="3" />
            <StatBox k="Avg. score" v="82" c="text-cyan" />
            <StatBox k="Profile" v="94%" />
          </div>
          <div className="mt-2.5 rounded-md bg-white/[.05] p-2.5">
            <div className="mb-1.5 text-[8px] text-mist/60">Interview progress</div>
            {(
              [
                ['Frontend Engineer', 100],
                ['Product Engineer', 64],
                ['Platform Lead', 20],
              ] as const
            ).map(([role, pct]) => (
              <div key={role} className="mb-1.5">
                <div className="flex justify-between text-[8px]">
                  <span>{role}</span>
                  <span className="text-mist/50">{pct}%</span>
                </div>
                <div className="mt-0.5 h-1 rounded bg-white/10">
                  <div className="h-full rounded bg-gradient-to-r from-electric to-cyan" style={{ width: `${pct}%` }} />
                </div>
              </div>
            ))}
          </div>
          <div className="mt-2.5 flex items-center justify-between rounded-md bg-electric/20 px-2.5 py-2 text-[9px]">
            <span>Next: Product Engineer · Ready now</span>
            <b className="rounded bg-electric px-2 py-0.5">Start</b>
          </div>
        </div>
      </div>
    </BrowserFrame>
  )
}

function WinInterviewRoom() {
  return (
    <BrowserFrame url="fyntalent.app/interview/live">
      <div className="grid h-full grid-cols-[1.1fr_1fr]">
        <div className="relative grid place-items-center bg-[radial-gradient(circle_at_50%_40%,rgba(47,107,255,.45),transparent_70%)]">
          <svg viewBox="0 0 120 130" className="h-[170px]" aria-hidden="true">
            <ellipse cx="60" cy="42" rx="20" ry="26" fill="#2f6bff" fillOpacity=".5" stroke="#5ef2ff" />
            <path d="M10 128c0-30 25-42 50-44s50 14 50 44z" fill="#2f6bff" fillOpacity=".4" stroke="#5ef2ff" strokeOpacity=".7" />
          </svg>
          <div className="absolute bottom-2 left-2 right-2">
            <EqualizerBars bars={30} className="h-5" />
          </div>
          <span className="absolute left-2 top-2 rounded-full bg-black/40 px-2 py-0.5 font-mono text-[7px] text-cyan">
            ● AI INTERVIEWER
          </span>
        </div>
        <div className="flex flex-col border-l border-white/10 p-3 text-[9px]">
          <div className="font-mono text-[7px] tracking-widest text-cyan">TRANSCRIPT</div>
          <p className="mt-1.5 text-mist/90">Tell me about a time you had to simplify a complex system.</p>
          <p className="mt-2 ml-3 rounded-lg bg-electric/25 p-2 text-mist">
            I rebuilt our onboarding flow so teams could ship in a day…
            <span className="text-cyan">|</span>
          </p>
          <div className="mt-auto flex items-center gap-2 rounded-lg bg-black/25 p-2">
            <span className="grid h-6 w-6 place-items-center rounded-full bg-electric text-[10px]">●</span>
            <EqualizerBars bars={18} className="h-4 flex-1" />
            <span className="text-[8px] text-mist/50">02:41</span>
          </div>
        </div>
      </div>
    </BrowserFrame>
  )
}

function WinQuestions() {
  return (
    <BrowserFrame url="fyntalent.app/interview/questions">
      <div className="flex h-full">
        <FrameSidebar items={['Overview', 'Questions', 'Resume', 'Feedback']} on={1} />
        <div className="flex-1 p-3.5">
          <div className="text-[11px] font-medium">Personalized question set</div>
          <div className="text-[8px] text-mist/50">Generated from your resume · Sample</div>
          {(
            [
              ['Payments migration', 'Behavioural', true],
              ['Event sourcing trade-offs', 'Technical', false],
              ['Mentoring juniors', 'Leadership', false],
              ['Scaling the checkout API', 'System design', false],
            ] as const
          ).map(([title, cat, active], idx) => (
            <div
              key={title}
              className={`mt-1.5 flex items-center gap-2 rounded-md p-2 text-[9px] ${
                active ? 'border border-electric/60 bg-electric/20' : 'bg-white/[.05]'
              }`}
            >
              <span className="font-mono text-[8px] text-cyan">Q{idx + 1}</span>
              <span className="flex-1">{title}</span>
              <span className="rounded-full border border-white/15 px-1.5 text-[7px] text-mist/60">{cat}</span>
            </div>
          ))}
        </div>
      </div>
    </BrowserFrame>
  )
}

function WinResults() {
  return (
    <BrowserFrame url="fyntalent.app/dashboard/report">
      <div className="flex h-full">
        <FrameSidebar items={['Overview', 'Interviews', 'Results', 'Feedback']} on={2} />
        <div className="flex-1 p-3.5">
          <div className="flex items-center gap-3">
            <div className="relative grid h-[58px] w-[58px] place-items-center">
              <svg viewBox="0 0 36 36" className="absolute inset-0 -rotate-90" aria-hidden="true">
                <circle cx="18" cy="18" r="15" fill="none" stroke="#16307a" strokeWidth="3" />
                <circle cx="18" cy="18" r="15" fill="none" stroke="#5ef2ff" strokeWidth="3" strokeDasharray="78 94" strokeLinecap="round" />
              </svg>
              <b className="text-[15px] font-light">83</b>
            </div>
            <div>
              <div className="text-[11px] font-medium">Overall result</div>
              <div className="text-[8px] text-mist/50">Sample score · Strong communicator</div>
            </div>
          </div>
          <div className="mt-2.5 space-y-1.5">
            {(
              [
                ['Communication', 88],
                ['Technical depth', 79],
                ['Problem solving', 84],
                ['Collaboration', 76],
              ] as const
            ).map(([k, v]) => (
              <div key={k}>
                <div className="flex justify-between text-[8px]">
                  <span>{k}</span>
                  <span className="text-cyan">{v}</span>
                </div>
                <div className="mt-0.5 h-1 rounded bg-white/10">
                  <div className="h-full rounded bg-gradient-to-r from-electric to-cyan" style={{ width: `${v}%` }} />
                </div>
              </div>
            ))}
          </div>
          <div className="mt-2.5 rounded-md bg-white/[.05] p-2 text-[8.5px] text-mist/80">
            <b className="text-cyan">Feedback · </b>Lead with the outcome, then the reasoning. Your examples are strong.
          </div>
        </div>
      </div>
    </BrowserFrame>
  )
}

function WinRecruiterDash() {
  return (
    <BrowserFrame url="fyntalent.app/employer/dashboard">
      <div className="flex h-full">
        <FrameSidebar items={['Pipeline', 'Candidates', 'Roles', 'Reports']} />
        <div className="flex-1 p-3">
          <div className="grid grid-cols-4 gap-1.5">
            <StatBox k="Open roles" v="6" />
            <StatBox k="In pipeline" v="48" />
            <StatBox k="Interviewed" v="31" c="text-cyan" />
            <StatBox k="Shortlisted" v="9" />
          </div>
          <div className="mt-2 grid grid-cols-3 gap-1.5">
            {['Applied', 'Interviewed', 'Shortlist'].map((col, idx) => (
              <div key={col} className="rounded-md bg-white/[.04] p-1.5">
                <div className="mb-1 font-mono text-[7px] tracking-widest text-mist/50">{col.toUpperCase()}</div>
                {Array.from({ length: 4 - idx }).map((_, rIdx) => (
                  <div key={rIdx} className="mb-1 flex items-center gap-1 rounded bg-white/10 p-1">
                    <i className="h-3.5 w-3.5 rounded-full bg-gradient-to-br from-sky to-electric" />
                    <span className="h-1 flex-1 rounded bg-white/30" />
                    <b className="text-[7px] text-cyan">{90 - rIdx * 6 - idx * 3}</b>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>
    </BrowserFrame>
  )
}

function WinAnalytics() {
  return (
    <BrowserFrame url="fyntalent.app/employer/candidates">
      <div className="flex h-full">
        <FrameSidebar items={['Pipeline', 'Candidates', 'Analytics', 'Reports']} on={2} />
        <div className="flex-1 p-3.5">
          <div className="text-[11px] font-medium">Candidate analytics · Sample</div>
          <div className="mt-2 flex h-24 items-end gap-1.5 rounded-md bg-white/[.05] p-2.5">
            {[40, 55, 48, 70, 62, 85, 78, 92, 80, 96].map((h, idx) => (
              <div
                key={idx}
                className="flex-1 rounded-t bg-gradient-to-t from-electric to-cyan"
                style={{ height: `${h}%`, opacity: 0.5 + idx * 0.05 }}
              />
            ))}
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <div className="rounded-md bg-white/[.05] p-2">
              <div className="text-[8px] text-mist/50">Skill match</div>
              {(
                [
                  ['React', 92],
                  ['Systems', 78],
                ] as const
              ).map(([k, v]) => (
                <div key={k} className="mt-1">
                  <div className="flex justify-between text-[8px]">
                    <span>{k}</span>
                    <span>{v}%</span>
                  </div>
                  <div className="h-1 rounded bg-white/10">
                    <div className="h-full rounded bg-cyan" style={{ width: `${v}%` }} />
                  </div>
                </div>
              ))}
            </div>
            <div className="rounded-md bg-white/[.05] p-2">
              <div className="text-[8px] text-mist/50">Compare</div>
              <div className="mt-1 flex justify-between text-[9px]">
                <span>A. Rivera</span>
                <b className="text-cyan">88</b>
              </div>
              <div className="flex justify-between text-[9px]">
                <span>J. Chen</span>
                <b>81</b>
              </div>
              <div className="flex justify-between text-[9px]">
                <span>M. Okafor</span>
                <b>79</b>
              </div>
            </div>
          </div>
        </div>
      </div>
    </BrowserFrame>
  )
}

type ProductWindowDef = {
  id: string
  label: string
  route: string
  cta: string
  C: () => ReactNode
  x: number
  y: number
  z: number
  ry: number
  rx: number
  speed: number
}

const PRODUCT_WINDOWS: ProductWindowDef[] = [
  { id: 'cd', label: 'Candidate dashboard', route: '/signup', cta: 'Open Candidate Flow', C: WinCandidateDash, x: 2, y: 4, z: 0, ry: 14, rx: 4, speed: -40 },
  { id: 'ir', label: 'AI interview room', route: '/signup', cta: 'Try AI Interview', C: WinInterviewRoom, x: 33, y: 0, z: 140, ry: -4, rx: 2, speed: -110 },
  { id: 'qi', label: 'Interview questions', route: '/career-view', cta: 'Explore 360° Questions', C: WinQuestions, x: 57, y: 8, z: -20, ry: -16, rx: 5, speed: -50 },
  { id: 'rs', label: 'Interview results', route: '/career-view', cta: 'View Sample 360° Report', C: WinResults, x: 6, y: 46, z: 80, ry: 10, rx: -3, speed: -90 },
  { id: 'rd', label: 'Recruiter dashboard', route: '/organizations', cta: 'Explore Recruiter Platform', C: WinRecruiterDash, x: 34, y: 50, z: -60, ry: -2, rx: -4, speed: -30 },
  { id: 'an', label: 'Candidate analytics', route: '/organizations/signup', cta: 'Start Hiring Workspace', C: WinAnalytics, x: 58, y: 52, z: 100, ry: -12, rx: -2, speed: -100 },
]

function ScaledWindow({ C }: { C: () => ReactNode }) {
  const ref = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const sync = () => {
      if (ref.current) ref.current.style.transform = `scale(${Math.min(window.innerWidth * 0.94, 1040) / 520})`
    }
    sync()
    window.addEventListener('resize', sync)
    return () => window.removeEventListener('resize', sync)
  }, [])
  return (
    <div ref={ref} style={{ transformOrigin: 'top left' }}>
      <C />
    </div>
  )
}

export function ProductBand() {
  const stageRef = useRef<HTMLDivElement | null>(null)
  const sceneRef = useRef<HTMLDivElement | null>(null)
  const mobile = useIsMobile()
  const reduced = usePrefersReducedMotion()
  const [activeWin, setActiveWin] = useState<ProductWindowDef | null>(null)

  useEffect(() => {
    if (mobile || reduced) return
    const onScroll = () => {
      const stage = stageRef.current
      if (!stage) return
      const rect = stage.getBoundingClientRect()
      const vp = window.innerHeight
      const prog = clamp01((vp - rect.top) / (vp + rect.height))
      stage.querySelectorAll<HTMLElement>('[data-win]').forEach((el) => {
        const sp = Number(el.dataset.speed || 0)
        const base = el.dataset.basetf || ''
        el.style.transform = `translate3d(0, ${prog * sp}px, 0) ${base}`
      })
    }
    const onMove = (e: globalThis.PointerEvent) => {
      const stage = stageRef.current
      const sc = sceneRef.current
      if (!stage || !sc) return
      const r = stage.getBoundingClientRect()
      const nx = (e.clientX - r.left) / r.width - 0.5
      const ny = (e.clientY - r.top) / r.height - 0.5
      sc.style.transition = 'transform 600ms cubic-bezier(.2,.8,.2,1)'
      sc.style.transform = `rotateY(${nx * 8}deg) rotateX(${-ny * 5}deg)`
    }
    const stageEl = stageRef.current
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    stageEl?.addEventListener('pointermove', onMove)
    return () => {
      window.removeEventListener('scroll', onScroll)
      stageEl?.removeEventListener('pointermove', onMove)
    }
  }, [mobile, reduced])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setActiveWin(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <section id="product" tabIndex={-1} className="relative overflow-hidden py-28 md:py-40">
      <div className="absolute inset-0 bg-[linear-gradient(180deg,#071c63,#0d3aa8_50%,#071c63)]" />
      <StarfieldCanvas count={40} color="142,197,255" />
      <div className="relative mx-auto max-w-[1280px] px-6 md:px-10">
        <SectionHeading
          eyebrow="07 — The product"
          sub="Six real screens from the FynTalent experience. Tap any window to look closer. All data shown is sample data."
        >
          <SplitLines
            className="text-[clamp(2.2rem,5vw,4.4rem)] leading-[1.02] font-medium tracking-[-0.03em]"
            lines={[
              'A product you can',
              <span key="a" className="serif-i text-grad">
                actually picture using.
              </span>,
            ]}
          />
        </SectionHeading>
      </div>

      {mobile ? (
        <div className="relative mt-14 flex snap-x gap-4 overflow-x-auto px-6 pb-6">
          {PRODUCT_WINDOWS.map((win) => (
            <button
              key={win.id}
              type="button"
              onClick={() => setActiveWin(win)}
              aria-label={`Open ${win.label}`}
              className="shrink-0 snap-center cursor-pointer text-left"
              style={{ width: 322.4, height: 204.6 }}
            >
              <div style={{ transform: 'scale(.62)', transformOrigin: 'top left' }}>
                <win.C />
              </div>
            </button>
          ))}
        </div>
      ) : (
        <div ref={stageRef} className="relative mx-auto mt-20 h-[900px] max-w-[1500px] [perspective:2000px]">
          <div ref={sceneRef} className="absolute inset-0 [transform-style:preserve-3d]">
            {PRODUCT_WINDOWS.map((win, idx) => (
              <div
                key={win.id}
                data-win="true"
                data-speed={win.speed}
                data-basetf={`translateZ(${win.z}px) rotateY(${win.ry}deg) rotateX(${win.rx}deg)`}
                className="absolute"
                style={{
                  left: `${win.x}%`,
                  top: `${win.y}%`,
                  transform: `translateZ(${win.z}px) rotateY(${win.ry}deg) rotateX(${win.rx}deg)`,
                }}
              >
                <motion.button
                  type="button"
                  initial={{ opacity: 0, y: 60 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true, margin: '-10%' }}
                  transition={{ duration: 0.9, delay: idx * 0.08 }}
                  whileHover={{ scale: 1.04 }}
                  onClick={() => setActiveWin(win)}
                  aria-label={`Open ${win.label}`}
                  className="group relative block cursor-pointer text-left"
                  style={{ animation: `floaty ${7 + idx}s ease-in-out ${idx * -1.3}s infinite` }}
                >
                  <win.C />
                  <span className="pointer-events-none absolute -top-7 left-1 flex items-center gap-2 font-mono text-[10px] tracking-widest text-sky/70 opacity-70 group-hover:text-cyan">
                    {win.label.toUpperCase()} <Maximize2Icon size={11} />
                  </span>
                  <span className="pointer-events-none absolute inset-x-6 -bottom-6 h-6 rounded-full bg-black/60 blur-xl" />
                </motion.button>
              </div>
            ))}
          </div>
        </div>
      )}

      <AnimatePresence>
        {activeWin && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[70] grid place-items-center bg-[#071c63]/85 backdrop-blur-xl p-4"
            onClick={() => setActiveWin(null)}
            role="dialog"
            aria-modal="true"
            aria-label={activeWin.label}
          >
            <motion.div
              initial={{ scale: 0.85, y: 36 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.92, opacity: 0 }}
              transition={{ type: 'spring', damping: 24, stiffness: 220 }}
              onClick={(e) => e.stopPropagation()}
              style={{ width: 'min(94vw, 1040px)', aspectRatio: '520 / 330' }}
              className="relative"
            >
              <div className="absolute left-0 top-0">
                <ScaledWindow C={activeWin.C} />
              </div>
              <div className="absolute -top-12 inset-x-0 flex items-center justify-between gap-4">
                <Link
                  to={activeWin.route}
                  className="rounded-full bg-white px-4 py-2 text-[12.5px] font-semibold text-[#0a1a4a] shadow hover:bg-sky/20 hover:text-white transition"
                >
                  {activeWin.cta} →
                </Link>
                <button
                  type="button"
                  onClick={() => setActiveWin(null)}
                  aria-label="Close preview"
                  className="grid h-10 w-10 place-items-center rounded-full glass cursor-pointer text-white"
                >
                  <XIcon size={18} />
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  )
}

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
            <SectionHeading eyebrow="08 — Trust & privacy">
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
            <div className="eyebrow mb-5">09 — Pricing</div>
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

/* ───────────────────────────── COSMIC FOOTER ───────────────────────────── */
const FOOTER_COLUMNS = [
  {
    title: 'Product',
    links: [
      { label: 'How it works', anchor: 'how' },
      { label: 'Features', anchor: 'features' },
      { label: 'Product tour', anchor: 'product' },
      { label: 'Pricing', to: '/pricing' },
    ],
  },
  {
    title: 'Candidate resources',
    links: [
      { label: 'For candidates', anchor: 'candidates' },
      { label: 'Start free interview', to: '/signup' },
      { label: '360° Career view', to: '/career-view' },
    ],
  },
  {
    title: 'Recruiter resources',
    links: [
      { label: 'For recruiters', to: '/organizations' },
      { label: 'Recruiter platform', to: '/solutions' },
      { label: 'Create org workspace', to: '/organizations/signup' },
    ],
  },
  {
    title: 'Company',
    links: [
      { label: 'Why FynTalent', to: '/why' },
      { label: 'Security & trust', anchor: 'security' },
      { label: 'Privacy Policy', to: '/privacy' },
    ],
  },
  {
    title: 'Contact',
    links: [
      { label: 'support@hirerighttt.com', to: '/contact' },
      { label: 'Support', to: '/contact' },
      { label: 'Book a demo', to: '/contact?demo=1' },
    ],
  },
] as const

export function LandingFooter() {
  return (
    <footer className="relative overflow-hidden border-t border-white/10 bg-[#051a58] pt-20 pb-10">
      <StarfieldCanvas count={45} />
      <div className="relative mx-auto max-w-[1280px] px-6 md:px-10">
        <div className="grid gap-12 lg:grid-cols-[1.3fr_3fr]">
          <div>
            <div className="inline-block rounded-xl bg-white p-1.5">
              <BrandLogo to="/" size="md" showTagline onClick={() => smoothScrollToId('home')} />
            </div>
            <p className="mt-5 max-w-xs text-[14px] leading-relaxed text-mist/55">
              An AI interviewer that understands people first — so the right talent finds the right opportunity.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-8 sm:grid-cols-3 lg:grid-cols-5">
            {FOOTER_COLUMNS.map((col) => (
              <div key={col.title}>
                <div className="font-mono text-[10px] tracking-[.2em] text-cyan">{col.title.toUpperCase()}</div>
                <ul className="mt-5 space-y-3 text-[14px] text-mist/65">
                  {col.links.map((item) => (
                    <li key={item.label}>
                      {'to' in item ? (
                        <Link to={item.to} className="nav-link text-left transition-colors hover:text-white">
                          {item.label}
                        </Link>
                      ) : (
                        <button
                          type="button"
                          onClick={() => smoothScrollToId(item.anchor)}
                          className="nav-link text-left transition-colors hover:text-white cursor-pointer"
                        >
                          {item.label}
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>

        <div className="mt-16 flex flex-col items-start justify-between gap-4 border-t border-white/10 pt-6 text-[12.5px] text-mist/45 sm:flex-row sm:items-center">
          <span>© {new Date().getFullYear()} FynTalent. Talent to Tomorrow.</span>
          <div className="flex gap-6">
            <Link to="/privacy" className="hover:text-white">
              Privacy Policy
            </Link>
            <Link to="/terms" className="hover:text-white">
              Terms and Conditions
            </Link>
          </div>
        </div>
      </div>
    </footer>
  )
}
