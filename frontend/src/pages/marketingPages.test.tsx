import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SiteFooter } from '../components/SiteFooter'
import {
  DEMO_DEFAULT_MESSAGE,
  nextMessageForModeSwitch,
  submitContactEnquiry,
  validateContactForm,
} from '../lib/contactForm'
import { INVITE_ERROR_KEY } from '../lib/pendingJobApply'
import { shouldRevealElement } from '../lib/useMarketingReveal'
import { ContactPage } from './ContactPage'
import { HomePage } from './HomePage'
import { ConversationPreviewDialog } from './home/ConversationPreviewDialog'
import { DEMO_ANSWERS } from './home/content'
import { focusTrapTarget } from './home/focusTrap'
import { PricingPage } from './PricingPage'
import { RecruiterPage } from './RecruiterPage'
import { SolutionsPage } from './SolutionsPage'
import { WhyPage } from './WhyPage'

function memoryStorage() {
  const map = new Map<string, string>()
  return {
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => void map.set(k, String(v)),
    removeItem: (k: string) => void map.delete(k),
    clear: () => map.clear(),
    key: () => null,
    get length() {
      return map.size
    },
  }
}

const html = (el: ReactElement, initialEntries?: string[]) =>
  renderToStaticMarkup(createElement(MemoryRouter, initialEntries ? { initialEntries } : null, el))

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage())
  vi.stubGlobal('sessionStorage', memoryStorage())
})
afterEach(() => vi.unstubAllGlobals())

const homeCss = readFileSync(join(__dirname, 'HomePage.module.css'), 'utf8')
const whyCss = readFileSync(join(__dirname, 'WhyPage.module.css'), 'utf8')
const whyTsx = readFileSync(join(__dirname, 'WhyPage.tsx'), 'utf8')
const recruiterCss = readFileSync(join(__dirname, 'RecruiterPage.module.css'), 'utf8')
const recruiterTsx = readFileSync(join(__dirname, 'RecruiterPage.tsx'), 'utf8')
const pricingCss = readFileSync(join(__dirname, 'PricingPage.module.css'), 'utf8')
const contactCss = readFileSync(join(__dirname, 'ContactPage.module.css'), 'utf8')
const contactTsx = readFileSync(join(__dirname, 'ContactPage.tsx'), 'utf8')
const revealSrc = readFileSync(join(__dirname, '../lib/useMarketingReveal.ts'), 'utf8')

describe('SolutionsPage (for hiring teams)', () => {
  it('sends organisation CTAs to organisation sign-up, not the candidate sign-up', () => {
    const page = html(createElement(SolutionsPage))
    const out = page.slice(page.indexOf('<main'), page.indexOf('</main>'))
    expect(out).not.toMatch(/href="\/signup"/)
    // 4 solution cards + the closing "Get Started Free" button
    expect(out.match(/href="\/organizations\/signup"/g)?.length).toBe(5)
  })

  it('gives each "Explore Solution" link a distinct accessible name', () => {
    const out = html(createElement(SolutionsPage))
    const labels = [...out.matchAll(/aria-label="(Explore solution: [^"]+)"/g)].map((m) => m[1])
    expect(labels).toHaveLength(4)
    expect(new Set(labels).size).toBe(4)
  })

  it('has no focusable button that does nothing in the decorative studio mock-up', () => {
    const out = html(createElement(SolutionsPage))
    expect(out).not.toContain('Microphone active')
  })
})

