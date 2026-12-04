import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { MULTI_PERSON_NOTICE_TEXT, MultiPersonNotice } from './MultiPersonNotice'

const render = (active: boolean) => renderToStaticMarkup(createElement(MultiPersonNotice, { active, className: 'banner warn' }))

describe('MultiPersonNotice', () => {
  it('tells the candidate politely, in a live region, while another person is visible', () => {
    const html = render(true)
    expect(html).toContain('role="status"')
    expect(html).toContain('aria-live="polite"')
    expect(html).toContain('class="banner warn"')
    expect(html).toContain('Another person is visible')
    expect(MULTI_PERSON_NOTICE_TEXT).toBe(
      'Another person is visible on your camera. Please make sure you’re alone for the interview.',
    )
    expect(html).toContain('make sure you’re alone for the interview')
  })

  it('keeps an empty, visually hidden live region when clear (so the next notice is announced)', () => {
    const html = render(false)
    expect(html).toContain('role="status"')
    expect(html).toContain('class="ds-sr-only"')
    expect(html).not.toContain('Another person')
  })
})
