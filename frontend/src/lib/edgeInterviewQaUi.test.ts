import { describe, expect, it } from 'vitest'
import {
  emailFieldError,
  validateLoginFields,
  validateSignupFields,
} from './authFormValidation'
import {
  buildInterviewCompleteQaRows,
  categoryBadgeTone,
  formatQaAnswer,
  normalizeQuestionCategory,
} from './interviewCompleteQa'
import { UNANSWERED_ANSWER_LABEL } from './interviewFinish'
import type { InterviewResult } from './store'

function makeInterviewResult(overrides: Partial<InterviewResult> = {}): InterviewResult {
  return {
    role: 'Full Stack Engineer',
    level: 'Mid-level',
    date: '2026-12-16T00:00:00.000Z',
    overall: 80,
    categories: [{ label: 'Technical', score: 80 }],
    strengths: [],
    improvements: [],
    answers: [],
    ...overrides,
  }
}

describe('buildInterviewCompleteQaRows edge cases', () => {
  it('normalizes empty, whitespace, nullish, and "(No response provided)" answers', () => {
    expect(formatQaAnswer('')).toEqual({ answer: 'No response provided', answered: false })
    expect(formatQaAnswer('   \n\t  ')).toEqual({ answer: 'No response provided', answered: false })
    expect(formatQaAnswer(null)).toEqual({ answer: 'No response provided', answered: false })
    expect(formatQaAnswer(undefined)).toEqual({ answer: 'No response provided', answered: false })
    expect(formatQaAnswer(UNANSWERED_ANSWER_LABEL)).toEqual({
      answer: 'No response provided',
      answered: false,
    })
    expect(formatQaAnswer('  (no response provided)  ')).toEqual({
      answer: 'No response provided',
      answered: false,
    })
    expect(formatQaAnswer('  Used Redis streams for fanout.  ')).toEqual({
      answer: 'Used Redis streams for fanout.',
      answered: true,
    })
  })

  it('handles empty answers and "(No response provided)" inside result.answers', () => {
    const result = makeInterviewResult({
      answers: [
        {
          question: 'Explain event loop phases.',
          answer: '',
          category: 'Technical',
          score: 0,
          wordCount: 0,
          keywordsHit: [],
          feedback: '',
        },
        {
          question: 'How do you debug memory leaks?',
          answer: '   ',
          category: 'Problem Solving',
          score: 0,
          wordCount: 0,
          keywordsHit: [],
          feedback: '',
        },
        {
          question: 'Describe a production outage you resolved.',
          answer: UNANSWERED_ANSWER_LABEL,
          category: 'Experience',
          score: 0,
          wordCount: 0,
          keywordsHit: [],
          feedback: '',
        },
        {
          question: 'How do you align stakeholders?',
          answer: '(no response provided)',
          category: 'Communication',
          score: 0,
          wordCount: 0,
          keywordsHit: [],
          feedback: '',
        },
      ],
    })

    const rows = buildInterviewCompleteQaRows(result)
    expect(rows).toHaveLength(4)
    for (const row of rows) {
      expect(row.answer).toBe('No response provided')
      expect(row.answered).toBe(false)
    }
  })

  it('falls back to fallbackQa when result is null or result.answers is missing or empty', () => {
    const fallbackQa = [
      {
        category: 'tech',
        topic: 'TypeScript',
        question: 'What are discriminated unions?',
        answer: 'Unions narrowed by a shared literal tag.',
      },
      {
        category: 'problem-solving',
        question: 'How would you triage a slow query?',
        answer: UNANSWERED_ANSWER_LABEL,
      },
      {
        category: 'experience',
        question: 'Tell me about a migration you led.',
        answer: '   ',
      },
      {
        category: 'comm',
        question: 'How do you give constructive feedback?',
        answer: 'Focus on specific behaviors and outcomes.',
      },
    ]

    const expected = [
      {
        index: 1,
        category: 'Technical',
        categoryTone: 'technical',
        question: 'What are discriminated unions?',
        answer: 'Unions narrowed by a shared literal tag.',
        answered: true,
      },
      {
        index: 2,
        category: 'Problem Solving',
        categoryTone: 'problem',
        question: 'How would you triage a slow query?',
        answer: 'No response provided',
        answered: false,
      },
      {
        index: 3,
        category: 'Experience',
        categoryTone: 'experience',
        question: 'Tell me about a migration you led.',
        answer: 'No response provided',
        answered: false,
      },
      {
        index: 4,
        category: 'Communication',
        categoryTone: 'communication',
        question: 'How do you give constructive feedback?',
        answer: 'Focus on specific behaviors and outcomes.',
        answered: true,
      },
    ]

    expect(buildInterviewCompleteQaRows(null, fallbackQa)).toEqual(expected)
    expect(buildInterviewCompleteQaRows(makeInterviewResult({ answers: [] }), fallbackQa)).toEqual(expected)
    expect(
      buildInterviewCompleteQaRows(
        makeInterviewResult({ answers: undefined as unknown as InterviewResult['answers'] }),
        fallbackQa,
      ),
    ).toEqual(expected)
    expect(buildInterviewCompleteQaRows(null)).toEqual([])
    expect(buildInterviewCompleteQaRows(null, [])).toEqual([])
  })

  it('normalizes Technical, Problem Solving, Experience, and Communication categories across sources', () => {
    expect(normalizeQuestionCategory({ category: 'tech' })).toBe('Technical')
    expect(normalizeQuestionCategory({ category: 'TECHNICAL' })).toBe('Technical')
    expect(normalizeQuestionCategory({ category: 'problem solving' })).toBe('Problem Solving')
    expect(normalizeQuestionCategory({ category: 'problem_solving' })).toBe('Problem Solving')
    expect(normalizeQuestionCategory({ category: 'problem-solving' })).toBe('Problem Solving')
    expect(normalizeQuestionCategory({ category: 'experience' })).toBe('Experience')
    expect(normalizeQuestionCategory({ category: 'communication' })).toBe('Communication')
    expect(normalizeQuestionCategory({ category: 'comm' })).toBe('Communication')

    expect(normalizeQuestionCategory({ scoreModelType: 'technical' })).toBe('Technical')
    expect(normalizeQuestionCategory({ scoringProfile: 'technical' })).toBe('Technical')
    expect(normalizeQuestionCategory({ scoringProfile: 'situational' })).toBe('Problem Solving')
    expect(normalizeQuestionCategory({ scoringProfile: 'stakeholder' })).toBe('Problem Solving')
    expect(normalizeQuestionCategory({ scoringProfile: 'project' })).toBe('Experience')
    expect(normalizeQuestionCategory({ scoringProfile: 'experience' })).toBe('Experience')
    expect(normalizeQuestionCategory({ scoringProfile: 'opening_generic' })).toBe('Communication')
    expect(normalizeQuestionCategory({ scoringProfile: 'opening' })).toBe('Communication')

    expect(normalizeQuestionCategory({ topic: 'Tell me about yourself' })).toBe('Communication')
    expect(normalizeQuestionCategory({ topic: 'closing' })).toBe('Communication')
    expect(normalizeQuestionCategory({ topic: 'Recent project architecture' })).toBe('Experience')
    expect(normalizeQuestionCategory({ topic: 'Prior employer duties' })).toBe('Experience')
    expect(normalizeQuestionCategory({ topic: 'interview' })).toBe('General')
    expect(normalizeQuestionCategory({ topic: 'distributed systems' })).toBe('Distributed systems')
    expect(normalizeQuestionCategory({})).toBe('General')

    expect(categoryBadgeTone('Technical')).toBe('technical')
    expect(categoryBadgeTone('Problem Solving')).toBe('problem')
    expect(categoryBadgeTone('Experience')).toBe('experience')
    expect(categoryBadgeTone('Communication')).toBe('communication')
    expect(categoryBadgeTone('General')).toBe('neutral')
  })

  it('skips entries without question text in both result.answers and fallbackQa while keeping sequential indices', () => {
    const result = makeInterviewResult({
      answers: [
        {
          question: '',
          answer: 'Orphan answer 1',
          category: 'Technical',
          score: 0,
          wordCount: 3,
          keywordsHit: [],
          feedback: '',
        },
        {
          question: '   \t ',
          answer: 'Orphan answer 2',
          category: 'Experience',
          score: 0,
          wordCount: 3,
          keywordsHit: [],
          feedback: '',
        },
        {
          question: '  How do you design idempotent APIs?  ',
          answer: 'Use an idempotency key stored atomically.',
          category: 'tech',
          score: 90,
          wordCount: 6,
          keywordsHit: [],
          feedback: 'Clear.',
        },
        {
          question: undefined as unknown as string,
          answer: 'No question anywhere',
          category: 'Communication',
          score: 0,
          wordCount: 3,
          keywordsHit: [],
          feedback: '',
        },
        {
          question: 'Describe a trade-off you made recently.',
          answer: 'Chose eventual consistency for lower write latency.',
          category: 'problem_solving',
          score: 85,
          wordCount: 7,
          keywordsHit: [],
          feedback: 'Good.',
        },
      ],
    })

    expect(buildInterviewCompleteQaRows(result)).toEqual([
      {
        index: 1,
        category: 'Technical',
        categoryTone: 'technical',
        question: 'How do you design idempotent APIs?',
        answer: 'Use an idempotency key stored atomically.',
        answered: true,
      },
      {
        index: 2,
        category: 'Problem Solving',
        categoryTone: 'problem',
        question: 'Describe a trade-off you made recently.',
        answer: 'Chose eventual consistency for lower write latency.',
        answered: true,
      },
    ])

    const fallbackWithMissingQuestions = [
      { category: 'Technical', question: '', answer: 'Should be skipped' },
      { category: 'Technical', question: '   ', answer: 'Also skipped' },
      { category: 'Experience', question: 'What did you ship last quarter?', answer: 'A billing pipeline.' },
    ]

    expect(buildInterviewCompleteQaRows(null, fallbackWithMissingQuestions)).toEqual([
      {
        index: 1,
        category: 'Experience',
        categoryTone: 'experience',
        question: 'What did you ship last quarter?',
        answer: 'A billing pipeline.',
        answered: true,
      },
    ])
  })
})