describe('HomePage hero & 3D landing flow', () => {
  it('renders skip link before nav and all 10 exact landing bands inside focusable #top main', () => {
    const out = html(createElement(HomePage))
    expect(out.indexOf('Skip to content')).toBeGreaterThan(-1)
    expect(out.indexOf('Skip to content')).toBeLessThan(out.indexOf('<header'))
    expect(out).toMatch(/<a [^>]*href="#top"[^>]*>Skip to content<\/a>/)
    expect(out).toMatch(/<main id="top" tabindex="-1"/)

    const main = out.slice(out.indexOf('<main'), out.indexOf('</main>'))
    expect(main.match(/<section/g)).toHaveLength(10)
    for (const id of [
      'home',
      'trust',
      'how',
      'features',
      'candidates',
      'recruiters',
      'product',
      'security',
      'pricing',
      'final',
    ]) {
      expect(main).toMatch(new RegExp(`<section[^>]*id="${id}"[^>]*tabindex="-1"`))
    }
  })

  it('includes the exact FynTalent hero headline, live badge, and candidate/platform CTAs', () => {
    const out = html(createElement(HomePage))
    expect(out).toContain('AI interviewer · Live')
    expect(out).toContain('Your Future')
    expect(out).toContain('Starts with')
    expect(out).toContain('Understanding You.')
    expect(out).toContain('Start Your Interview')
    expect(out).toContain('Explore the Platform')
  })

  it('wires header, sections, and footer E2E to real app routes with no placeholder alert() calls', () => {
    const out = html(createElement(HomePage))
    expect(out).toContain('href="/login"')
    expect(out).toContain('href="/signup"')
    expect(out).toContain('href="/organizations"')
    expect(out).toContain('href="/organizations/signup"')
    expect(out).toContain('href="/pricing"')
    expect(out).toContain('href="/career-view"')
    expect(out).toContain('href="/why"')
    expect(out).toContain('href="/privacy"')
    expect(out).toContain('href="/terms"')
    expect(out).toContain('href="/contact"')
    expect(out).not.toContain('window.alert')
    for (const m of out.matchAll(/<a [^>]*target="_blank"[^>]*>/g)) expect(m[0]).toMatch(/rel="[^"]*noopener/)
  })

  it('renders features deck, product preview triggers, and pricing links without numbered eyebrows', () => {
    const out = html(createElement(HomePage))
    expect(out).toContain('Nine ways it')
    expect(out).not.toContain('Not Just an Interview.')
    expect(out).toContain('Show Your Potential.')
    expect(out).toContain('Find the right talent.')
    expect(out).toContain('With intelligence.')
    expect(out).toContain('Shortlist')
    expect(out).toContain('Skill shape')
    expect(out).toContain('Explore Recruiter Platform')
    expect(out).toContain('Start with a clear home base')
    expect(out).toContain('aria-label="Product tour"')
    expect(out).toContain('Your Interviews.')
    expect(out).toContain('Simple plans,')
    expect(out).toContain('Your Next')
    expect(out).not.toContain('role="dialog"')
  })
})

describe('HomePage conversation preview dialog', () => {
  const noop = () => { }
  const dialog = () =>
    html(createElement(ConversationPreviewDialog, { onClose: noop, onSeeSample: noop }))

  it('is not rendered until a CTA opens it; all six product tour screen buttons are rendered', () => {
    const out = html(createElement(HomePage))
    expect(out).not.toContain('role="dialog"')
    expect(out.match(/aria-label="Show screen [1-6]"/g)).toHaveLength(6)
  })

  it('is a labelled modal with a close button, four options and a sign-up link', () => {
    const out = dialog()
    expect(out).toMatch(/role="dialog"[^>]*aria-modal="true"[^>]*aria-labelledby="home-dialog-title"/)
    expect(out).toMatch(/<h2 id="home-dialog-title"[^>]*tabindex="-1"/)
    expect(out).toContain('aria-label="Close dialog"')
    for (const answer of DEMO_ANSWERS) {
      const escaped = answer.label.replace(/'/g, '&#x27;').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      expect(out).toMatch(new RegExp(`<button type="button"[^>]*><span>${escaped}</span>`))
    }
    expect(out).toMatch(/href="\/signup"[^>]*>Create a free account/)
  })

  it('traps Tab: wraps last → first and first → last, leaves inner moves to the browser', () => {
    const items = ['close', 'option', 'signup']
    expect(focusTrapTarget(items, 'signup', false, true)).toBe('close')
    expect(focusTrapTarget(items, 'close', true, true)).toBe('signup')
    expect(focusTrapTarget(items, 'option', false, true)).toBeNull()
    expect(focusTrapTarget(items, 'option', true, true)).toBeNull()
    // from the focused heading (inside, not in the list) the browser's next/previous stays inside
    expect(focusTrapTarget(items, 'heading', false, true)).toBeNull()
    // focus that escaped the dialog is pulled back in
    expect(focusTrapTarget(items, 'body', false, false)).toBe('close')
    expect(focusTrapTarget(items, 'body', true, false)).toBe('signup')
    expect(focusTrapTarget([], 'body', false, false)).toBeNull()
  })
})

describe('SiteFooter social links', () => {
  it('does not link to generic social home pages (no real HireRighttt profiles yet)', () => {
    const out = html(createElement(SiteFooter))
    expect(out).not.toMatch(/href="https:\/\/(www\.)?(linkedin|instagram|facebook)\.com\/?"/)
    for (const m of out.matchAll(/<a [^>]*target="_blank"[^>]*>/g)) expect(m[0]).toMatch(/rel="[^"]*noopener/)
  })

  it('home page still shows the job-link notice above the hero', () => {
    sessionStorage.setItem(INVITE_ERROR_KEY, 'Job link not found or expired.')
    const out = html(createElement(HomePage))
    const main = out.slice(out.indexOf('<main'))
    expect(main.indexOf('Job link not found or expired.')).toBeGreaterThan(-1)
    expect(main.indexOf('Job link not found or expired.')).toBeLessThan(main.indexOf('id="home"'))
  })
})

