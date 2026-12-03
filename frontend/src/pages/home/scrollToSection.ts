import type { MouseEvent } from 'react'

/** Ids of the home page sections that in-page links point at (`/#how`, `/#report`). */
export const SECTION_ID = { how: 'how', report: 'report' } as const
export type SectionId = (typeof SECTION_ID)[keyof typeof SECTION_ID]

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/**
 * Scrolls a section into view (smoothly unless the visitor asked for reduced motion) and moves keyboard focus
 * to it, so the next Tab continues from that section. The section's `scroll-margin-top` keeps it clear of the
 * sticky nav.
 */
export function scrollToSection(id: SectionId) {
  const el = document.getElementById(id)
  if (!el) return
  el.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' })
  el.focus({ preventScroll: true })
}

/** onClick for `<a href="#id">`: same destination as the native jump, with the smooth scroll and focus above. */
export function onSectionLinkClick(e: MouseEvent<HTMLAnchorElement>, id: SectionId) {
  e.preventDefault()
  scrollToSection(id)
}
