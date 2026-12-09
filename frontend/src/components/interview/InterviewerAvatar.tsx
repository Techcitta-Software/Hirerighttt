import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from 'react'
import {
  interviewerPhotoStatus,
  useShownInterviewer,
  type InterviewerPersona,
} from '../../lib/interviewerPersona'
import { neuralSpeechMetrics, type SpeechVisemeMetrics } from '../../lib/neuralVoice'
import { deviceSpeechMetrics } from '../../lib/speech'
import { createAvaRigBuffers, renderAvaFrame, type AvaRigBuffers } from './avaLandmarkRig'
import { InterviewerPortrait } from './InterviewerPortrait'
import {
  avatarAnnouncement,
  avatarMotion,
  avatarStatusLabel,
  BLINK_DURATION_MS,
  blinkEnvelope,
  createSpeechSimulator,
  nextBlinkDelayMs,
  REST_AVA_POSE,
  shouldReadVoiceLevel,
  simulatedVisemeFromLevel,
  smoothVisemeState,
  speakingWeave,
  visemeTargetFromMetrics,
  type AvaPose,
  type AvatarMotion,
  type AvatarState,
  type SpeechSimulator,
  type VisemeTarget,
} from './interviewerAvatarState'
import styles from './InterviewerAvatar.module.css'

export type InterviewerAvatarProps = {
  state: AvatarState
  /** 'tile' = the interviewer's call tile; 'badge' = a small static face (lobby). */
  variant?: 'tile' | 'badge'
  /** Changes while the candidate is talking (e.g. transcript length): Ava gives a small nod now and then. */
  candidateActivity?: number
  className?: string
  /** Tests / previews: force reduced motion instead of reading the media query. */
  reducedMotion?: boolean
  /** Ava's voice level while speaking; defaults to the neural voice's analyser. `null` = no level (device voice). */
  readLevel?: () => number | null
  /** Ava's formant + loudness viseme metrics while speaking; takes precedence over `readLevel` when provided. */
  readMetrics?: () => SpeechVisemeMetrics | null
  /** Tests / previews: a fixed persona; defaults to the session's persona (else the default one). */
  persona?: InterviewerPersona
}

const REDUCED_QUERY = '(prefers-reduced-motion: reduce)'
const PHONE_QUERY = '(max-width: 640px)'
/** ~30 Hz: voice metric read + CSS variable write rate, light next to the face tracker on the main thread. */
const LEVEL_READ_MS = 33
const TALKING_HOLD_MS = 1_800
/** No voice level this long into a turn = the device voice: simulate the speaking rhythm. */
const DEVICE_GRACE_MS = 350
/** After a live level, a longer gap than this is no longer a pause between chunks (the device voice took over). */
const CHUNK_GAP_MS = 1_200

const ZERO_TARGET: VisemeTarget = { open: 0, wide: 0, round: 0 }
const ZERO_VISEME: Omit<AvaPose, 'blink'> = {
  open: REST_AVA_POSE.open,
  emph: REST_AVA_POSE.emph,
  wide: REST_AVA_POSE.wide,
  round: REST_AVA_POSE.round,
}

type CanvasViewport = {
  cssW: number
  cssH: number
  dpr: number
  isPhone: boolean
}

type RigStatus = {
  photo: string
  ready: boolean
  error: boolean
}

type RigContextRefs = {
  frameRef: RefObject<HTMLDivElement | null>
  canvasRef: RefObject<HTMLCanvasElement | null>
  ctxRef: RefObject<CanvasRenderingContext2D | null>
  rigImgRef: RefObject<HTMLImageElement | null>
  rigImgSizeRef: RefObject<{ w: number; h: number }>
  rigBuffersRef: RefObject<AvaRigBuffers | null>
  rigReadyRef: RefObject<boolean>
  personaPhotoRef: RefObject<string>
  viewportRef: RefObject<CanvasViewport>
  visemeRef: RefObject<Omit<AvaPose, 'blink'>>
  blinkStartAtRef: RefObject<number>
}

function currentBlinkValue(blinkStartAt: number, nowMs: number): number {
  if (blinkStartAt < 0) return 0
  const elapsed = nowMs - blinkStartAt
  return elapsed > 0 && elapsed < BLINK_DURATION_MS ? blinkEnvelope(elapsed) : 0
}

