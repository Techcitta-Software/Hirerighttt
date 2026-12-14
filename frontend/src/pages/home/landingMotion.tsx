import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
} from 'react'
import { Link } from 'react-router-dom'
import { ArrowUpRightIcon } from './LandingIcons'
import { smoothScrollToId, usePrefersReducedMotion } from './landingScroll'

type MagneticButtonProps = {
  children: ReactNode
  variant?: 'primary' | 'ghost' | 'light'
  target?: string
  to?: string
  state?: Record<string, unknown>
  onClick?: () => void
  arrow?: boolean
  className?: string
}

const VARIANT_CLASSES: Record<NonNullable<MagneticButtonProps['variant']>, string> = {
  primary:
    'text-white bg-gradient-to-b from-[#4b83ff] to-[#2250e0] shadow-[0_0_0_1px_rgba(142,197,255,.5),0_10px_40px_-6px_rgba(47,107,255,.8),inset_0_1px_0_rgba(255,255,255,.4)] hover:shadow-[0_0_0_1px_rgba(94,242,255,.7),0_14px_60px_-4px_rgba(94,242,255,.55),inset_0_1px_0_rgba(255,255,255,.5)]',
  ghost: 'text-white glass hover:border-[rgba(94,242,255,.5)]',
  light:
    'text-[#0a1a4a] bg-white shadow-[0_10px_40px_-10px_rgba(47,107,255,.5)] hover:shadow-[0_14px_50px_-6px_rgba(47,107,255,.7)]',
}

export function MagneticButton({
  children,
  variant = 'primary',
  target,
  to,
  state,
  onClick,
  arrow = true,
  className = '',
}: MagneticButtonProps) {
  const outerRef = useRef<HTMLButtonElement & HTMLAnchorElement | null>(null)
  const innerRef = useRef<HTMLSpanElement | null>(null)
  const reduced = usePrefersReducedMotion()

  const onPointerMove = (e: PointerEvent<HTMLElement>) => {
    if (reduced || e.pointerType === 'touch' || !outerRef.current) return
    const r = outerRef.current.getBoundingClientRect()
    const dx = e.clientX - (r.left + r.width / 2)
    const dy = e.clientY - (r.top + r.height / 2)
    outerRef.current.style.transition = 'transform 160ms cubic-bezier(.2,.8,.2,1), box-shadow 500ms'
    outerRef.current.style.transform = `translate3d(${dx * 0.24}px, ${dy * 0.34}px, 0)`
    if (innerRef.current) {
      innerRef.current.style.transition = 'transform 160ms cubic-bezier(.2,.8,.2,1)'
      innerRef.current.style.transform = `translate3d(${dx * 0.1}px, ${dy * 0.14}px, 0)`
    }
  }

  const onPointerLeave = () => {
    if (!outerRef.current) return
    outerRef.current.style.transition = 'transform 520ms cubic-bezier(.22,1.4,.36,1), box-shadow 500ms'
    outerRef.current.style.transform = 'translate3d(0,0,0)'
    if (innerRef.current) {
      innerRef.current.style.transition = 'transform 520ms cubic-bezier(.22,1.4,.36,1)'
      innerRef.current.style.transform = 'translate3d(0,0,0)'
    }
  }

  const sharedClass = `group relative inline-flex items-center rounded-full px-7 py-4 text-[15px] font-medium tracking-tight transition-shadow duration-500 cursor-pointer overflow-hidden ${VARIANT_CLASSES[variant]} ${className}`

  const content = (
    <>
      <span ref={innerRef} className="relative z-10 inline-flex items-center gap-2">
        {children}
        {arrow && (
          <ArrowUpRightIcon
            size={16}
            className="transition-transform duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
          />
        )}
      </span>
      <span
        aria-hidden="true"
        className="absolute inset-y-0 -left-full w-1/2 bg-gradient-to-r from-transparent via-white/30 to-transparent skew-x-[-20deg] group-hover:animate-[shimmer_1s_ease]"
      />
    </>
  )

  if (to) {
    return (
      <Link
        ref={outerRef as never}
        to={to}
        state={state}
        onPointerMove={onPointerMove}
        onPointerLeave={onPointerLeave}
        onClick={onClick}
        className={sharedClass}
      >
        {content}
      </Link>
    )
  }

  return (
    <button
      ref={outerRef as never}
      type="button"
      onPointerMove={onPointerMove}
      onPointerLeave={onPointerLeave}
      onClick={() => {
        onClick?.()
        if (target) smoothScrollToId(target)
      }}
      className={sharedClass}
    >
      {content}
    </button>
  )
}

