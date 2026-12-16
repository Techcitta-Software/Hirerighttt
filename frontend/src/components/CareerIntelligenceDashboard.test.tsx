import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import type { InterviewResult } from '../lib/store'
import { CareerIntelligenceDashboard } from './CareerIntelligenceDashboard'

const QUESTION = 'Explain how the Node.js event loop handles many concurrent requests.'

const result = {
  role: 'Backend Developer',
  level: '3-5 years',
  date: '2026-11-20T10:00:00Z',
  overall: 72,
  categories: [
    { label: 'Correctness', score: 74 },
    { label: 'Depth', score: 70 },
    { label: 'Communication', score: 76 },
    { label: 'Role Skills Fit', score: 68 },
  ],
  strengths: [
    'Clear explanation of the event loop.',
    'Role skills on résumé: 3/3 (Node.js, TypeScript, SQL).',
  ],
  improvements: ['Add measurable outcomes.'],
  answers: [],
  scorecard: {
    careerScore: 720, // legacy x10 score must normalize cleanly to 72/100
    finalCareerStatus: 'Industry Ready',
    qaRows: [
      {
        index: 1,
        topic: 'Node.js',
        question: QUESTION,
        questionScore: 80,
        stars: '★★★★☆',
        feedback: 'Good answer.',
      },
    ],
  },
} as unknown as InterviewResult

const renderReport = (r: InterviewResult) =>
  renderToStaticMarkup(
    createElement(
      MemoryRouter,
      null,
      createElement(CareerIntelligenceDashboard, { result: r, candidateName: 'Priya Nair' }),
    ),
  )

describe('single-page structured interview report', () => {
  it('renders on one structured page with 0-100 scoring, restored PDF sections, and zero / 1000 values', () => {
    const html = renderReport(result)
    expect(html).toContain('data-testid="single-page-report"')
    expect(html).toContain('AI-Powered Career Intelligence Dashboard')
    expect(html).toContain('HIRERIGHTTT CAREER SCORE™')
    expect(html).toContain('72')
    expect(html).toContain('/ 100')
    expect(html).toContain('SCORE BAND EXPLANATION')
    expect(html).toContain('85 – 100')
    expect(html).toContain('70 – 84')
    expect(html).toContain('55 – 69')
    expect(html).toContain('Below 55')
    expect(html).toContain('Industry Ready')
    expect(html).toContain('CAREER HEALTH DISTRIBUTION')
    expect(html).toContain('DETAILED CAREER HEALTH METRICS')
    expect(html).toContain('SPECIALIZED INTERVIEW PATTERN ASSESSMENT™')
    expect(html).toContain('SKILL STRENGTH RADAR')
    expect(html).toContain('CAREER GROWTH POTENTIAL')
    expect(html).toContain('MARKET-BASED IMPROVEMENT PRIORITIES')
    expect(html).toContain('RESUME POSITIONING INTELLIGENCE™')
    expect(html).toContain('INDUSTRY ALIGNMENT')
    expect(html).toContain('AI CAREER COACH NOTES™')
    expect(html).toContain('FINAL CAREER STATUS:')
    expect(html).toContain('Download Report')
    expect(html).not.toContain('/ 1000')
    expect(html).not.toContain('720')
    expect(html).not.toContain('850 – 1000')
  })

  it('displays the four fresh evaluation pillars and hides raw internal rubrics', () => {
    const html = renderReport(result)
    expect(html).toContain('Domain Command')
    expect(html).toContain('Analytical Thinking')
    expect(html).toContain('Applied Execution')
    expect(html).toContain('Narrative Poise')

    expect(html).not.toContain('Answer Correctness')
    expect(html).not.toContain('Role Skills Fit')
    expect(html).not.toContain('Role skills on résumé')
  })

  it('never renders the questions table or verbatim question/feedback text', () => {
    const html = renderReport(result)
    expect(html).not.toContain('ACTUAL INTERVIEW QUESTIONS')
    expect(html).not.toContain('QUESTION ASKED')
    expect(html).not.toContain('<table')
    expect(html).not.toContain(QUESTION)
    expect(html).not.toContain('Good answer.')
  })

  it('shows topic summary ratings from scored turns', () => {
    const html = renderReport(result)
    expect(html).toContain('INTERVIEW PERFORMANCE SUMMARY')
    expect(html).toContain('Node.js')
    expect(html).toContain('★★★★☆')
  })

  it('renders low scores like 20 / 100 cleanly with download exclusions and centered SVG baselines', () => {
    const lowScoreResult: InterviewResult = {
      ...result,
      overall: 20,
      scorecard: {
        ...result.scorecard!,
        careerScore: 20,
      },
    }
    const html = renderReport(lowScoreResult)
    expect(html).toContain('>20<')
    expect(html).toContain('>/ 100<')
    expect(html).toContain('data-download-exclude')
    expect(html).toContain('dominant-baseline="central"')
  })
})