function drawRigPose(refs: RigContextRefs, pose: AvaPose): void {
  if (!refs.rigReadyRef.current) return
  if (interviewerPhotoStatus(refs.personaPhotoRef.current) === 'missing') return
  const canvas = refs.canvasRef.current
  const ctx = refs.ctxRef.current ?? canvas?.getContext('2d') ?? null
  const img = refs.rigImgRef.current
  const buffers = refs.rigBuffersRef.current
  const vp = refs.viewportRef.current
  if (!canvas || !ctx || !img || !buffers || vp.cssW <= 0 || vp.cssH <= 0) return
  refs.ctxRef.current = ctx
  renderAvaFrame(
    ctx,
    img,
    refs.rigImgSizeRef.current.w,
    refs.rigImgSizeRef.current.h,
    buffers,
    vp.cssW,
    vp.cssH,
    vp.dpr,
    vp.isPhone,
    pose,
  )
}

function syncRigCanvasSize(refs: RigContextRefs, forceDraw: boolean): void {
  const frameEl = refs.frameRef.current
  const canvas = refs.canvasRef.current
  if (!frameEl || !canvas) return
  const cssW = frameEl.clientWidth
  const cssH = frameEl.clientHeight
  if (cssW <= 0 || cssH <= 0) return

  const rawDpr =
    typeof window !== 'undefined' && Number.isFinite(window.devicePixelRatio) && window.devicePixelRatio > 0
      ? window.devicePixelRatio
      : 1
  const dpr = Math.min(rawDpr, 3)
  const isPhone =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(PHONE_QUERY).matches
      : false
  const pixelW = Math.round(cssW * dpr)
  const pixelH = Math.round(cssH * dpr)
  if (pixelW <= 0 || pixelH <= 0) return

  const prev = refs.viewportRef.current
  const sizeChanged = canvas.width !== pixelW || canvas.height !== pixelH
  const layoutChanged =
    sizeChanged || prev.cssW !== cssW || prev.cssH !== cssH || prev.dpr !== dpr || prev.isPhone !== isPhone

  if (sizeChanged) {
    canvas.width = pixelW
    canvas.height = pixelH
  }
  refs.viewportRef.current = { cssW, cssH, dpr, isPhone }

  if (forceDraw || layoutChanged) {
    const blink = currentBlinkValue(refs.blinkStartAtRef.current, performance.now())
    drawRigPose(refs, { ...refs.visemeRef.current, blink })
  }
}

function subscribeReducedMotion(onChange: () => void) {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => undefined
  const mq = window.matchMedia(REDUCED_QUERY)
  mq.addEventListener?.('change', onChange)
  return () => mq.removeEventListener?.('change', onChange)
}
const readReducedMotion = () =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(REDUCED_QUERY).matches

function subscribeVisibility(onChange: () => void) {
  if (typeof document === 'undefined') return () => undefined
  document.addEventListener('visibilitychange', onChange)
  return () => document.removeEventListener('visibilitychange', onChange)
}
const readHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden'

/** Ava's motion mode for this render: reduced-motion preference, tab visibility, and the variant. */
function useAvatarMotion(variant: 'tile' | 'badge', forced?: boolean): AvatarMotion {
  const prefersReduced = useSyncExternalStore(subscribeReducedMotion, readReducedMotion, () => false)
  const hidden = useSyncExternalStore(subscribeVisibility, readHidden, () => false)
  if (variant === 'badge') return 'static'
  return avatarMotion(forced ?? prefersReduced, hidden)
}

/**
 * Ava, the AI interviewer, as a video-call participant: the persona's portrait photo (an AI-generated, fictional
 * person) in the call tile, framed by a status ring driven by the room's real state. The tile never looks like a
 * still: a slow camera drift and breath, a posture per turn (leans in to listen, glances aside to think), a
 * Canvas2D facial rig that blinks naturally and syncs her lips to her real voice (or a simulated rhythm for the
 * device voice), and a halo + gentle lean that follow her phrasing. If the photo cannot load, the original
 * illustrated portrait (inline SVG, with blinking and lip sync) stands in for the female persona, the initial for
 * any other.
 */
