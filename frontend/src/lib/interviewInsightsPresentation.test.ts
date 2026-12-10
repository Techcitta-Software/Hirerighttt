import { describe, expect, it } from 'vitest'
import { buildInterviewInsights, toCandidateDimension } from './interviewInsightsPresentation'
import type { InterviewResult } from './store'

describe('interviewInsightsPresentation', () => {
  it('maps internal rubric labels away from internal rubric names', () => {
    const dim = toCandidateDimension('Answer Correctness', 13, 'Frontend Developer')
    expect(dim.title).not.toMatch(/correctness/i)
  })

  it('replaces legacy rubric dimensions with the four fresh pillars', () => {
    const interview: InterviewResult = {
      role: 'Frontend Developer',
      level: 'Mid',
      date: new Date().toISOString(),
      overall: 68,
      categories: [
        { label: 'Answer Correctness', score: 66 },
        { label: 'Depth', score: 70 },
        { label: 'Communication', score: 74 },
        { label: 'Role Skills Fit', score: 64 },
      ],
      strengths: [],
      improvements: ['Add measurable outcomes when describing React projects.'],
      answers: [],
    }
    const insights = buildInterviewInsights(interview)
    expect(insights.focusNext[0]).toContain('measurable outcomes')
    expect(insights.dimensions.map((d) => d.title)).toEqual([
      'Domain Command',
      'Analytical Thinking',
      'Applied Execution',
      'Narrative Poise',
    ])
  })

  it('never leaks fit-count lines or internal rubric names to the candidate', () => {
    const interview: InterviewResult = {
      role: 'Technical Recruiter',
      level: '3–6 years',
      date: new Date().toISOString(),
      overall: 40,
      categories: [
        { label: 'Answer Correctness', score: 30 },
        { label: 'Communication', score: 60 },
        { label: 'Role Skills Fit', score: 50 },
      ],
      strengths: ['Role skills on résumé: 3/3 (MS Outlook, MS Office, MS Excel).', 'Clear, structured answers.'],
      improvements: [],
      answers: [],
    }
    const insights = buildInterviewInsights(interview)
    const titles = insights.dimensions.map((d) => d.title)
    expect(titles).toEqual([
      'Domain Command',
      'Analytical Thinking',
      'Applied Execution',
      'Narrative Poise',
    ])
    expect(insights.highlights).toEqual(['Clear, structured answers.'])
  })
})