export function SplitLines({
  lines,
  as: Tag = 'h2',
  className = '',
  delay = 0,
  immediate = false,
}: {
  lines: ReactNode[]
  as?: 'h1' | 'h2' | 'h3'
  className?: string
  delay?: number
  immediate?: boolean
}) {
  const ref = useRef<HTMLHeadingElement | null>(null)
  const reduced = usePrefersReducedMotion()
  const [shown, setShown] = useState(immediate)

  useEffect(() => {
    if (immediate || reduced) {
      setShown(true)
      return
    }
    const el = ref.current
    if (!el || typeof IntersectionObserver === 'undefined') {
      setShown(true)
      return
    }
    const rect = el.getBoundingClientRect()
    if (rect.top < window.innerHeight * 0.92) {
      setShown(true)
      return
    }
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setShown(true)
          io.disconnect()
        }
      },
      { threshold: 0.08 },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [immediate, reduced])

  return (
    <Tag ref={ref} className={className}>
      {lines.map((line, i) => (
        <span key={i} className="block overflow-hidden pb-[0.12em] -mb-[0.12em]">
          <span
            className="block origin-left will-change-transform"
            style={{
              transform: shown || reduced ? 'translateY(0) rotate(0deg)' : 'translateY(108%) rotate(3deg)',
              opacity: shown || reduced ? 1 : 0,
              transition: reduced
                ? 'none'
                : `transform 950ms cubic-bezier(.16,1,.3,1) ${delay + i * 0.11}s, opacity 650ms ease ${delay + i * 0.11}s`,
            }}
          >
            {line}
          </span>
        </span>
      ))}
    </Tag>
  )
}

export function FadeUp({
  children,
  className = '',
  delay = 0,
  y = 40,
}: {
  children: ReactNode
  className?: string
  delay?: number
  y?: number
}) {
  const ref = useRef<HTMLDivElement | null>(null)
  const reduced = usePrefersReducedMotion()
  const [shown, setShown] = useState(false)

  useEffect(() => {
    if (reduced) {
      setShown(true)
      return
    }
    const el = ref.current
    if (!el || typeof IntersectionObserver === 'undefined') {
      setShown(true)
      return
    }
    const rect = el.getBoundingClientRect()
    if (rect.top < window.innerHeight * 0.94) {
      setShown(true)
      return
    }
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setShown(true)
          io.disconnect()
        }
      },
      { threshold: 0.05 },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [reduced])

  return (
    <div
      ref={ref}
      className={className}
      style={{
        transform: shown || reduced ? 'translate3d(0,0,0)' : `translate3d(0,${y}px,0)`,
        opacity: shown || reduced ? 1 : 0,
        transition: reduced
          ? 'none'
          : `transform 900ms cubic-bezier(.16,1,.3,1) ${delay}s, opacity 750ms ease ${delay}s`,
      }}
    >
      {children}
    </div>
  )
}

export function CountUp({
  to,
  suffix = '',
  prefix = '',
  decimals = 0,
}: {
  to: number
  suffix?: string
  prefix?: string
  decimals?: number
}) {
  const ref = useRef<HTMLSpanElement | null>(null)
  const reduced = usePrefersReducedMotion()
  const [val, setVal] = useState(reduced ? to : 0)

  useEffect(() => {
    if (reduced) {
      setVal(to)
      return
    }
    const el = ref.current
    if (!el || typeof IntersectionObserver === 'undefined') {
      setVal(to)
      return
    }
    let raf = 0
    let started = false
    const startAnim = () => {
      if (started) return
      started = true
      const t0 = performance.now()
      const dur = 1800
      const step = (now: number) => {
        const p = Math.min(1, (now - t0) / dur)
        const eased = 1 - Math.pow(1 - p, 3)
        setVal(to * eased)
        if (p < 1) raf = requestAnimationFrame(step)
      }
      raf = requestAnimationFrame(step)
    }
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          startAnim()
          io.disconnect()
        }
      },
      { threshold: 0.1 },
    )
    io.observe(el)
    return () => {
      cancelAnimationFrame(raf)
      io.disconnect()
    }
  }, [to, reduced])

  return (
    <span ref={ref}>
      {prefix}
      {val.toFixed(decimals)}
      {suffix}
    </span>
  )
}

