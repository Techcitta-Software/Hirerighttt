import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { fitSingleA4Box, paintCloneForPdf, planPdfPages, singlePageBox } from './printScorecard'

const scorecardCssPath = join(
  dirname(fileURLToPath(import.meta.url)),
  '../components/CareerIntelligenceDashboard.module.css',
)

describe('planPdfPages', () => {
  it('breaks three blocks that overflow one page on a block boundary', () => {
    // 40 + 40 fit. The third block fits on a fresh page and does not fit in the remainder,
    // so the break is between blocks, not through one.
    expect(planPdfPages([40, 40, 40], 100)).toEqual([
      [0, 1],
      [2],
    ])
  })

  it('does not share a tall block continuation page with the next block', () => {
    // 150 needs two pages (100 + 50). 30 would fit in the leftover 50, and must still start after the slice.
    const pages = planPdfPages([40, 150, 30], 100)
    expect(pages).toEqual([[0], [1], [1], [2]])
    for (const page of pages) {
      if (page.includes(1)) expect(page).not.toContain(2)
    }
  })

  it('preserves block order', () => {
    const pages = planPdfPages([20, 30, 60, 200, 15], 100)
    const flat = pages.flat()
    expect(flat).toEqual([...flat].sort((a, b) => a - b))
    const order: number[] = []
    for (const index of flat) {
      if (order[order.length - 1] !== index) order.push(index)
    }
    expect(order).toEqual([0, 1, 2, 3, 4])
    expect(pages).toEqual([[0, 1], [2], [3], [3], [4]])
  })

  it('keeps sections that each fit on a page whole and in non-decreasing order', () => {
    // Each 80px section fits on a fresh 100px page. Two of them do not.
    // They stay one section per page. A packer may only group whole sections that fit,
    // and the flattened index order stays non-decreasing.
    const heights = [80, 80, 80, 80]
    const pageContentPx = 100
    const pages = planPdfPages(heights, pageContentPx)
    const flat = pages.flat()

    expect(flat).toEqual([...flat].sort((a, b) => a - b))
    for (let index = 0; index < heights.length; index++) {
      expect(flat.filter((value) => value === index)).toEqual([index])
    }
    for (const page of pages) {
      const used = page.reduce((sum, index) => sum + heights[index]!, 0)
      expect(used).toBeLessThanOrEqual(pageContentPx)
      expect(new Set(page).size).toBe(page.length)
    }

    const packs = pages.some((page) => page.length > 1)
    if (packs) {
      expect(pages.flat()).toEqual([0, 1, 2, 3])
    } else {
      expect(pages).toEqual([[0], [1], [2], [3]])
    }
  })
})

type CssRule = { ancestors: string[]; prelude: string; declarations: string }

function matchingBrace(source: string, openIndex: number): number {
  let depth = 0
  for (let i = openIndex; i < source.length; i++) {
    if (source[i] === '{') depth++
    else if (source[i] === '}') {
      depth--
      if (depth === 0) return i
    }
  }
  throw new Error('Unbalanced CSS brace')
}

function matchingParen(source: string, openIndex: number): number {
  let depth = 0
  for (let i = openIndex; i < source.length; i++) {
    if (source[i] === '(') depth++
    else if (source[i] === ')') {
      depth--
      if (depth === 0) return i
    }
  }
  return source.length - 1
}

/** Selector tail after any declarations that precede a nested rule. */
function splitPrelude(raw: string): string {
  const semi = raw.lastIndexOf(';')
  return (semi === -1 ? raw : raw.slice(semi + 1)).trim().replace(/\s+/g, ' ')
}

function declarationsOnly(body: string): string {
  let out = ''
  let i = 0
  while (i < body.length) {
    const open = body.indexOf('{', i)
    if (open === -1) {
      out += body.slice(i)
      break
    }
    const tail = body.slice(i, open)
    const semi = tail.lastIndexOf(';')
    out += semi === -1 ? '' : tail.slice(0, semi + 1)
    i = matchingBrace(body, open) + 1
  }
  return out
}

function parseCssRules(css: string): CssRule[] {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\r\n/g, '\n')
  const rules: CssRule[] = []

  const walk = (text: string, ancestors: string[]) => {
    let i = 0
    while (i < text.length) {
      const open = text.indexOf('{', i)
      if (open === -1) break
      const prelude = splitPrelude(text.slice(i, open))
      const close = matchingBrace(text, open)
      const body = text.slice(open + 1, close)
      if (/^@(media|supports|container|layer)\b/i.test(prelude)) {
        walk(body, ancestors)
      } else if (prelude && !prelude.startsWith('@')) {
        rules.push({ ancestors, prelude, declarations: declarationsOnly(body) })
        if (body.includes('{')) walk(body, [...ancestors, prelude])
      }
      i = close + 1
    }
  }

  walk(source, [])
  return rules
}

