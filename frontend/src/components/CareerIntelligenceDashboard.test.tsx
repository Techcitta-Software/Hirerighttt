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
  categories: [{ label: 'Correctness', score: 74 }],
  strengths: ['Clear explanation of the event loop.'],
  improvements: ['Add measurable outcomes.'],
  answers: [],
  scorecard: {
    careerScore: 720,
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

describe('interview report', () => {
  it('matches the interview report sections and normalized score scale', () => {
    const html = renderReport(result)
    expect(html).toContain('AI-Powered Interview Performance Report')
    expect(html).toContain('OVERALL INTERVIEW SCORE')
    expect(html).toContain('72')
    expect(html).toContain('/ 100')
    expect(html).toContain('Industry Ready')
    expect(html).toContain('SCORE SCALE (OUT OF 100)')
    expect(html).toContain('CORE CAPABILITY PILLARS')
    expect(html).toContain('COMPETENCY PROFILE &amp; SESSION OVERVIEW')
    expect(html).toContain('KEY FINDINGS &amp; CAREER DIRECTION')
    expect(html).toContain('Top Strengths')
    expect(html).toContain('Priority Growth Areas')
    expect(html).toContain('Coach Note:')
    expect(html).toContain('VERDICT:')
    expect(html).toContain('Download Report')
    expect(html).toContain('Questions')
    expect(html).toContain('>1<')
  })

  it('never renders the questions table or the question / feedback text', () => {
    const html = renderReport(result)
    expect(html).not.toContain('ACTUAL INTERVIEW QUESTIONS')
    expect(html).not.toContain('QUESTION ASKED')
    expect(html).not.toContain('<table')
    expect(html).not.toContain(QUESTION)
    expect(html).not.toContain('Good answer.')
  })

  it('still shows the topic rating from the scored answers', () => {
    const html = renderReport(result)
    expect(html).toContain('INTERVIEW TOPIC SUMMARY')
    expect(html).toContain('Node.js')
    expect(html).toContain('★★★★☆')
  })
})