export function TiltCard({
  children,
  className = '',
  max = 8,
  style,
}: {
  children: ReactNode
  className?: string
  max?: number
  style?: CSSProperties
}) {
  const ref = useRef<HTMLDivElement | null>(null)
  const reduced = usePrefersReducedMotion()

  return (
    <div
      ref={ref}
      onPointerMove={(e) => {
        if (reduced || e.pointerType === 'touch' || !ref.current) return
        const r = ref.current.getBoundingClientRect()
        const nx = (e.clientX - r.left) / r.width - 0.5
        const ny = (e.clientY - r.top) / r.height - 0.5
        ref.current.style.transform = `perspective(1100px) rotateY(${nx * max}deg) rotateX(${-ny * max}deg) translateZ(0)`
        ref.current.style.setProperty('--mx', `${(nx + 0.5) * 100}%`)
        ref.current.style.setProperty('--my', `${(ny + 0.5) * 100}%`)
      }}
      onPointerLeave={() => {
        if (ref.current) ref.current.style.transform = 'perspective(1100px) rotateY(0) rotateX(0)'
      }}
      className={`[transform-style:preserve-3d] transition-transform duration-300 ease-out will-change-transform ${className}`}
      style={style}
    >
      {children}
    </div>
  )
}

export function StarfieldCanvas({
  count = 70,
  color = '94,242,255',
  className = '',
}: {
  count?: number
  color?: string
  className?: string
}) {
  const ref = useRef<HTMLCanvasElement | null>(null)
  const reduced = usePrefersReducedMotion()

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let w = 0
    let h = 0
    let raf = 0
    let visible = true
    const pr = Math.min(window.devicePixelRatio || 1, 2)
    const dots = Array.from({ length: count }, () => ({
      x: Math.random(),
      y: Math.random(),
      r: Math.random() * 1.6 + 0.4,
      s: Math.random() * 6e-5 + 2e-5,
      p: Math.random() * 6,
    }))

    const resize = () => {
      w = canvas.clientWidth
      h = canvas.clientHeight
      canvas.width = w * pr
      canvas.height = h * pr
      ctx.setTransform(pr, 0, 0, pr, 0, 0)
    }

    const draw = (t: number) => {
      ctx.clearRect(0, 0, w, h)
      for (const d of dots) {
        if (!reduced) {
          d.y -= d.s * 16
          if (d.y < -0.02) d.y = 1.02
        }
        const alpha = 0.25 + 0.5 * (Math.sin(t * 0.001 + d.p) * 0.5 + 0.5)
        ctx.fillStyle = `rgba(${color},${alpha})`
        ctx.beginPath()
        ctx.arc(d.x * w, d.y * h, d.r, 0, 6.283)
        ctx.fill()
      }
      if (visible && !reduced) raf = requestAnimationFrame(draw)
    }

    resize()
    draw(0)
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null
    ro?.observe(canvas)
    const io =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(([entry]) => {
            visible = entry.isIntersecting
            if (visible && !reduced) {
              cancelAnimationFrame(raf)
              raf = requestAnimationFrame(draw)
            }
          })
        : null
    io?.observe(canvas)

    return () => {
      cancelAnimationFrame(raf)
      ro?.disconnect()
      io?.disconnect()
    }
  }, [count, color, reduced])

  return (
    <canvas
      ref={ref}
      className={`absolute inset-0 h-full w-full pointer-events-none ${className}`}
      aria-hidden="true"
    />
  )
}

