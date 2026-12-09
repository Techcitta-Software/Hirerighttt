/** Ids of the simple 4-section home page that in-page links and scroll navigation target. */
export const SECTION_ID = {
  hero: 'hero',
  how: 'how',
  questions: 'questions',
  closing: 'closing',
} as const

export type SectionId = (typeof SECTION_ID)[keyof typeof SECTION_ID]

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

/** Scrolls smoothly to a section (or jumps under reduced motion) and moves focus to it. */
export function scrollToSection(id: SectionId) {
  const el = document.getElementById(id)
  if (!el) return
  el.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' })
  el.focus({ preventScroll: true })
}