describe('HomePage document head (index.html)', () => {
  const indexHtml = readFileSync(join(__dirname, '../../index.html'), 'utf8')
  const appSource = readFileSync(join(__dirname, '../App.tsx'), 'utf8')
  const meta = (attr: 'name' | 'property', key: string) =>
    indexHtml.match(new RegExp(`<meta\\s+${attr}="${key}"\\s+content="([^"]*)"`))?.[1]

  it('uses the same title for "/" before and after the app loads, so the tab does not flip', () => {
    const routeTitle = appSource.match(/'\/':\s*'([^']+)'/)?.[1]
    expect(routeTitle).toBeTruthy()
    expect(indexHtml).toContain(`<title>${routeTitle}</title>`)
    expect(meta('property', 'og:title')).toBe(routeTitle)
    expect(meta('name', 'twitter:title')).toBe(routeTitle)
  })

  it('describes the candidate offer in one consistent description', () => {
    const description = indexHtml.match(/<meta\s+name="description"\s+content="([^"]*)"/)?.[1] ?? ''
    expect(description).toMatch(/AI interviewer/)
    expect(description.length).toBeGreaterThan(50)
    expect(description.length).toBeLessThanOrEqual(160)
    expect(meta('property', 'og:description')).toBe(description)
    expect(meta('name', 'twitter:description')).toBe(description)
  })

  it('declares the language, viewport, theme colour and an icon that exists', () => {
    expect(indexHtml).toMatch(/<html lang="en">/)
    expect(indexHtml).toMatch(/<meta name="viewport" content="width=device-width, initial-scale=1.0"/)
    expect(indexHtml).toMatch(/<meta name="theme-color" content="#[0-9a-f]{6}"/i)
    for (const m of indexHtml.matchAll(/<link rel="(?:icon|apple-touch-icon)"[^>]*href="\/([^"]+)"/g)) {
      expect(() => readFileSync(join(__dirname, '../../public', m[1]))).not.toThrow()
    }
  })

  it('never points canonical or og:url at a made-up or placeholder domain', () => {
    expect(indexHtml).not.toMatch(/example\.(com|org|test)|your-domain|localhost/)
    for (const m of indexHtml.matchAll(/(?:rel="canonical"[^>]*href|property="og:(?:url|image)"[^>]*content)="([^"]+)"/g)) {
      expect(m[1]).toMatch(/^https:\/\//)
    }
  })
})

describe('HomePage landing assets & branding', () => {
  it('renders FynTalent BrandLogo and scoped landing styles', () => {
    const out = html(createElement(HomePage))
    expect(out).toContain('FynTalent')
    expect(out).toContain('class="hrLanding"')
  })
})

