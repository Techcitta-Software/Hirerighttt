import { describe, expect, it } from 'vitest'
import { buildInterviewCompleteQaRows, normalizeQuestionCategory } from './interviewCompleteQa'
import { UNANSWERED_ANSWER_LABEL } from './interviewFinish'
import type { InterviewResult } from './store'

function baseResult(answers: InterviewResult['answers']): InterviewResult {
  return {
    role: 'Backend Engineer',
    level: '3 years',
    date: '2026-12-08T00:00:00.000Z',
    overall: 82,
    categories: [{ label: 'Technical', score: 84 }],
    strengths: [],
    improvements: [],
    answers,
  }
}

describe('interviewCompleteQa', () => {
  it('normalizes explicit, scoreModel, scoringProfile, and topic categories cleanly', () => {
    expect(normalizeQuestionCategory({ category: 'technical' })).toBe('Technical')
    expect(normalizeQuestionCategory({ category: 'problem solving' })).toBe('Problem Solving')
    expect(normalizeQuestionCategory({ scoreModelType: 'technical' })).toBe('Technical')
    expect(normalizeQuestionCategory({ scoringProfile: 'project' })).toBe('Experience')
    expect(normalizeQuestionCategory({ scoringProfile: 'opening_generic' })).toBe('Communication')
    expect(normalizeQuestionCategory({ topic: 'Redis' })).toBe('Redis')
    expect(normalizeQuestionCategory({})).toBe('General')
  })

  it('builds rows from scored InterviewResult answers and preserves Technical labels + unanswered state', () => {
    const result = baseResult([
      {
        question: 'How does PostgreSQL indexing work?',
        answer: 'I use B-tree and GIN indexes depending on query predicates.',
        category: 'Technical',
        score: 88,
        wordCount: 10,
        keywordsHit: ['postgresql'],
        feedback: 'Good.',
      },
      {
        question: 'Tell me about a teammate conflict.',
        answer: UNANSWERED_ANSWER_LABEL,
        category: 'Behavioral',
        score: 0,
        wordCount: 0,
        keywordsHit: [],
        feedback: 'No answer.',
      },
    ])

    expect(buildInterviewCompleteQaRows(result)).toEqual([
      {
        index: 1,
        category: 'Technical',
        categoryTone: 'technical',
        question: 'How does PostgreSQL indexing work?',
        answer: 'I use B-tree and GIN indexes depending on query predicates.',
        answered: true,
      },
      {
        index: 2,
        category: 'Behavioral',
        categoryTone: 'communication',
        question: 'Tell me about a teammate conflict.',
        answer: 'No response provided',
        answered: false,
      },
    ])
  })

  it('shows pending finish-job Q&A pairs before scoring finishes and enriches missing result categories', () => {
    const pendingQa = [
      { category: 'Technical', topic: 'FastAPI', question: 'Explain FastAPI dependencies.', answer: 'Depends injects per-request resources.' },
      { category: 'Experience', topic: 'Project', question: 'Describe your recent rollout.', answer: '' },
    ]
    expect(buildInterviewCompleteQaRows(null, pendingQa)).toEqual([
      {
        index: 1,
        category: 'Technical',
        categoryTone: 'technical',
        question: 'Explain FastAPI dependencies.',
        answer: 'Depends injects per-request resources.',
        answered: true,
      },
      {
        index: 2,
        category: 'Experience',
        categoryTone: 'experience',
        question: 'Describe your recent rollout.',
        answer: 'No response provided',
        answered: false,
      },
    ])

    const resultWithoutCategory = baseResult([
      {
        question: 'Explain FastAPI dependencies.',
        answer: 'Depends injects per-request resources.',
        score: 80,
        wordCount: 5,
        keywordsHit: [],
        feedback: 'Solid.',
      },
    ])
    expect(buildInterviewCompleteQaRows(resultWithoutCategory, pendingQa)[0].category).toBe('Technical')
  })
})
