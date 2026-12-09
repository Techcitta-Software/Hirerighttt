import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetInterviewFinishJobForTests, startInterviewFinishJob } from '../lib/interviewFinishJob'
import { saveInterviewResult } from '../lib/store'
import { InterviewCompletePage } from './InterviewCompletePage'

function memoryStorage() {
  const map = new Map<string, string>()
  return {
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => void map.set(k, String(v)),
    removeItem: (k: string) => map.delete(k),
    clear: () => map.clear(),
    key: () => null,
    get length() {
      return map.size
    },
  }
}

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage())
  vi.stubGlobal('sessionStorage', memoryStorage())
  resetInterviewFinishJobForTests()
})

afterEach(() => {
  resetInterviewFinishJobForTests()
  vi.unstubAllGlobals()
})

describe('InterviewCompletePage Q&A table', () => {
  it('renders Category, Questions Asked, and Answered table for completed interviews', () => {
    localStorage.setItem(
      'hireright.users',
      JSON.stringify([{ id: 'u1', name: 'Neha Verma', email: 'neha@example.com', role: 'jobseeker', createdAt: '2026-12-08T00:00:00Z' }]),
    )
    localStorage.setItem('hireright.session', 'neha@example.com')
    saveInterviewResult(
      {
        role: 'Backend Engineer',
        level: '3 years',
        date: '2026-12-08T00:00:00Z',
        overall: 85,
        categories: [{ label: 'Technical', score: 85 }],
        strengths: [],
        improvements: [],
        answers: [
          {
            question: 'How did you design PostgreSQL connection pooling?',
            answer: 'I used PgBouncer in transaction pooling mode behind FastAPI.',
            category: 'Technical',
            score: 90,
            wordCount: 9,
            keywordsHit: ['postgresql'],
            feedback: 'Clear.',
          },
          {
            question: 'How did you coordinate across teams?',
            answer: '',
            category: 'Experience',
            score: 0,
            wordCount: 0,
            keywordsHit: [],
            feedback: 'Skipped.',
          },
        ],
      },
      { sync: false },
    )

    const markup = renderToStaticMarkup(
      createElement(MemoryRouter, null, createElement(InterviewCompletePage)),
    )

    expect(markup).toContain('<table')
    expect(markup).toContain('Category')
    expect(markup).toContain('Questions Asked')
    expect(markup).toContain('Answered')
    expect(markup).toContain('1 of 2 answered')
    expect(markup).toContain('Technical')
    expect(markup).toContain('Experience')
    expect(markup).toContain('How did you design PostgreSQL connection pooling?')
    expect(markup).toContain('I used PgBouncer in transaction pooling mode behind FastAPI.')
    expect(markup).toContain('No response provided')
  })

  it('shows Category / Questions Asked / Answered rows while scoring is still pending', () => {
    localStorage.setItem(
      'hireright.users',
      JSON.stringify([{ id: 'u2', name: 'Priya Nair', email: 'priya@example.com', role: 'jobseeker', createdAt: '2026-12-08T00:00:00Z' }]),
    )
    localStorage.setItem('hireright.session', 'priya@example.com')
    startInterviewFinishJob(
      {
        role: 'Backend Engineer',
        level: '2 years',
        startedAt: '2026-12-08T00:00:00Z',
        qa: [
          {
            category: 'Technical',
            question: 'Explain how Redis TTL invalidation prevents stale reads.',
            answer: 'We write through and set bounded TTLs with versioned cache keys.',
          },
        ],
      },
      () => new Promise(() => undefined),
    )

    const markup = renderToStaticMarkup(
      createElement(MemoryRouter, null, createElement(InterviewCompletePage)),
    )

    expect(markup).toContain('Scoring your answers')
    expect(markup).toContain('Technical')
    expect(markup).toContain('Explain how Redis TTL invalidation prevents stale reads.')
    expect(markup).toContain('We write through and set bounded TTLs with versioned cache keys.')
  })
})