describe('authFormValidation edge cases', () => {
  describe('emailFieldError', () => {
    it('returns required error for empty or whitespace-only values', () => {
      expect(emailFieldError('')).toBe('Enter your email address.')
      expect(emailFieldError('   \t\n ')).toBe('Enter your email address.')
    })

    it('returns format error for invalid email addresses', () => {
      const invalidEmails = [
        'plainaddress',
        '@example.com',
        'user@',
        'user@domain',
        'user name@example.com',
        'user@exa mple.com',
      ]
      for (const email of invalidEmails) {
        expect(emailFieldError(email)).toBe('Enter a valid email address, like name@example.com.')
      }
    })

    it('returns undefined for valid emails including surrounding whitespace', () => {
      expect(emailFieldError('alice@example.com')).toBeUndefined()
      expect(emailFieldError('  alice.smith+hire@sub.example.co.uk  ')).toBeUndefined()
    })
  })

  describe('validateLoginFields', () => {
    it('flags empty and whitespace-only email and password', () => {
      expect(validateLoginFields('', '')).toEqual({
        email: 'Enter your email address.',
        password: 'Enter your password.',
      })
      expect(validateLoginFields('   ', '   \t ')).toEqual({
        email: 'Enter your email address.',
        password: 'Enter your password.',
      })
    })

    it('flags invalid email while preserving valid password, and vice versa', () => {
      expect(validateLoginFields('not-an-email', 'secret123')).toEqual({
        email: 'Enter a valid email address, like name@example.com.',
      })
      expect(validateLoginFields('user@example.com', '   ')).toEqual({
        password: 'Enter your password.',
      })
    })

    it('returns empty errors for valid login credentials', () => {
      expect(validateLoginFields(' user@example.com ', 'pass')).toEqual({})
    })
  })

  describe('validateSignupFields', () => {
    const validBase = {
      name: 'Priya Nair',
      email: 'priya@acme.io',
      phone: '+91 98765 43210',
      password: 'Password1!',
      companyName: 'Acme Corp',
      needsCompany: true,
      termsAgreed: true,
    }

    it('validates all required fields when empty or whitespace-only', () => {
      expect(
        validateSignupFields({
          name: '   ',
          email: '  ',
          phone: '  ',
          password: '   ',
          companyName: '   ',
          needsCompany: true,
          termsAgreed: false,
        }),
      ).toEqual({
        name: 'Enter your full name.',
        company: 'Enter your organization name.',
        email: 'Enter your email address.',
        phone: 'Enter your mobile number.',
        password: 'Choose a password.',
        terms: 'Please agree to the Terms of Use and Privacy Policy.',
      })
    })

    it('requires companyName only when needsCompany is true', () => {
      expect(
        validateSignupFields({
          ...validBase,
          companyName: '   ',
          needsCompany: true,
        }),
      ).toEqual({
        company: 'Enter your organization name.',
      })

      expect(
        validateSignupFields({
          ...validBase,
          companyName: '',
          needsCompany: false,
        }),
      ).toEqual({})
    })

    it('validates invalid email, short password, invalid phone, and unchecked terms', () => {
      expect(
        validateSignupFields({
          ...validBase,
          email: 'bad@domain',
          phone: '123456789',
          password: '1234567',
          termsAgreed: false,
        }),
      ).toEqual({
        email: 'Enter a valid email address, like name@example.com.',
        phone: 'Enter a valid mobile number (10–15 digits, with country code if needed).',
        password: 'Password must be at least 8 characters.',
        terms: 'Please agree to the Terms of Use and Privacy Policy.',
      })
    })

    it('rejects overly long or non-numeric phones and accepts 10-15 digit phones', () => {
      expect(validateSignupFields({ ...validBase, phone: '1234567890123456' }).phone).toBe(
        'Enter a valid mobile number (10–15 digits, with country code if needed).',
      )
      expect(validateSignupFields({ ...validBase, phone: 'abc-def-ghij' }).phone).toBe(
        'Enter a valid mobile number (10–15 digits, with country code if needed).',
      )
      expect(validateSignupFields({ ...validBase, phone: '9876543210' })).toEqual({})
      expect(validateSignupFields({ ...validBase, phone: '+1 (415) 555-0199' })).toEqual({})
      expect(validateSignupFields({ ...validBase, phone: '123456789012345' })).toEqual({})
    })

    it('treats whitespace-only 8-char password as empty and accepts 8+ non-whitespace chars', () => {
      expect(validateSignupFields({ ...validBase, password: '        ' }).password).toBe('Choose a password.')
      expect(validateSignupFields({ ...validBase, password: 'abcdefgh' })).toEqual({})
    })
  })
})