describe('WhyPage (/why)', () => {
  it('starts with a skip link to #top, keeps exact 4 bands, and renders hero unclipped with canonical tokens', () => {
    const out = html(createElement(WhyPage))
    const main = out.slice(out.indexOf('<main'), out.indexOf('</main>'))
    expect(out.indexOf('Skip to content')).toBeGreaterThan(-1)
    expect(out.indexOf('Skip to content')).toBeLessThan(out.indexOf('<header'))
    expect(out).toMatch(/<a [^>]*href="#top"[^>]*>Skip to content<\/a>/)
    expect(out).toMatch(/<main id="top" tabindex="-1"/)
    expect(main.match(/<section/g)).toHaveLength(4)
    expect(main).not.toContain('Governance &amp; trust')
    expect(out).not.toContain('data-reveal="hidden"')
    expect(whyCss).toContain('.mkContainer')
    expect(whyCss).toContain('--hero-y')
    expect(whyCss).toContain('--section-y')
    expect(whyCss).not.toContain('--marketing-frame-h')
    expect(whyCss).not.toContain('--why-')
    expect(whyCss).not.toMatch(/#(?:0f172a|334155|475569|64748b|cbd5e1|f1f5f9|e2e8f0|f8fafc|1e1b4b|6366f1)\b/i)
  })

  it('restores the classic orbital SVG (POSSIBILITY, OPPORTUNITY, ?) hidden from assistive tech and paused in reduced motion', () => {
    const out = html(createElement(WhyPage))
    const main = out.slice(out.indexOf('<main'), out.indexOf('</main>'))
    const svg = main.match(/<svg[\s\S]*?<\/svg>/)?.[0] ?? ''
    expect(svg).toContain('viewBox="-16 -16 552 522"')
    expect(svg).toContain('role="img"')
    expect(svg).toContain('aria-hidden="true"')
    expect(svg).toContain('POSSIBILITY')
    expect(svg).toContain('OPPORTUNITY')
    expect(svg).toContain('>?</text>')
    expect(svg.match(/pathTravel/g)?.length).toBeGreaterThanOrEqual(2)
    expect(svg.match(/pulse/g)?.length).toBe(4)
    expect(whyCss).toMatch(/\.heroVisual\s*\{[\s\S]*?aspect-ratio:\s*552\s*\/\s*522/)
    expect(whyCss).toMatch(/\.heroVisual svg\s*\{[^}]*width:\s*auto;[^}]*max-width:\s*100%;[^}]*height:\s*100%;[^}]*max-height:\s*100%/)
    expect(whyCss).toMatch(
      /@media \(prefers-reduced-motion: reduce\)[\s\S]*\.page \*,[\s\S]*\.page \*::before,[\s\S]*\.page \*::after\s*\{[\s\S]*animation:\s*none !important;[\s\S]*transition:\s*none !important;/,
    )
    expect(whyCss).toMatch(/\.compareRow\.tableHead\s*\{\s*display:\s*none;/)
  })

  it('renders accessible tablist/tab/tabpanel semantics and 3-row matrix with grounded truths', () => {
    const out = html(createElement(WhyPage))
    const main = out.slice(out.indexOf('<main'), out.indexOf('</main>'))
    expect(main.match(/role="tablist"/g)).toHaveLength(2)
    expect(main.match(/role="tabpanel"/g)).toHaveLength(2)
    expect(main.match(/role="tab"/g)).toHaveLength(5)
    expect(main).toContain('id="why-aud-candidate"')
    expect(main).toContain('id="why-aud-organization"')
    expect(main).toContain('aria-controls="compare-panel"')
    expect(main).toContain('aria-selected="true"')
    expect(main).toContain('aria-selected="false"')
    expect(main).toContain('id="why-step-0"')
    expect(main).toContain('id="why-step-1"')
    expect(main).toContain('id="why-step-2"')
    expect(main).toContain('aria-controls="demo-panel"')

    const comparePanel = main.slice(main.indexOf('id="compare-panel"'), main.indexOf('id="product"'))
    expect(comparePanel).toContain('Where it starts')
    expect(comparePanel).toContain('What you get')
    expect(comparePanel).toContain('What comes next')
    expect(comparePanel.match(/The usual journey/g)).toHaveLength(4)
    expect(comparePanel).toContain('15-min')
    expect(comparePanel).toContain('20-min')
    expect(comparePanel).toContain('360° Report')
    expect(comparePanel).toContain('no facial recognition')
    expect(comparePanel).toContain('never auto-rejects')
  })

  it('uses canonical routes (/signup, /organizations, /pricing, /organizations/signup, /contact?demo=1, /career-view, /privacy) and avoids /for-recruiters', () => {
    const out = html(createElement(WhyPage))
    const main = out.slice(out.indexOf('<main'), out.indexOf('</main>'))
    expect(main).toContain('href="/signup"')
    expect(main).toContain('href="/organizations"')
    expect(main).toContain('href="/pricing"')
    expect(main).toContain('href="#difference"')
    expect(main).not.toContain('/for-recruiters')
    expect(main).toContain('The next opportunity deserves')
    expect(whyTsx).toContain('/organizations/signup')
    expect(whyTsx).toContain('/contact?demo=1')
    expect(whyTsx).toContain('/career-view')
    expect(whyTsx).toContain('/privacy')
  })
})

describe('RecruiterPage (/organizations)', () => {
  it('starts with a skip link to #top, keeps 6 sections, and eliminates hero viewport locks and Tailwind hexes', () => {
    const out = html(createElement(RecruiterPage))
    const main = out.slice(out.indexOf('<main'), out.indexOf('</main>'))
    expect(out.indexOf('Skip to content')).toBeGreaterThan(-1)
    expect(out.indexOf('Skip to content')).toBeLessThan(out.indexOf('<header'))
    expect(out).toMatch(/<a [^>]*href="#top"[^>]*>Skip to content<\/a>/)
    expect(out).toMatch(/<main id="top" tabindex="-1"/)
    expect(main.match(/<section/g)).toHaveLength(6)
    expect(main).not.toContain('data-reveal="hidden"')
    expect(recruiterCss).not.toContain('--recruiter-hero-vh')
    expect(recruiterCss).not.toMatch(/infinite/)
    expect(recruiterCss).not.toMatch(/#(?:0f172a|334155|475569|64748b|cbd5e1|f1f5f9|e2e8f0|f8fafc|1e1b4b|6366f1|10b981|f59e0b|3b82f6)\b/i)
  })

  it('renders an accessible HeroFilm region with 44px pause control and non-interactive Composite/Proctor <figure>', () => {
    const out = html(createElement(RecruiterPage))
    const main = out.slice(out.indexOf('<main'), out.indexOf('</main>'))
    expect(main).toContain('role="region"')
    expect(main).toMatch(/65% Interview score[\s\S]*35% ATS fit/)
    expect(main).toContain('Pause motion')
    const figures = main.match(/<figure[\s\S]*?<\/figure>/g) ?? []
    expect(figures).toHaveLength(1)
    expect(figures[0]).toContain('65% Interview score')
    expect(figures[0]).toContain('35% ATS fit')
    expect(figures[0]).toContain('Video proctor timeline')
    expect(figures[0]).toContain('Employer review only')
    expect(figures[0]).not.toMatch(/<button|<a |tabindex="0"/)
  })

  it('wires full WAI-ARIA tablist/tab/tabpanel semantics and 4 workflow stages', () => {
    const out = html(createElement(RecruiterPage))
    const main = out.slice(out.indexOf('<main'), out.indexOf('</main>'))
    const consoleSection = main.slice(main.indexOf('id="experience"'), main.indexOf('id="workflow-title"'))
    expect(main.match(/role="tablist"/g)).toHaveLength(1)
    expect(main.match(/role="tab"/g)).toHaveLength(3)
    expect(main.match(/role="tabpanel"/g)).toHaveLength(1)
    expect(main).toContain('id="org-step-resume"')
    expect(main).toContain('aria-controls="org-demo-panel"')
    expect(main).toContain('aria-labelledby="org-step-resume"')
    expect(consoleSection.match(/aria-pressed=/g)).toHaveLength(3)
    expect(main).toContain('Post your JD')
    expect(main).toContain('Invite at scale')
    expect(main).toContain('20-min JD interview')
    expect(main).toContain('Review &amp; shortlist')
  })

  it('uses canonical organisation routes, zero fabricated claims/logos, and guards after <= before in estimator', () => {
    const out = html(createElement(RecruiterPage))
    const main = out.slice(out.indexOf('<main'), out.indexOf('</main>'))
    expect(main).toContain('href="/organizations/signup"')
    expect(main).toContain('href="/contact?demo=1"')
    expect(main).toContain('href="/pricing?tab=organizations"')
    expect(main).not.toMatch(/href="\/signup"/)
    expect(main).not.toMatch(/40% Faster|Infosys|TCS|Wipro/i)
    expect(main).toContain('id="calculator"')
    expect(main).toMatch(/<input[^>]*id="est-after"[^>]*max="30"/)
    expect(recruiterTsx).toContain('clampReviewMinutes(prevAfter, nextBefore)')
  })
})

describe('PricingPage (/pricing)', () => {
  it('starts with a skip link to #top, removes legacy height locks/slates, and forbids fabricated claims', () => {
    const out = html(createElement(PricingPage))
    const main = out.slice(out.indexOf('<main'), out.indexOf('</main>'))
    expect(out.indexOf('Skip to content')).toBeGreaterThan(-1)
    expect(out.indexOf('Skip to content')).toBeLessThan(out.indexOf('<header'))
    expect(out).toMatch(/<a [^>]*href="#top"[^>]*>Skip to content<\/a>/)
    expect(out).toMatch(/<main id="top" tabindex="-1"/)
    expect(main).not.toContain('data-reveal="hidden"')
    expect(main).not.toMatch(/4,450|Money-Back|ATS webhook|30-60-90|Credits never expire|Most Popular/i)
    expect(pricingCss).not.toContain('--marketing-frame-h')
    expect(pricingCss).not.toMatch(/#(?:0f172a|334155|475569|64748b|cbd5e1|f1f5f9|e2e8f0|f8fafc|1e1b4b|6366f1|4f46e5|3b82f6)\b/i)
  })

  it('syncs with ?tab=organizations to open Hiring Teams panel and preserves ARIA tablist wiring', () => {
    const out = html(createElement(PricingPage), ['/pricing?tab=organizations'])
    const main = out.slice(out.indexOf('<main'), out.indexOf('</main>'))
    expect(main).toMatch(/id="pricing-tab-organizations"[^>]*aria-selected="true"/)
    expect(main).toMatch(/id="pricing-tab-candidates"[^>]*aria-selected="false"/)
    expect(main).toContain('Create organisation account')
    expect(main).toContain('href="/organizations/signup"')
    expect(main).toContain('Talk to our team')
    expect(main).toContain('href="/contact?demo=1"')
  })

  it('shows truthful 12-col comparison matrix, 6 operational limits, split support links, and signed-out retake clarity', () => {
    const out = html(createElement(PricingPage))
    const main = out.slice(out.indexOf('<main'), out.indexOf('</main>'))
    expect(main).toContain('Sign in to buy retake (₹89)')
    expect(main).toContain('href="/login"')
    expect(main).toContain('Start ₹0 free')
    expect(main).toContain('href="/signup"')
    expect(main).toContain('Employer-only VideoProctorTimeline')
    expect(main).toContain('Single-person camera check (no biometric facial ID)')
    const limitsSection = main.slice(main.indexOf('id="limits-title"'), main.indexOf('id="faq-title"'))
    expect(limitsSection.match(/<li/g)).toHaveLength(6)
    expect(main).toContain('href="/contact?demo=1"')
    expect(main).toContain('href="/contact"')
    expect(main).toContain('support@fyntalent.com')
  })
})

describe('ContactPage (/contact)', () => {
  it('starts with a skip link to #top, orders form before info rail in DOM, and bans fabricated SLA/pilot claims', () => {
    const out = html(createElement(ContactPage))
    const main = out.slice(out.indexOf('<main'), out.indexOf('</main>'))
    expect(out.indexOf('Skip to content')).toBeGreaterThan(-1)
    expect(out.indexOf('Skip to content')).toBeLessThan(out.indexOf('<header'))
    expect(out).toMatch(/<a [^>]*href="#top"[^>]*>Skip to content<\/a>/)
    expect(out).toMatch(/<main id="top" tabindex="-1"/)
    expect(main.indexOf('id="contact-form-panel"')).toBeGreaterThan(-1)
    expect(main.indexOf('id="contact-form-panel"')).toBeLessThan(main.indexOf('<aside'))
    expect(main).toContain('0 / 4,000')
    expect(main).toContain('Minimum 5 characters')
    expect(main).toContain('Email address')
    expect(main).toContain('placeholder="you@example.com"')
    expect(main).not.toMatch(/within 2 hours|pilot 20 candidate/i)
    expect(contactCss).toMatch(/min-height:\s*160px/)
    expect(contactCss).not.toContain('--marketing-frame-h')
    expect(contactCss).not.toMatch(/infinite/)
    expect(contactCss).not.toMatch(/#(?:0f172a|334155|475569|64748b|cbd5e1|f1f5f9|e2e8f0|f8fafc|1e1b4b|6366f1|4f46e5|3b82f6)\b/i)
  })

  it('syncs ?demo=1 query param with demo mode labels, preset message, and walkthrough agenda', () => {
    const out = html(createElement(ContactPage), ['/contact?demo=1'])
    const main = out.slice(out.indexOf('<main'), out.indexOf('</main>'))
    expect(main).toMatch(/id="contact-tab-demo"[^>]*aria-selected="true"/)
    expect(main).toMatch(/id="contact-tab-support"[^>]*aria-selected="false"/)
    expect(main).toContain('Work email')
    expect(main).toContain('placeholder="name@company.com"')
    expect(main).toContain(DEMO_DEFAULT_MESSAGE)
    expect(main).toContain('What we cover in a walkthrough')
    expect(main).toContain('href="/organizations/signup"')

    const complaintOut = html(createElement(ContactPage), ['/contact?complaint=1'])
    const complaintMain = complaintOut.slice(complaintOut.indexOf('<main'), complaintOut.indexOf('</main>'))
    expect(complaintMain).toMatch(/id="contact-tab-complaint"[^>]*aria-selected="true"/)
    expect(complaintMain).toMatch(/id="contact-form-panel"[^>]*aria-labelledby="contact-tab-complaint"/)
    expect(complaintMain).toContain('File a formal complaint')
  })

  it('clears untouched DEMO_PRESETS when toggling to support while preserving custom text and validating <5 chars', () => {
    expect(nextMessageForModeSwitch('I would like to book a demo of FynTalent.', 'support')).toBe('')
    expect(nextMessageForModeSwitch('I would like to book a demo of FynTalent for our organization.', 'support')).toBe('')
    expect(nextMessageForModeSwitch('Custom candidate billing question', 'support')).toBe('Custom candidate billing question')
    expect(nextMessageForModeSwitch('', 'demo')).toBe(DEMO_DEFAULT_MESSAGE)

    const shortErr = validateContactForm({
      name: 'Priya',
      email: 'priya@example.com',
      message: 'Hey',
      dataConsent: true,
    })
    expect(shortErr.message).toMatch(/at least 5 characters/i)
    expect(shortErr.name).toBeUndefined()
    expect(shortErr.email).toBeUndefined()

    const ok = validateContactForm({
      name: 'Priya',
      email: 'priya@example.com',
      message: 'Question about my 360° scorecard.',
      dataConsent: true,
    })
    expect(ok).toEqual({})
  })

  it('handles POST /api/contact success and HTTP 429 fallback mentioning support@fyntalent.com', async () => {
    const okFetcher = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }))
    const okResult = await submitContactEnquiry(
      { name: 'Priya', email: 'PRIYA@Example.com', message: 'Need help with retake.', type: 'support' },
      okFetcher,
    )
    expect(okResult).toEqual({ ok: true })
    expect(okFetcher).toHaveBeenCalledWith(
      '/api/contact',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          name: 'Priya',
          email: 'priya@example.com',
          message: 'Need help with retake.',
          type: 'support',
        }),
      }),
    )

    const limitFetcher = vi.fn(async () => new Response(JSON.stringify({ error: 'Too many requests.' }), { status: 429 }))
    const limitResult = await submitContactEnquiry(
      { name: 'Priya', email: 'priya@example.com', message: 'Need help with retake.', type: 'demo' },
      limitFetcher,
    )
    expect(limitResult.ok).toBe(false)
    if (!limitResult.ok) {
      expect(limitResult.rateLimited).toBe(true)
      expect(limitResult.error).toContain('support@fyntalent.com')
    }
  })
})

