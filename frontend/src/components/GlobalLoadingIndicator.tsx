import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { subscribePending } from '../lib/loadingTracker'
import { SignalLoader } from './SignalLoader'
import styles from './GlobalLoadingIndicator.module.css'

/** Sign-in screens show their own button spinner; the live interview room has its own status lines. */
const EXCLUDED = [/^\/login/, /^\/signup/, /^\/organizations\/signup/, /^\/forgot-password/, /^\/reset-password/, /^\/logout/, /^\/interview(\/now)?$/]

/** Veil appears almost immediately (80ms) so background clicks/actions are promptly blocked. */
const VEIL_AFTER_MS = 80
/** Once up, stay long enough to read as intentional rather than a flicker. */
const MIN_VISIBLE_MS = 250
/**
 * Long jobs (resume parsing, report generation) show their own progress on the page; after this long the
 * veil steps aside so it never traps someone behind a request that is slow to settle.
 */
const MAX_VISIBLE_MS = 12000

/**
 * Shown whenever the app waits on the server: a light veil with the voice-waveform mark if the wait runs long.
 */
export function GlobalLoadingIndicator() {
  const { pathname } = useLocation()
  const [pending, setPending] = useState(0)
  const [veilOn, setVeilOn] = useState(false)
  const [timedOut, setTimedOut] = useState(false)

  useEffect(() => subscribePending(setPending), [])

  // Veil: only if the wait is still unresolved after VEIL_AFTER_MS.
  useEffect(() => {
    if (pending > 0 && !veilOn) {
      const t = window.setTimeout(() => setVeilOn(true), VEIL_AFTER_MS)
      return () => window.clearTimeout(t)
    }
    if (pending === 0 && veilOn) {
      const t = window.setTimeout(() => {
        setVeilOn(false)
        setTimedOut(false)
      }, MIN_VISIBLE_MS)
      return () => window.clearTimeout(t)
    }
    return undefined
  }, [pending, veilOn])

  useEffect(() => {
    if (!veilOn) return undefined
    const t = window.setTimeout(() => setTimedOut(true), MAX_VISIBLE_MS)
    return () => window.clearTimeout(t)
  }, [veilOn])

  const allowed = !EXCLUDED.some((re) => re.test(pathname))
  const showVeil = veilOn && !timedOut && allowed

  // Fades in with CSS (see the module); reduced motion turns the fade off there.
  return (
    <>
      {showVeil ? (
        <div
          className={styles.veil}
          data-testid="global-loading"
          onClick={(e) => {
            e.stopPropagation()
            e.preventDefault()
          }}
          onMouseDown={(e) => {
            e.stopPropagation()
            e.preventDefault()
          }}
          onPointerDown={(e) => {
            e.stopPropagation()
            e.preventDefault()
          }}
          onTouchStart={(e) => {
            e.stopPropagation()
            e.preventDefault()
          }}
          role="dialog"
          aria-modal="true"
          aria-label="Loading"
        >
          <SignalLoader label="Loading" size={56} />
        </div>
      ) : null}
    </>
  )
}