export function InterviewerAvatar({
  state,
  variant = 'tile',
  candidateActivity,
  className,
  reducedMotion,
  readLevel,
  readMetrics,
  persona: personaProp,
}: InterviewerAvatarProps) {
  const motion = useAvatarMotion(variant, reducedMotion)
  const shown = useShownInterviewer()
  const persona = personaProp ?? shown
  const animated = motion === 'full'
  const staticMode = motion === 'static'
  const readVoice = shouldReadVoiceLevel(state, motion)
  const photoMissing = interviewerPhotoStatus(persona.photo) === 'missing'

  const [rigStatus, setRigStatus] = useState<RigStatus>({ photo: '', ready: false, error: false })
  const rigReady = !staticMode && !photoMissing && rigStatus.photo === persona.photo && rigStatus.ready
  const rigError = rigStatus.photo === persona.photo && rigStatus.error
  const mountRigCanvas = variant !== 'badge' && !staticMode && !rigError && !photoMissing

  const rootRef = useRef<HTMLDivElement | null>(null)
  const frameRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const ctxRef = useRef<CanvasRenderingContext2D | null>(null)
  const rigImgRef = useRef<HTMLImageElement | null>(null)
  const rigImgSizeRef = useRef({ w: 0, h: 0 })
  const rigBuffersRef = useRef<AvaRigBuffers | null>(null)
  const rigReadyRef = useRef(false)
  const personaPhotoRef = useRef(persona.photo)
  const viewportRef = useRef<CanvasViewport>({ cssW: 0, cssH: 0, dpr: 1, isPhone: false })
  const visemeRef = useRef<Omit<AvaPose, 'blink'>>({ ...ZERO_VISEME })
  const targetRef = useRef<VisemeTarget>({ ...ZERO_TARGET })
  const blinkStartAtRef = useRef(-1)

  const readLevelRef = useRef(readLevel)
  const readMetricsRef = useRef(readMetrics)
  const animatedRef = useRef(false)
  const readVoiceRef = useRef(readVoice)
  const voiceGenRef = useRef(0)
  const wakeRafRef = useRef<() => void>(() => undefined)

  const rigRefs = useMemo<RigContextRefs>(
    () => ({
      frameRef,
      canvasRef,
      ctxRef,
      rigImgRef,
      rigImgSizeRef,
      rigBuffersRef,
      rigReadyRef,
      personaPhotoRef,
      viewportRef,
      visemeRef,
      blinkStartAtRef,
    }),
    [],
  )

  useEffect(() => {
    readLevelRef.current = readLevel
    readMetricsRef.current = readMetrics
  }, [readLevel, readMetrics])

  useEffect(() => {
    personaPhotoRef.current = persona.photo
  }, [persona.photo])

  // High-DPI sizing from .frame's un-transformed CSS box (clientWidth/clientHeight) + phone breakpoint + DPR.
  useEffect(() => {
    if (!mountRigCanvas) {
      ctxRef.current = null
      return
    }
    const frameEl = frameRef.current
    const canvas = canvasRef.current
    if (!frameEl || !canvas) return

    ctxRef.current = canvas.getContext('2d')
    syncRigCanvasSize(rigRefs, false)

    const onLayoutChange = () => syncRigCanvasSize(rigRefs, false)
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(onLayoutChange) : null
    ro?.observe(frameEl)

    const hasMatchMedia = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    const phoneMq = hasMatchMedia ? window.matchMedia(PHONE_QUERY) : null
    phoneMq?.addEventListener?.('change', onLayoutChange)

    let dprMq: MediaQueryList | null = null
    const onDprChange = () => {
      onLayoutChange()
      watchDpr()
    }
    const watchDpr = () => {
      dprMq?.removeEventListener?.('change', onDprChange)
      dprMq = null
      if (!hasMatchMedia) return
      const rawDpr =
        Number.isFinite(window.devicePixelRatio) && window.devicePixelRatio > 0 ? window.devicePixelRatio : 1
      dprMq = window.matchMedia(`(resolution: ${rawDpr}dppx)`)
      dprMq.addEventListener?.('change', onDprChange)
    }
    watchDpr()

    if (typeof window !== 'undefined') {
      window.addEventListener('resize', onLayoutChange)
    }

    return () => {
      ro?.disconnect()
      phoneMq?.removeEventListener?.('change', onLayoutChange)
      dprMq?.removeEventListener?.('change', onDprChange)
      if (typeof window !== 'undefined') {
        window.removeEventListener('resize', onLayoutChange)
      }
      ctxRef.current = null
    }
  }, [mountRigCanvas, rigRefs])

  // Preload the 640x640 portrait and bake offscreen Canvas2D buffers once per persona photo when animated/paused.
  useEffect(() => {
    if (variant === 'badge' || staticMode || photoMissing) {
      rigReadyRef.current = false
      rigImgRef.current = null
      rigBuffersRef.current = null
      setRigStatus((prev) => (prev.ready || prev.error ? { photo: '', ready: false, error: false } : prev))
      return
    }
    const photoUrl = persona.photo
    if (!photoUrl || interviewerPhotoStatus(photoUrl) === 'missing') return

    let cancelled = false
    let settled = false
    const img = new Image()
    img.decoding = 'async'

    const handleError = () => {
      if (cancelled || settled) return
      settled = true
      rigReadyRef.current = false
      rigImgRef.current = null
      rigBuffersRef.current = null
      setRigStatus({ photo: photoUrl, ready: false, error: true })
    }

    const handleLoad = () => {
      if (cancelled || settled) return
      if (interviewerPhotoStatus(photoUrl) === 'missing') return
      const w = img.naturalWidth
      const h = img.naturalHeight
      if (w <= 0 || h <= 0) {
        handleError()
        return
      }
      settled = true
      const buffers = createAvaRigBuffers(img, w, h)
      const canvas = canvasRef.current
      const ctx = canvas ? (ctxRef.current ?? canvas.getContext('2d')) : null
      if (!buffers || !ctx) {
        rigReadyRef.current = false
        rigImgRef.current = null
        rigBuffersRef.current = null
        setRigStatus({ photo: photoUrl, ready: false, error: true })
        return
      }
      ctxRef.current = ctx
      rigImgRef.current = img
      rigImgSizeRef.current = { w, h }
      rigBuffersRef.current = buffers
      rigReadyRef.current = true
      syncRigCanvasSize(rigRefs, true)
      setRigStatus({ photo: photoUrl, ready: true, error: false })
      if (readVoiceRef.current || blinkStartAtRef.current >= 0) {
        wakeRafRef.current()
      }
    }

    img.onload = handleLoad
    img.onerror = handleError
    img.src = photoUrl

    if (img.complete && img.naturalWidth > 0) {
      handleLoad()
    }

    return () => {
      cancelled = true
      img.onload = null
      img.onerror = null
      rigReadyRef.current = false
      rigImgRef.current = null
      rigBuffersRef.current = null
    }
  }, [variant, staticMode, persona.photo, photoMissing, rigRefs])

  // Coordinated 60fps Canvas2D animation loop + ~30Hz voice metric read and CSS variable updates.
  // Stops rAF once mouth settles to 0 and blink finishes so idle/listening/thinking/ended use zero CPU.
  useEffect(() => {
    const root = rootRef.current
    if (!animated || !root) {
      animatedRef.current = false
      wakeRafRef.current = () => undefined
      return
    }
    animatedRef.current = true
    let raf = 0
    let lastFrameAt = 0
    let lastRead = -1
    let sawLive = false
    let nullSince = -1
    let sim: SpeechSimulator | null = null
    let samplerGen = voiceGenRef.current
    const written = { mouth: -1, emph: -1, weave: 9 }

    const clearVoiceCss = () => {
      root.style.removeProperty('--mouth')
      root.style.removeProperty('--emph')
      root.style.removeProperty('--weave')
      delete root.dataset.voice
      written.mouth = -1
      written.emph = -1
      written.weave = 9
      lastRead = -1
      sawLive = false
      nullSince = -1
      sim = null
    }

    const writeVar = (
      name: '--mouth' | '--emph' | '--weave',
      key: keyof typeof written,
      value: number,
      step: number,
    ) => {
      if (Math.abs(value - written[key]) < step) return
      written[key] = value
      root.style.setProperty(name, value.toFixed(3))
    }

    const sampleVoiceTarget = (now: number): VisemeTarget => {
      let metrics: SpeechVisemeMetrics | null
      if (readMetricsRef.current) {
        metrics = readMetricsRef.current()
      } else if (readLevelRef.current) {
        const lvl = readLevelRef.current()
        metrics = lvl === null ? null : simulatedVisemeFromLevel(lvl, now)
      } else {
        metrics = neuralSpeechMetrics() ?? deviceSpeechMetrics()
      }

      if (metrics !== null) {
        sawLive = true
        nullSince = -1
        if (root.dataset.voice !== 'live') root.dataset.voice = 'live'
        return visemeTargetFromMetrics(metrics)
      }

      // No metrics yet (neural stream warming up) or brief pause between chunks; past grace, simulate speech.
      if (nullSince < 0) nullSince = now
      if (now - nullSince < (sawLive ? CHUNK_GAP_MS : DEVICE_GRACE_MS)) {
        return ZERO_TARGET
      }
      if (root.dataset.voice !== 'device') root.dataset.voice = 'device'
      sim ??= createSpeechSimulator()
      const lvl = sim.level(now)
      return visemeTargetFromMetrics(simulatedVisemeFromLevel(lvl, now))
    }

    const stepFrame = (now: number) => {
      raf = 0
      const dtMs = lastFrameAt > 0 ? now - lastFrameAt : 16.6667
      lastFrameAt = now

      if (samplerGen !== voiceGenRef.current) {
        samplerGen = voiceGenRef.current
        clearVoiceCss()
      }

      const reading = readVoiceRef.current
      let sampledThisTick = false
      if (reading) {
        if (lastRead < 0 || now - lastRead >= LEVEL_READ_MS) {
          lastRead = now
          sampledThisTick = true
          targetRef.current = sampleVoiceTarget(now)
        }
      } else {
        targetRef.current = ZERO_TARGET
        if (lastRead >= 0 || root.dataset.voice !== undefined) {
          clearVoiceCss()
        }
      }

      const viseme = smoothVisemeState(targetRef.current, visemeRef.current, dtMs)
      visemeRef.current = viseme

      if (reading && sampledThisTick) {
        writeVar('--mouth', 'mouth', viseme.open, 0.015)
        writeVar('--emph', 'emph', viseme.emph, 0.01)
        writeVar('--weave', 'weave', speakingWeave(now), 0.02)
      }

      let blink = 0
      if (blinkStartAtRef.current >= 0) {
        const elapsed = now - blinkStartAtRef.current
        if (elapsed >= BLINK_DURATION_MS) {
          blinkStartAtRef.current = -1
        } else if (elapsed > 0) {
          blink = blinkEnvelope(elapsed)
        }
      }

      drawRigPose(rigRefs, { ...viseme, blink })

      const keepGoing =
        reading ||
        blink > 0 ||
        blinkStartAtRef.current >= 0 ||
        viseme.open > 0 ||
        viseme.emph > 0 ||
        viseme.wide > 0 ||
        viseme.round > 0

      if (keepGoing) {
        raf = window.requestAnimationFrame(stepFrame)
      } else {
        lastFrameAt = 0
      }
    }

    const wakeRaf = () => {
      if (raf === 0) {
        raf = window.requestAnimationFrame(stepFrame)
      }
    }
    wakeRafRef.current = wakeRaf
    wakeRaf()

    return () => {
      animatedRef.current = false
      if (raf !== 0) window.cancelAnimationFrame(raf)
      raf = 0
      lastFrameAt = 0
      wakeRafRef.current = () => undefined
      clearVoiceCss()
      targetRef.current = { ...ZERO_TARGET }
      visemeRef.current = { ...ZERO_VISEME }
    }
  }, [animated, rigRefs])

  // Sync speaking state changes without tearing down the rAF mouth-release tail.
  useEffect(() => {
    readVoiceRef.current = readVoice
    voiceGenRef.current += 1
    if (!readVoice) {
      targetRef.current = { ...ZERO_TARGET }
      const root = rootRef.current
      if (root) {
        root.style.removeProperty('--mouth')
        root.style.removeProperty('--emph')
        root.style.removeProperty('--weave')
        delete root.dataset.voice
      }
      return
    }
    if (animated) wakeRafRef.current()
  }, [readVoice, animated])

  // Natural blinking at random intervals (attribute toggle + rAF Canvas2D blink wake, no React render).
  useEffect(() => {
    const root = rootRef.current
    if (!root || !animated || state === 'ended') return
    let timer = 0
    const blink = (thenDouble: boolean) => {
      root.dataset.blink = 'true'
      blinkStartAtRef.current = performance.now()
      wakeRafRef.current()
      timer = window.setTimeout(() => {
        delete root.dataset.blink
        timer = thenDouble
          ? window.setTimeout(() => blink(false), 180)
          : window.setTimeout(() => blink(Math.random() < 0.15), nextBlinkDelayMs())
      }, BLINK_DURATION_MS)
    }
    timer = window.setTimeout(() => blink(false), nextBlinkDelayMs())
    return () => {
      window.clearTimeout(timer)
      delete root.dataset.blink
      if (blinkStartAtRef.current >= 0) {
        blinkStartAtRef.current = -1
        if (animatedRef.current) wakeRafRef.current()
      }
    }
  }, [animated, state])

  // A small nod now and then while the candidate talks (the activity value changes as words arrive).
  const lastActivityRef = useRef(candidateActivity)
  useEffect(() => {
    const root = rootRef.current
    const changed = lastActivityRef.current !== candidateActivity
    lastActivityRef.current = candidateActivity
    if (!root || !changed || !animated || state !== 'listening') return
    root.dataset.talking = 'true'
    const timer = window.setTimeout(() => delete root.dataset.talking, TALKING_HOLD_MS)
    return () => window.clearTimeout(timer)
  }, [candidateActivity, animated, state])
  useEffect(() => {
    if (state !== 'listening' && rootRef.current) delete rootRef.current.dataset.talking
  }, [state])

  // Screen readers hear turn changes only, and only once a state has settled (no flicker between turns).
  const [announced, setAnnounced] = useState('')
  useEffect(() => {
    if (variant === 'badge') return
    const text = avatarAnnouncement(state, persona.name)
    if (!text) return
    const timer = window.setTimeout(() => setAnnounced(text), 600)
    return () => window.clearTimeout(timer)
  }, [state, variant, persona.name])

  const rawId = useId()
  const uid = `ava${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`

  // The illustration is Ava (a woman): it only stands in for the female persona's photo.
  const fallback =
    persona.gender === 'female' ? (
      <AvaPortrait uid={uid} />
    ) : (
      <span className={styles.initial}>{persona.name.charAt(0)}</span>
    )

  if (variant === 'badge') {
    return (
      <span className={`${styles.badge} ${className ?? ''}`} data-motion="static" aria-hidden="true">
        <InterviewerPortrait persona={persona} px={56} alt="" className={styles.photo} fallback={fallback} />
      </span>
    )
  }

  return (
    <div
      ref={rootRef}
      className={`${styles.tile} ${className ?? ''}`}
      data-state={state}
      data-motion={motion}
      data-testid="interviewer-avatar"
      role="group"
      aria-label={`${persona.name}, AI interviewer`}
    >
      <div className={styles.stage}>
        {/* Outer halo: follows her voice while she speaks, breathes while she listens or thinks. */}
        <span className={styles.halo} aria-hidden="true" />
        <div ref={frameRef} className={styles.frame}>
          {/* cam = the slow "live camera" drift and breath; pose = state posture + the lean with her speech. */}
          <div className={styles.cam}>
            <div className={styles.pose}>
              <InterviewerPortrait
                persona={persona}
                size="large"
                smallOnPhone
                px={640}
                alt={`${persona.name}, your AI interviewer`}
                className={styles.photo}
                fallback={fallback}
              />
              {mountRigCanvas ? (
                <canvas
                  ref={canvasRef}
                  className={`${styles.rigCanvas} ${rigReady ? styles.rigCanvasReady : ''}`}
                  aria-hidden="true"
                />
              ) : null}
            </div>
          </div>
          <span className={styles.glow} aria-hidden="true" />
          <span className={styles.ring} aria-hidden="true" />
        </div>
      </div>
      <div className={styles.label}>
        <span className={styles.name}>
          {persona.name} <span className={styles.role}>· AI interviewer</span>
        </span>
        <em className={styles.status}>
          {state === 'thinking' ? (
            <span className={styles.dots} aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
          ) : (
            <span className={styles.statusDot} aria-hidden="true" />
          )}
          {avatarStatusLabel(state)}
        </em>
      </div>
      <span className={styles.srOnly} aria-live="polite">
        {announced}
      </span>
    </div>
  )
}