export function EqualizerBars({
  bars = 32,
  className = '',
  active = true,
  color = 'from-electric to-cyan',
}: {
  bars?: number
  className?: string
  active?: boolean
  color?: string
}) {
  return (
    <div className={`flex items-center gap-[3px] ${className}`} aria-hidden="true">
      {Array.from({ length: bars }).map((_, idx) => (
        <span
          key={idx}
          className={`flex-1 rounded-full bg-gradient-to-t ${color} origin-center`}
          style={{
            height: '100%',
            transform: 'scaleY(.12)',
            animation: active
              ? `wv ${0.7 + ((idx * 37) % 9) / 10}s ease-in-out ${(idx % 7) * -0.13}s infinite alternate`
              : undefined,
          }}
        />
      ))}
    </div>
  )
}

export function SectionHeading({
  eyebrow,
  children,
  sub,
  light = false,
  align = 'left',
}: {
  eyebrow: string
  children: ReactNode
  sub?: string
  light?: boolean
  align?: 'left' | 'center'
}) {
  return (
    <div className={`${align === 'center' ? 'mx-auto text-center' : ''} max-w-[820px]`}>
      <div className={`eyebrow mb-6 ${light ? '!text-electric' : ''}`}>{eyebrow}</div>
      {children}
      {sub && (
        <p
          className={`mt-6 text-[17px] leading-relaxed max-w-[560px] ${
            align === 'center' ? 'mx-auto' : ''
          } ${light ? 'text-[#34508a]' : 'text-mist/75'}`}
        >
          {sub}
        </p>
      )}
    </div>
  )
}

export function CareerPreviewCard({
  className = '',
  dark = false,
}: {
  className?: string
  dark?: boolean
}) {
  return (
    <figure className={`text-left text-[#0a1a4a] ${className}`}>
      <div className="overflow-hidden rounded-[22px] border border-[#cfe0fb] bg-white shadow-[0_40px_90px_-30px_rgba(47,107,255,.55)]">
        <div className="flex items-center justify-between gap-3 px-5 py-4">
          <div className="flex items-center gap-3">
            <span className="grid h-9 w-9 place-items-center rounded-full bg-gradient-to-br from-sky to-electric text-sm font-semibold text-white">
              A
            </span>
            <span className="font-semibold">Ava · Career preview</span>
          </div>
          <span className="rounded-full bg-[#eaf2ff] px-3 py-1 text-[11px] font-medium text-[#34508a]">
            Illustrative sample
          </span>
        </div>

        <div className="flex items-center gap-4 border-y border-[#e1ecfd] px-5 py-4">
          <div className="min-w-0 flex-1">
            <div className="text-[11px] font-medium uppercase tracking-[.14em] text-[#5b78b8]">
              Roles that fit
            </div>
            {(
              [
                ['Product analyst', 82],
                ['Business analyst', 76],
              ] as const
            ).map(([role, score], idx) => (
              <div
                key={role}
                className={`flex items-center justify-between py-2.5 text-[15px] font-semibold ${
                  idx === 0 ? 'border-b border-[#e1ecfd]' : ''
                }`}
              >
                <span>{role}</span>
                <span className="text-electric tabular-nums">{score}%</span>
              </div>
            ))}
          </div>

          <div className="grid shrink-0 place-items-center rounded-xl border border-[#cfe0fb] bg-[#eef5ff] px-5 py-3 text-center">
            <span className="text-[11px] text-[#34508a]">Career Score</span>
            <span className="text-[34px] font-bold leading-none text-electric tabular-nums">72</span>
          </div>
        </div>

        <div className="bg-[#f4f8ff] px-5 py-4">
          <div className="flex justify-between text-[11px] font-medium uppercase tracking-[.14em]">
            <span className="text-electric">AI asks</span>
            <span className="normal-case tracking-normal text-[#5b78b8]">Voice or keyboard</span>
          </div>
          <p className="mt-2 text-[15px] leading-snug">
            “Tell me about one project you owned, and what you’d change if you built it again.”
          </p>
        </div>
      </div>
      <figcaption className={`mt-3 text-[12px] ${dark ? 'text-mist/80' : 'opacity-70'}`}>
        Illustrative sample of matching roles, a score snapshot and an AI follow-up.
      </figcaption>
    </figure>
  )
}