function splitSelectors(selector: string): string[] {
  const parts: string[] = []
  let current = ''
  let paren = 0
  let bracket = 0
  for (const ch of selector) {
    if (ch === '(') paren++
    else if (ch === ')') paren = Math.max(0, paren - 1)
    else if (ch === '[') bracket++
    else if (ch === ']') bracket = Math.max(0, bracket - 1)
    if (ch === ',' && paren === 0 && bracket === 0) {
      if (current.trim()) parts.push(current.trim())
      current = ''
      continue
    }
    current += ch
  }
  if (current.trim()) parts.push(current.trim())
  return parts
}

function subjectOf(selector: string): string {
  let current = ''
  let paren = 0
  let bracket = 0
  let last = ''
  const flush = () => {
    if (current.trim()) last = current.trim()
    current = ''
  }
  for (const ch of selector) {
    if (ch === '(') paren++
    else if (ch === ')') paren = Math.max(0, paren - 1)
    else if (ch === '[') bracket++
    else if (ch === ']') bracket = Math.max(0, bracket - 1)
    if (paren === 0 && bracket === 0 && (ch === '>' || ch === '+' || ch === '~' || /\s/.test(ch))) {
      flush()
      continue
    }
    current += ch
  }
  flush()
  return last
}

function subjectIs(subject: string, className: string): boolean {
  return new RegExp(`(?:^|[^\\w-])\\.${className}(?![\\w-])`).test(subject)
}

function ruleTargets(rule: CssRule, className: string): boolean {
  return splitSelectors(rule.prelude).some((selector) => {
    const chain = [...rule.ancestors, selector]
    return chain.some((part) => part.includes('[data-pdf-export]')) && subjectIs(subjectOf(selector), className)
  })
}

function declarationsFor(rules: CssRule[], className: string): string {
  return rules
    .filter((rule) => ruleTargets(rule, className))
    .map((rule) => rule.declarations)
    .join('\n')
}

