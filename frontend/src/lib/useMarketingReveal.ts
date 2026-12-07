import { useEffect, useRef, useState } from 'react'

/** Returns true when an element's top edge sits inside or past the reveal threshold of the viewport. */
export function shouldRevealElement(rectTop: number, viewportHeight: number, buffer = 48): boolean {
  return rectTop <= viewportHeight + buffer
}

/**
 * One-shot scroll reveal for below-the-fold marketing sections.
 * Always renders visible during SSR, when `prefers-reduced-motion: reduce` is active,
 * when the element already sits in or above the viewport on mount, or when IntersectionObserver is unavailable.
 * Pairs IntersectionObserver (threshold: 0.01) with passive scroll/resize listeners so tall mobile blocks
 * and fast scrolls never remain stuck at opacity: 0.
 */
export function useMarketingReveal<T extends HTMLElement = HTMLElement>(threshold = 0.01) {
  const ref = useRef<T | null>(null)
  const [state, setState] = useState<'visible' | 'hidden'>('visible')

  useEffect(() => {
    const el = ref.current
    if (!el || typeof window === 'undefined') return

    const reducedMotion =
      typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reducedMotion || typeof IntersectionObserver !== 'function') {
      setState('visible')
      return
    }

    if (shouldRevealElement(el.getBoundingClientRect().top, window.innerHeight, 48)) {
      setState('visible')
      return
    }

    setState('hidden')

    let observer: IntersectionObserver | null = null
    let done = false

    const cleanup = () => {
      observer?.disconnect()
      window.removeEventListener('scroll', checkVisible)
      window.removeEventListener('resize', checkVisible)
    }

    const reveal = () => {
      if (done) return
      done = true
      setState('visible')
      cleanup()
    }

    function checkVisible() {
      if (!ref.current) return
      if (shouldRevealElement(ref.current.getBoundingClientRect().top, window.innerHeight, 48)) {
        reveal()
      }
    }

    try {
      observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting || shouldRevealElement(entry.boundingClientRect.top, window.innerHeight, 32)) {
              reveal()
              break
            }
          }
        },
        { threshold },
      )
      observer.observe(el)
      window.addEventListener('scroll', checkVisible, { passive: true })
      window.addEventListener('resize', checkVisible, { passive: true })
    } catch {
      reveal()
    }

    return cleanup
  }, [threshold])

  return {
    ref,
    revealProps: {
      'data-reveal': state,
    } as const,
  }
}