/**
 * The fallback portrait (when the photo cannot load). Original artwork: a professional woman in a navy blazer and ivory blouse, calm and friendly,
 * against a soft neutral office backdrop. drawn on 240×180, framed at 192×144 (4:3 call tile); the face sits in the central square so a
 * circular crop (phone, lobby) still frames it. Layers: figure (breathing) > head (nod / tilt) > brows, eyes
 * (blink, gaze), mouth (lips + an opening driven by --mouth).
 */
function AvaPortrait({ uid }: { uid: string }) {
  const id = (name: string) => `${uid}-${name}`
  const url = (name: string) => `url(#${id(name)})`
  return (
    <svg
      className={styles.svg}
      viewBox="24 14 192 144"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={id('bg')} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#E7EBF0" />
          <stop offset="1" stopColor="#CDD5DF" />
        </linearGradient>
        <radialGradient id={id('light')} cx="0.22" cy="0.18" r="0.7">
          <stop offset="0" stopColor="#FFFFFF" stopOpacity="0.75" />
          <stop offset="1" stopColor="#FFFFFF" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={id('skin')} cx="0.42" cy="0.36" r="0.75">
          <stop offset="0" stopColor="#EDBE9F" />
          <stop offset="0.65" stopColor="#DFA584" />
          <stop offset="1" stopColor="#C98C6C" />
        </radialGradient>
        <linearGradient id={id('neck')} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#B97C5E" />
          <stop offset="0.45" stopColor="#D49A7A" />
          <stop offset="1" stopColor="#DDA686" />
        </linearGradient>
        <linearGradient id={id('hair')} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#4A3328" />
          <stop offset="1" stopColor="#2A1B15" />
        </linearGradient>
        <linearGradient id={id('blazer')} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#2B3A5C" />
          <stop offset="1" stopColor="#1B2540" />
        </linearGradient>
        <radialGradient id={id('blush')}>
          <stop offset="0" stopColor="#D9786E" stopOpacity="0.22" />
          <stop offset="1" stopColor="#D9786E" stopOpacity="0" />
        </radialGradient>
        <clipPath id={id('eyeL')}>
          <path d="M100.6 76.2C103.8 72.3 111.6 72.1 115.2 75.9C111.8 79.2 104.2 79.4 100.6 76.2Z" />
        </clipPath>
        <clipPath id={id('eyeR')}>
          <path d="M139.4 76.2C136.2 72.3 128.4 72.1 124.8 75.9C128.2 79.2 135.8 79.4 139.4 76.2Z" />
        </clipPath>
      </defs>

      {/* Backdrop: a softly lit neutral office wall with an out-of-focus window and shelf. */}
      <rect width="240" height="180" fill={url('bg')} />
      <rect x="14" y="16" width="58" height="92" rx="4" fill="#F4F6F9" opacity="0.55" />
      <rect x="182" y="58" width="46" height="5" rx="2.5" fill="#B9C3CF" opacity="0.6" />
      <rect x="188" y="40" width="9" height="18" rx="2" fill="#AEB9C6" opacity="0.45" />
      <rect x="200" y="46" width="12" height="12" rx="6" fill="#9FB3A6" opacity="0.4" />
      <rect width="240" height="180" fill={url('light')} />

      <g className={styles.figure}>
        {/* Hair behind the head (shoulder length). */}
        <path
          d="M83 74C80 46 98 30 120 30C143 30 161 46 158 74C157 92 160 108 166 121C162 126 154 128 147 125C143 123 140 121 138 119L102 119C100 121 97 123 93 125C86 128 78 126 74 121C80 108 84 92 83 74Z"
          fill={url('hair')}
        />

        {/* Neck and the shadow under the chin. */}
        <path d="M106 96L105.5 121C110 129 130 129 134.5 121L134 96Z" fill={url('neck')} />
        <ellipse cx="120" cy="112" rx="11" ry="3.2" fill="#A9694F" opacity="0.28" />

        {/* Ivory blouse, then the navy blazer with lapels. */}
        <path d="M106 125L134 125L129 150L125 180L115 180L111 150Z" fill="#F3EEE7" />
        <path d="M110.5 124.5L120 141L129.5 124.5C126 127.5 114 127.5 110.5 124.5Z" fill="#D9A07F" />
        <path d="M106.5 124.5L110.5 124.5L120 141L112.5 138.5Z" fill="#E4DCD1" />
        <path d="M133.5 124.5L129.5 124.5L120 141L127.5 138.5Z" fill="#E4DCD1" />
        <path d="M36 180C40 151 63 137 94 130.5L107 125.5L112 150L116 180Z" fill={url('blazer')} />
        <path d="M204 180C200 151 177 137 146 130.5L133 125.5L128 150L124 180Z" fill={url('blazer')} />
        <path d="M107 125.5L97.5 139.5L105 145L101.5 153L116 180L112 150Z" fill="#33446A" />
        <path d="M133 125.5L142.5 139.5L135 145L138.5 153L124 180L128 150Z" fill="#33446A" />
        <path d="M97.5 139.5L105 145" stroke="#18213A" strokeWidth="0.8" opacity="0.7" />
        <path d="M142.5 139.5L135 145" stroke="#18213A" strokeWidth="0.8" opacity="0.7" />
        <path d="M60 152C64 147 70 143 77 140" stroke="#3A4B72" strokeWidth="1.2" fill="none" opacity="0.6" />
        <path d="M180 152C176 147 170 143 163 140" stroke="#3A4B72" strokeWidth="1.2" fill="none" opacity="0.6" />

        <g className={styles.head}>
          {/* Ears, mostly under the hair. */}
          <ellipse cx="92.5" cy="80" rx="4" ry="7" fill="#CF9474" />
          <ellipse cx="147.5" cy="80" rx="4" ry="7" fill="#CF9474" />
          <circle cx="93" cy="87.5" r="1.3" fill="#E9D6A8" />
          <circle cx="147" cy="87.5" r="1.3" fill="#E9D6A8" />

          {/* Face. */}
          <path
            d="M92.5 72C92.5 52 104.5 42 120 42C135.5 42 147.5 52 147.5 72C147.5 86 143.5 98 136 105.5C131 110.5 126 113.5 120 113.5C114 113.5 109 110.5 104 105.5C96.5 98 92.5 86 92.5 72Z"
            fill={url('skin')}
          />
          <path
            d="M141 92C139 99 135.5 104.5 131 108.5C127.5 111.5 124 113 120 113.5C126 113.5 131 110.5 136 105.5C139 102.5 141.5 98 143 93Z"
            fill="#B97B5D"
            opacity="0.35"
          />
          <ellipse cx="104" cy="90" rx="8" ry="5" fill={url('blush')} />
          <ellipse cx="136" cy="90" rx="8" ry="5" fill={url('blush')} />

          {/* Nose: a soft shadow on one side, the nostril line, a highlight on the tip. */}
          <path d="M118.3 84.5C117.9 87.5 117.7 89.6 118.2 91.6" stroke="#B5785B" strokeWidth="0.9" fill="none" opacity="0.22" strokeLinecap="round" />
          <path d="M116.4 93.4C118 95 122 95 123.6 93.4" stroke="#A86B50" strokeWidth="1" fill="none" opacity="0.7" strokeLinecap="round" />
          <ellipse cx="120.6" cy="90.6" rx="1.6" ry="1" fill="#F4CDB2" opacity="0.7" />

          {/* Eyes: sclera, iris and lash line blink together; the iris group shifts for gaze. */}
          <g className={styles.eye}>
            <path d="M100.6 76.2C103.8 72.3 111.6 72.1 115.2 75.9C111.8 79.2 104.2 79.4 100.6 76.2Z" fill="#F7F3EF" />
            <g clipPath={url('eyeL')}>
              <g className={styles.iris}>
                <circle cx="108" cy="75.8" r="3.2" fill="#5A3B2A" />
                <circle cx="108" cy="75.8" r="1.5" fill="#1C120D" />
                <circle cx="109.1" cy="74.7" r="0.85" fill="#FFFFFF" opacity="0.9" />
              </g>
            </g>
            <path d="M100.2 76.1C103.6 71.6 111.8 71.4 115.6 75.6" stroke="#2A1C15" strokeWidth="1.4" fill="none" strokeLinecap="round" />
          </g>
          <g className={styles.eye}>
            <path d="M139.4 76.2C136.2 72.3 128.4 72.1 124.8 75.9C128.2 79.2 135.8 79.4 139.4 76.2Z" fill="#F7F3EF" />
            <g clipPath={url('eyeR')}>
              <g className={styles.iris}>
                <circle cx="132" cy="75.8" r="3.2" fill="#5A3B2A" />
                <circle cx="132" cy="75.8" r="1.5" fill="#1C120D" />
                <circle cx="133.1" cy="74.7" r="0.85" fill="#FFFFFF" opacity="0.9" />
              </g>
            </g>
            <path d="M139.8 76.1C136.4 71.6 128.2 71.4 124.4 75.6" stroke="#2A1C15" strokeWidth="1.4" fill="none" strokeLinecap="round" />
          </g>
          <path d="M102.5 72.4C106 69.9 111 69.8 114 71.6" stroke="#B07357" strokeWidth="0.7" fill="none" opacity="0.5" />
          <path d="M137.5 72.4C134 69.9 129 69.8 126 71.6" stroke="#B07357" strokeWidth="0.7" fill="none" opacity="0.5" />

          {/* Brows. */}
          <g className={styles.brows}>
            <path d="M99.5 69C103 65.2 110 64.4 116.5 66.4L116 68C110 66.6 104 67.2 100 69.8Z" fill="#3A281F" />
            <path d="M140.5 69C137 65.2 130 64.4 123.5 66.4L124 68C130 66.6 136 67.2 140 69.8Z" fill="#3A281F" />
          </g>

          {/* Mouth: inner mouth + teeth open with --mouth; the lower lip drops with it. */}
          <g className={styles.mouth}>
            <g className={styles.mouthOpen}>
              <path d="M111.5 102C115 103.6 125 103.6 128.5 102C127 109 113 109 111.5 102Z" fill="#5B2724" />
              <path d="M113.2 102.5C116.5 103.4 123.5 103.4 126.8 102.5L126.2 104.2C123 104.8 117 104.8 113.8 104.2Z" fill="#F3EEE8" />
            </g>
            <path className={styles.lowerLip} d="M111 102.2C114 106.8 126 106.8 129 102.2C125 103.6 115 103.6 111 102.2Z" fill="#C2716A" />
            <path d="M110 101.6C113 99.4 117 99.3 120 100.4C123 99.3 127 99.4 130 101.6C126 102.8 114 102.8 110 101.6Z" fill="#B0605A" />
            <path d="M109.8 101.5C114 103 126 103 130.2 101.5" stroke="#8A443E" strokeWidth="0.8" fill="none" strokeLinecap="round" />
          </g>

          {/* Front hair: a side part sweeping across the forehead, framing the face. */}
          <path
            d="M108 36C110 43 114 47 121 48.5C131 50.5 141 53 146.5 60C150 65 151.5 74 151.8 92L157 88C160 60 150 34 124 31C116 30.5 110 32.5 108 36Z"
            fill={url('hair')}
          />
          <path
            d="M108 36C101 41 95.5 50 93.5 62C92.6 70 92.4 80 91.5 92L86 88C82 60 92 38 108 36Z"
            fill={url('hair')}
          />
          <path d="M111 38.5C116 43.5 126 45.5 137 48.5C143 50.5 148 55 150.5 62" stroke="#6E4E3D" strokeWidth="1" fill="none" opacity="0.55" strokeLinecap="round" />
          <path d="M116 35C126 36 140 41 148 50" stroke="#6E4E3D" strokeWidth="0.8" fill="none" opacity="0.4" strokeLinecap="round" />
          <path d="M104 39C98 45 95 53 93.5 64" stroke="#6E4E3D" strokeWidth="0.8" fill="none" opacity="0.4" strokeLinecap="round" />
        </g>
      </g>
    </svg>
  )
}