function propertyValues(declarations: string, property: string): string[] {
  const values: string[] = []
  const re = new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+)`, 'gim')
  for (const match of declarations.matchAll(re)) {
    values.push(match[1]!.replace(/!important/gi, '').trim())
  }
  return values
}

function columnCount(value: string): number {
  const v = value.replace(/!important/gi, '').trim()
  if (!v || /^none\b/i.test(v)) return 0
  let columns = 0
  let i = 0
  while (i < v.length) {
    while (i < v.length && /[\s,]/.test(v[i]!)) i++
    if (i >= v.length) break
    const repeat = /^repeat\s*\(/i.exec(v.slice(i))
    if (repeat) {
      const open = i + repeat[0].length - 1
      const close = matchingParen(v, open)
      const countToken = v.slice(open + 1, close).split(',')[0]?.trim() ?? ''
      if (/^auto-f(?:it|ill)$/i.test(countToken)) columns += 2
      else {
        const n = Number(countToken)
        columns += Number.isFinite(n) && n > 0 ? n : 1
      }
      i = close + 1
      continue
    }
    let depth = 0
    while (i < v.length) {
      const ch = v[i]!
      if (ch === '(') depth++
      else if (ch === ')') depth = Math.max(0, depth - 1)
      else if (depth === 0 && /\s/.test(ch)) break
      i++
    }
    columns += 1
  }
  return columns
}

function isHorizontalLayout(declarations: string): boolean {
  if (propertyValues(declarations, 'display').some((value) => /^(inline-)?flex\b/i.test(value))) return true
  return propertyValues(declarations, 'grid-template-columns').some((value) => columnCount(value) > 1)
}

function layoutViolations(declarations: string): string[] {
  if (!declarations.trim()) {
    return ['missing a [data-pdf-export] rule that keeps the section horizontal']
  }
  const violations: string[] = []
  const displayBlock = declarations.match(/display\s*:\s*block\b[^;]*/i)
  if (displayBlock) violations.push(`sets ${displayBlock[0].replace(/\s+/g, ' ').trim()}`)
  const columnsNone = declarations.match(/grid-template-columns\s*:\s*none\b[^;]*/i)
  if (columnsNone) violations.push(`sets ${columnsNone[0].replace(/\s+/g, ' ').trim()}`)
  if (!isHorizontalLayout(declarations)) violations.push('does not set flex or a multi-column grid')
  return violations
}

describe('singlePageBox', () => {
  it('keeps the whole capture on one page at A4 width', () => {
    const box = singlePageBox(1800, 4200)
    expect(box.pageWidth).toBeCloseTo(595.28, 2)
    expect(box.drawWidth).toBeCloseTo(595.28 - 72, 2)
    expect(box.pageHeight).toBeCloseTo(72 + box.drawHeight, 2)
    expect(box.drawHeight).toBeGreaterThan(box.drawWidth)
  })
})

describe('fitSingleA4Box', () => {
  it('scales any report capture onto a single standard A4 page (595.28 x 841.89 pt)', () => {
    const box = fitSingleA4Box(1800, 2600)
    expect(box.pageWidth).toBeCloseTo(595.28, 2)
    expect(box.pageHeight).toBeCloseTo(841.89, 2)
    expect(box.drawWidth).toBeLessThanOrEqual(595.28 - 48 + 0.01)
    expect(box.drawHeight).toBeLessThanOrEqual(841.89 - 48 + 0.01)
    expect(box.x).toBeGreaterThanOrEqual(24 - 0.01)
    expect(box.y).toBeGreaterThanOrEqual(24 - 0.01)
  })
})

describe('PDF export column layout', () => {
  it('keeps rowGridTwo and rowGridThree horizontal under [data-pdf-export]', () => {
    // The export stylesheet must not stack the two- and three-column sections.
    // display:block with grid-template-columns:none is a flattened layout.
    const rules = parseCssRules(readFileSync(scorecardCssPath, 'utf8'))
    expect({
      rowGridTwo: layoutViolations(declarationsFor(rules, 'rowGridTwo')),
      rowGridThree: layoutViolations(declarationsFor(rules, 'rowGridThree')),
    }).toEqual({
      rowGridTwo: [],
      rowGridThree: [],
    })
  })

  it('aligns score numerals and all badge/pill classes consistently under [data-pdf-export]', () => {
    const css = readFileSync(scorecardCssPath, 'utf8')
    const rules = parseCssRules(css)

    const headline = declarationsFor(rules, 'scoreHeadline')
    expect(propertyValues(headline, 'display')).toContain('flex')
    expect(propertyValues(headline, 'align-items')).toContain('center')

    const scoreOutOf = declarationsFor(rules, 'scoreOutOf')
    expect(propertyValues(scoreOutOf, 'line-height')).toContain('1')
    expect(propertyValues(scoreOutOf, 'display')).toContain('inline-flex')

    const pillarScore = declarationsFor(rules, 'pillarScoreGroup')
    expect(propertyValues(pillarScore, 'display')).toContain('inline-flex')
    expect(propertyValues(pillarScore, 'align-items')).toContain('center')
    expect(propertyValues(pillarScore, 'white-space')).toContain('nowrap')

    for (const pill of [
      'bandBadge',
      'skillPill',
      'rolePill',
      'pillarTag',
      'finalStatusPill',
      'industryStatusBadge',
      'scoreBadgeText',
    ]) {
      const decls = declarationsFor(rules, pill)
      expect(propertyValues(decls, 'display')).toContain('inline-flex')
      expect(propertyValues(decls, 'align-items')).toContain('center')
      expect(propertyValues(decls, 'line-height')).toContain('1.2')
    }
  })

  it('restores inline-block on img in paintCloneForPdf so html2canvas font baseline probe does not shift text down', () => {
    const appended: Array<{ attrs: Record<string, string>; textContent: string }> = []
    const doc = {
      head: {
        appendChild: (node: { attrs: Record<string, string>; textContent: string }) => {
          appended.push(node)
          return node
        },
      },
      createElement: () => ({
        attrs: {} as Record<string, string>,
        textContent: '',
        setAttribute(k: string, v: string) {
          this.attrs[k] = v
        },
      }),
      querySelector: () => null,
      querySelectorAll: () => [],
    } as unknown as Document

    paintCloneForPdf(doc)
    expect(appended).toHaveLength(1)
    expect(appended[0]?.attrs['data-pdf-img-fix']).toBe('true')
    expect(appended[0]?.textContent).toContain('img { display: inline-block !important; }')
  })
})
