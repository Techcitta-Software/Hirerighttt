import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildResumeInterviewQuestions } from './localInterview'
import type { SavedProfile } from './storage'

beforeEach(() => {
  vi.stubGlobal('localStorage', {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
    clear: () => {},
  })
})

const SAMPLE_PROFILE: SavedProfile = {
  fullName: 'Aarav Sharma',
  email: 'aarav@example.com',
  currentRole: 'Full Stack Engineer',
  experienceLevel: '3-5 years',
  skills: ['React', 'TypeScript', 'Python', 'FastAPI', 'PostgreSQL', 'Docker', 'Redis'],
  achievements: [],
  workExperiences: [
    { jobTitle: 'Software Engineer', company: 'Acme Cloud' },
    { jobTitle: 'Frontend Developer', company: 'Beta Labs' },
  ],
  resumeText: [
    'Aarav Sharma - Full Stack Engineer',
    'Built a distributed telemetry pipeline using Python, FastAPI, Redis, and Docker.',
    'Developed an interactive analytics workspace in React, TypeScript, and PostgreSQL.',
    'Skills: React, TypeScript, Python, FastAPI, PostgreSQL, Docker, Redis',
  ].join('\n'),
}

describe('buildResumeInterviewQuestions variety', () => {
  it('produces varied question sets across sessions with the exact same resume while staying resume-grounded', () => {
    const questionSets = Array.from({ length: 8 }, (_, idx) =>
      buildResumeInterviewQuestions('Full Stack Engineer', '3-5 years', SAMPLE_PROFILE, '', `seed-${idx}`),
    )

    const serializedSets = new Set(questionSets.map((qs) => qs.map((q) => q.text).join(' || ')))
    expect(serializedSets.size).toBeGreaterThan(1)

    const allowedTokens = ['react', 'typescript', 'python', 'fastapi', 'postgresql', 'docker', 'redis', 'telemetry', 'analytics', 'acme', 'beta', 'full stack']
    for (const qs of questionSets) {
      expect(qs.length).toBeGreaterThanOrEqual(4)
      const combined = qs.map((q) => q.text.toLowerCase()).join(' ')
      expect(allowedTokens.some((tok) => combined.includes(tok))).toBe(true)
    }
  })

  it('varies default unseeded calls across repeated invocations', () => {
    const a = buildResumeInterviewQuestions('Full Stack Engineer', '3-5 years', SAMPLE_PROFILE)
    const b = buildResumeInterviewQuestions('Full Stack Engineer', '3-5 years', SAMPLE_PROFILE)
    const c = buildResumeInterviewQuestions('Full Stack Engineer', '3-5 years', SAMPLE_PROFILE)
    const uniqueSets = new Set([a, b, c].map((qs) => qs.map((q) => q.text).join(' || ')))
    expect(uniqueSets.size).toBeGreaterThan(1)
  })
})
