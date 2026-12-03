import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SiteFooter } from '../components/SiteFooter'
import { INVITE_ERROR_KEY } from '../lib/pendingJobApply'
import { HomePage } from './HomePage'
import { ConversationPreviewDialog } from './home/ConversationPreviewDialog'
import { DEMO_ANSWERS } from './home/content'
import { focusTrapTarget } from './home/focusTrap'
import { SolutionsPage } from './SolutionsPage'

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

const html = (el: ReactElement) => renderToStaticMarkup(createElement(MemoryRouter, null, el))

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage())
  vi.stubGlobal('sessionStorage', memoryStorage())
})
afterEach(() => vi.unstubAllGlobals())

const homeCss = readFileSync(join(__dirname, 'HomePage.module.css'), 'utf8')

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

describe('HomePage hero', () => {
  it('has a static hero: no background video, motion control or eyebrow pill', () => {
    const out = html(createElement(HomePage))
    expect(out).not.toMatch(/<video/i)
    expect(out).not.toContain('hero-motion')
    expect(out).not.toMatch(/background motion/i)
    expect(out).not.toContain('your ai career interview')
  })

  it('has no looping motion: the only animations are the dialog open (fade, pop)', () => {
    const names = [...homeCss.matchAll(/animation:\s*([a-z-]+)/gi)].map((m) => m[1]).filter((n) => n !== 'none')
    expect(new Set(names)).toEqual(new Set(['fade', 'pop']))
    expect(homeCss).not.toMatch(/infinite/)
  })

  it('keeps a single primary CTA in the hero and only safe external links', () => {
    const out = html(createElement(HomePage))
    const heroStart = out.indexOf('id="hero-title"')
    const heroEnd = out.indexOf('id="how"')
    expect(heroStart).toBeGreaterThan(-1)
    expect(heroEnd).toBeGreaterThan(heroStart)
    const hero = out.slice(heroStart, heroEnd)
    expect(hero.match(/start the conversation/g)).toHaveLength(1)
    expect(hero).toContain('href="#report"')
    for (const m of out.matchAll(/<a [^>]*target="_blank"[^>]*>/g)) expect(m[0]).toMatch(/rel="[^"]*noopener/)
  })

  it('keeps the page short: hero, how it works, a sample report and a closing CTA', () => {
    const out = html(createElement(HomePage))
    const main = out.slice(out.indexOf('<main'), out.indexOf('</main>'))
    expect(main.match(/<section/g)).toHaveLength(4)
    expect(main.indexOf('id="hero-title"')).toBeLessThan(main.indexOf('id="how"'))
    expect(main.indexOf('id="how"')).toBeLessThan(main.indexOf('id="report"'))
    expect(main.indexOf('id="report"')).toBeLessThan(main.indexOf('id="closing-title"'))
  })

  it('labels the static interview and report previews as illustrations, not real results', () => {
    const out = html(createElement(HomePage))
    const main = out.slice(out.indexOf('<main'), out.indexOf('</main>'))
    expect(main).toContain('illustration of an interview')
    expect(main).toContain('illustrative sample')
    // decorative mock-ups must not add focusable controls
    for (const figure of main.match(/<figure[\s\S]*?<\/figure>/g) ?? []) {
      expect(figure).not.toMatch(/<button|<a |tabindex="0"/)
    }
    expect(main.match(/<figure/g)).toHaveLength(2)
  })

  it('shows the interview illustration in the hero, after the CTAs', () => {
    const out = html(createElement(HomePage))
    const main = out.slice(out.indexOf('<main'), out.indexOf('</main>'))
    const hero = main.slice(main.indexOf('id="hero-title"'), main.indexOf('id="how"'))
    expect(hero.indexOf('start the conversation')).toBeLessThan(hero.indexOf('illustration of an interview'))
  })

  it('stays candidate-facing: no organisation or hiring-side pitch in the page body', () => {
    const out = html(createElement(HomePage))
    const main = out.slice(out.indexOf('<main'), out.indexOf('</main>'))
    expect(main).not.toMatch(/organi[sz]ation|employer|recruiter|vendor|enterprise|hiring team|for teams|for companies/i)
  })
})

describe('HomePage in-page links', () => {
  it('points every #anchor at a section that exists, and those sections can take focus', () => {
    const out = html(createElement(HomePage))
    const targets = [...out.matchAll(/href="#([^"]+)"/g)].map((m) => m[1])
    expect(targets).toContain('report')
    for (const id of new Set([...targets, 'how'])) {
      expect(out).toMatch(new RegExp(`<section[^>]*id="${id}"[^>]*tabindex="-1"`))
    }
  })

  it('keeps anchored sections clear of the sticky nav', () => {
    expect(homeCss).toMatch(/\.section\s*\{[^}]*scroll-margin-top:\s*var\(--nav-offset\)/)
    expect(homeCss).toMatch(/--nav-offset:\s*84px/)
  })

  it('keeps exactly 60px between the headline and the description', () => {
    expect(homeCss).toMatch(/\.heroDesc\s*\{[^}]*margin:\s*60px 0 0;/)
  })
})

describe('HomePage conversation preview dialog', () => {
  const noop = () => {}
  const dialog = () =>
    html(createElement(ConversationPreviewDialog, { onClose: noop, onSeeSample: noop }))

  it('is not rendered until a CTA opens it; both CTAs are buttons, not links', () => {
    const out = html(createElement(HomePage))
    expect(out).not.toContain('role="dialog"')
    expect(out).toMatch(/<button[^>]*>start the conversation/)
    expect(out).toMatch(/<button[^>]*>start my conversation/)
  })

  it('is a labelled modal with a close button, four options and a sign-up link', () => {
    const out = dialog()
    expect(out).toMatch(/role="dialog"[^>]*aria-modal="true"[^>]*aria-labelledby="home-dialog-title"/)
    expect(out).toMatch(/<h2 id="home-dialog-title"[^>]*tabindex="-1"/)
    expect(out).toContain('aria-label="Close dialog"')
    for (const answer of DEMO_ANSWERS) expect(out).toMatch(new RegExp(`<button type="button"[^>]*><span>${answer.label.replace(/'/g, '&#x27;')}</span>`))
    expect(out).toMatch(/href="\/signup"[^>]*>create a free account/)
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
    expect(main.indexOf('Job link not found or expired.')).toBeLessThan(main.indexOf('id="hero-title"'))
  })
})
