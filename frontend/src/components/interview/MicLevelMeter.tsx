import { useEffect, useRef } from 'react'
import styles from './MicLevelMeter.module.css'

const BARS = 5
/** Below this RMS the meter rests (room hiss). */
const FLOOR = 0.012
/** RMS that fills every bar. */
const CEILING = 0.12

/** 0..1 loudness from one analyser frame (pure, for tests). */
export function levelFromSamples(samples: Float32Array): number {
  if (!samples.length) return 0
  let sum = 0
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i]
  const rms = Math.sqrt(sum / samples.length)
  if (rms <= FLOOR) return 0
  return Math.min(1, (rms - FLOOR) / (CEILING - FLOOR))
}

/**
 * A small live microphone meter: the candidate sees they are being heard while they talk (the transcript itself
 * appears when each sentence ends). Reads the same microphone stream, draws with CSS variables (no React re-render
 * per frame), and stops all work while `active` is false.
 */
export function MicLevelMeter({ stream, active }: { stream: MediaStream | null; active: boolean }) {
  const rootRef = useRef<HTMLSpanElement>(null)
  const analyserRef = useRef<AnalyserNode | null>(null)
  const ctxRef = useRef<AudioContext | null>(null)

  // One audio graph per microphone stream (not one per turn), closed when the stream changes or the meter unmounts.
  useEffect(() => {
    const track = stream?.getAudioTracks().find((t) => t.readyState === 'live')
    if (!track) return
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctor) return
    let ctx: AudioContext
    try {
      ctx = new Ctor()
    } catch {
      return
    }
    const source = ctx.createMediaStreamSource(new MediaStream([track]))
    const analyser = ctx.createAnalyser()
    analyser.fftSize = 512
    source.connect(analyser)
    ctxRef.current = ctx
    analyserRef.current = analyser
    return () => {
      analyserRef.current = null
      ctxRef.current = null
      try {
        source.disconnect()
      } catch {
        // already disconnected
      }
      void ctx.close().catch(() => undefined)
    }
  }, [stream])

  // Animate only while it is the candidate's turn.
  useEffect(() => {
    const root = rootRef.current
    const analyser = analyserRef.current
    if (!root) return
    if (!active || !analyser) {
      root.style.setProperty('--level', '0')
      root.dataset.hearing = 'false'
      return
    }
    // Safari / iOS start audio contexts suspended; the candidate has already interacted (joined), so resume works.
    if (ctxRef.current?.state === 'suspended') void ctxRef.current.resume().catch(() => undefined)
    const data = new Float32Array(analyser.fftSize)
    let smooth = 0
    let raf = 0
    let last = 0
    const frame = (t: number) => {
      raf = requestAnimationFrame(frame)
      if (t - last < 50) return // ~20 fps is plenty for a meter
      last = t
      analyser.getFloatTimeDomainData(data)
      const level = levelFromSamples(data)
      smooth = level > smooth ? level : smooth * 0.82 + level * 0.18
      root.style.setProperty('--level', smooth.toFixed(3))
      root.dataset.hearing = smooth > 0.08 ? 'true' : 'false'
    }
    raf = requestAnimationFrame(frame)
    return () => {
      cancelAnimationFrame(raf)
      root.style.setProperty('--level', '0')
      root.dataset.hearing = 'false'
    }
  }, [active, stream])

  return (
    <span ref={rootRef} className={styles.meter} data-active={active} aria-hidden="true">
      {Array.from({ length: BARS }, (_, i) => (
        <span key={i} className={styles.bar} style={{ ['--i' as string]: i }} />
      ))}
    </span>
  )
}