describe('Marketing QA responsive & reveal regressions', () => {
  it('reveals elements inside, near, or scrolled past the viewport via scroll/resize fallback', () => {
    expect(shouldRevealElement(400, 844)).toBe(true)
    expect(shouldRevealElement(890, 844)).toBe(true)
    expect(shouldRevealElement(-240, 844)).toBe(true)
    expect(shouldRevealElement(1020, 844)).toBe(false)
    expect(revealSrc).toContain('threshold = 0.01')
    expect(revealSrc).toContain("addEventListener('scroll', checkVisible, { passive: true })")
    expect(revealSrc).toContain("addEventListener('resize', checkVisible, { passive: true })")
  })

  it('hides WhyPage mobile table header with higher specificity, stacks HomePage bridges, and balances ContactPage mobile tabs', () => {
    expect(whyCss).toMatch(/\.compareRow\.tableHead\s*\{\s*display:\s*none;/)
    expect(homeCss).toMatch(/@media \(max-width:\s*560px\)[\s\S]*\.bridgeSep\s*\{\s*display:\s*none;/)
    expect(contactCss).toMatch(/@media \(max-width:\s*639px\)[\s\S]*\.modeSwitcher[\s\S]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)[\s\S]*\.modeBtn:last-child:nth-child\(odd\)[\s\S]*grid-column:\s*1 \/ -1;/)
  })

  it('uses plus/45deg toggle affordance in PricingPage FAQ and >=36px range hit targets on RecruiterPage', () => {
    const out = html(createElement(PricingPage))
    const faq = out.slice(out.indexOf('id="faq-title"'), out.indexOf('id="pricing-closing-title"'))
    expect(faq).toContain('M12 5v14M5 12h14')
    expect(pricingCss).toMatch(/\.chevronRotated\s*\{[^}]*transform:\s*rotate\(45deg\)/)
    expect(recruiterCss).toMatch(/\.calcs input\[type='range'\]\s*\{[^}]*min-height:\s*36px;/)
  })

  it('stacks PricingPage comparison matrix into data-tier cards on <=680px while preserving semantic table tags', () => {
    const out = html(createElement(PricingPage))
    const table = out.slice(out.indexOf('<table'), out.indexOf('</table>') + 8)
    expect(table).toContain('<thead>')
    expect(table).toContain('<tbody>')
    expect(table).toContain('<th scope="col"')
    expect(table).toContain('<th scope="row"')
    expect(table.match(/data-tier="Candidate Free \(₹0\)"/g)).toHaveLength(8)
    expect(table.match(/data-tier="Career Retake \(₹89\)"/g)).toHaveLength(8)
    expect(table.match(/data-tier="Organisation Workspace"/g)).toHaveLength(8)
    expect(pricingCss).toMatch(
      /@media \(max-width:\s*680px\)[\s\S]*\.scrollCue\s*\{\s*display:\s*none;[\s\S]*\.matrixTable\s*\{[\s\S]*min-width:\s*0;[\s\S]*\.matrixTable thead\s*\{\s*display:\s*none;[\s\S]*\.matrixTable tbody td::before\s*\{[\s\S]*content:\s*attr\(data-tier\)/,
    )
  })

  it('enforces >=44px skip links across all 5 marketing pages and high-contrast light focus rings on dark bands', () => {
    for (const css of [homeCss, whyCss, recruiterCss, pricingCss, contactCss]) {
      expect(css).toMatch(/\.skipLink\s*\{[^}]*display:\s*inline-flex;[^}]*align-items:\s*center;[^}]*min-height:\s*44px;/)
    }
    expect(homeCss).toMatch(/\.closing[\s\S]*outline:\s*2px solid var\(--ds-on-dark\);/)
    expect(whyCss).toMatch(/\.closing[\s\S]*outline:\s*2px solid var\(--ds-on-dark\);/)
    expect(pricingCss).toMatch(/\.closing[\s\S]*outline:\s*2px solid var\(--ds-on-dark\);/)
    expect(recruiterCss).toMatch(/\.film[\s\S]*\.story[\s\S]*\.closing[\s\S]*outline:\s*2px solid var\(--ds-on-dark\);/)
  })

  it('keeps RecruiterPage HeroFilm ARIA clean without contradictory aria-pressed and stabilizes mobile quote height', () => {
    const out = html(createElement(RecruiterPage))
    const filmMatch = out.match(/<button[^>]*Pause motion[\s\S]*?<\/button>/)?.[0] ?? ''
    expect(filmMatch).toContain('aria-label="Pause motion"')
    expect(filmMatch).not.toContain('aria-pressed')
    expect(recruiterCss).toMatch(/@media \(max-width:\s*639px\)[\s\S]*\.filmQuote\s*\{\s*min-height:\s*3\.9em;\s*\}/)
  })

  it('focuses the first invalid ContactPage field in DOM order on invalid submit', () => {
    const out = html(createElement(ContactPage))
    for (const id of ['contact-name', 'contact-email', 'contact-message', 'contact-consent']) {
      expect(out).toContain(`id="${id}"`)
    }
    expect(contactTsx).toMatch(
      /function firstContactErrorFieldId[\s\S]*if \(errors\.name\) return 'contact-name'[\s\S]*if \(errors\.email\) return 'contact-email'[\s\S]*if \(errors\.message\) return 'contact-message'[\s\S]*if \(errors\.consent\) return 'contact-consent'/,
    )
    expect(contactTsx).toContain('const firstInvalidId = firstContactErrorFieldId(errors)')
    expect(contactTsx).toContain('document.getElementById(firstInvalidId)?.focus()')
  })
})
