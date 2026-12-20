import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { indexApplicant } from '../lib/applicantSearch'
import type { EmployerApplicant, InterviewResult } from '../lib/store'
import { ApplicantResumePanel } from './applicants/ApplicantResumePanel'
import { ApplicantsSearch } from './applicants/ApplicantsSearch'
import { CareerIntelligenceDashboard } from './CareerIntelligenceDashboard'

const mockHtml2Canvas = vi.fn()
vi.mock('html2canvas', () => ({ default: (...args: unknown[]) => mockHtml2Canvas(...args) }))
vi.mock('../lib/adminAccess', () => ({ canViewInterviewVideo: () => true }))

const NOW = Date.parse('2026-11-20T12:00:00Z')

function memoryStorage() {
  const data = new Map<string, string>()
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, String(v)),
    removeItem: (k: string) => void data.delete(k),
    clear: () => data.clear(),
    key: (i: number) => Array.from(data.keys())[i] ?? null,
    get length() {
      return data.size
    },
  }
}

function makeInterviewResult(over: Partial<InterviewResult> = {}): InterviewResult {
  return {
    sessionId: 'sess-edge-1',
    role: 'Frontend Engineer',
    level: 'mid',
    date: '2026-11-20T10:00:00Z',
    overall: 76,
    categories: [
      { label: 'Correctness', score: 78 },
      { label: 'Depth', score: 74 },
      { label: 'Communication', score: 80 },
      { label: 'Role Skills Fit', score: 72 },
    ],
    strengths: ['Clear architectural reasoning.'],
    improvements: ['Include concrete latency numbers.'],
    answers: [
      {
        question: 'How do you prevent unnecessary re-renders in React?',
        answer: 'Memoize expensive subtrees and stabilize callbacks.',
        score: 84,
        wordCount: 7,
        keywordsHit: ['memo'],
        feedback: 'Solid explanation.',
        topic: 'React',
        category: 'Technical',
      },
      {
        question: 'Describe a production incident you resolved.',
        answer: '',
        score: 0,
        wordCount: 0,
        keywordsHit: [],
        feedback: 'Skipped.',
        topic: 'Incident',
        category: 'Experience',
      },
      {
        question: 'How do you handle conflicting priorities?',
        answer: 'No response provided',
        score: 0,
        wordCount: 0,
        keywordsHit: [],
        feedback: 'Skipped.',
        topic: 'Priorities',
        category: 'Problem Solving',
      },
    ],
    ...over,
  }
}

function makeApplicant(over: Partial<EmployerApplicant> = {}): EmployerApplicant {
  return {
    id: 'cand-1',
    jobId: '',
    jobTitle: '',
    company: 'Acme',
    candidateName: 'Priya Nair',
    candidateEmail: 'priya@example.com',
    candidatePhone: '+91 98765 43210',
    experienceYears: '5 years',
    resumeName: 'Priya_Nair_CV.pdf',
    resumeText: 'SKILLS\nReact, TypeScript, Node.js',
    appliedAt: new Date(NOW - 86_400_000).toISOString(),
    status: 'New',
    recordSource: 'talent',
    hasResumeFile: true,
    candidateUserId: 'user-priya',
    aiScore: 76,
    interviewResult: makeInterviewResult(),
    ...over,
  }
}

function renderPanel(applicant: EmployerApplicant, tab: 'profile' | 'resume' | 'report' | 'details' = 'details', originalResume = true) {
  const row = indexApplicant(applicant)
  return renderToStaticMarkup(
    createElement(
      MemoryRouter,
      null,
      createElement(ApplicantResumePanel, {
        row,
        terms: [],
        position: { index: 0, total: 1 },
        tab,
        onTab: () => {},
        onClose: () => {},
        onShortlist: () => {},
        onInvite: () => {},
        onDownload: () => {},
        onOpenFullReport: () => {},
        originalResume,
        now: NOW,
      }),
    ),
  )
}

function renderDashboard(result: InterviewResult, embedded?: boolean) {
  return renderToStaticMarkup(
    createElement(
      MemoryRouter,
      null,
      createElement(CareerIntelligenceDashboard, {
        result,
        candidateName: 'Priya Nair',
        candidateRole: 'Frontend Engineer',
        skills: ['React', 'TypeScript'],
        ...(embedded !== undefined ? { embedded } : {}),
      }),
    ),
  )
}

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage())
  mockHtml2Canvas.mockReset()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('Vendor Candidates & ApplicantResumePanel Q&A table edge cases', () => {
  it('renders the 3-column Q&A table (Category, Questions Asked, Answered) on the details tab with "No response provided" for skipped answers', () => {
    const html = renderPanel(makeApplicant(), 'details', true)

    expect(html).toContain('aria-label="Candidate details"')
    expect(html).toContain('data-testid="questions-asked-section"')
    expect(html).toContain('3 questions')
    expect(html).toContain('<th scope="col">Category</th>')
    expect(html).toContain('<th scope="col">Questions Asked</th>')
    expect(html).toContain('<th scope="col">Answered</th>')

    expect(html).toContain('Technical')
    expect(html).toContain('Q1')
    expect(html).toContain('How do you prevent unnecessary re-renders in React?')
    expect(html).toContain('Memoize expensive subtrees and stabilize callbacks.')

    expect(html).toContain('Experience')
    expect(html).toContain('Q2')
    expect(html).toContain('Describe a production incident you resolved.')

    expect(html).toContain('Problem Solving')
    expect(html).toContain('Q3')
    expect(html).toContain('How do you handle conflicting priorities?')

    // Both empty answer and explicit "No response provided" render as unanswered
    const noResponseMatches = html.match(/No response provided/g) ?? []
    expect(noResponseMatches).toHaveLength(2)
    expect(html).toContain('qaUnanswered')
  })

  it('renders "No questions recorded for this interview session." when interviewResult has empty answers', () => {
    const emptyQaApplicant = makeApplicant({
      interviewResult: makeInterviewResult({ answers: [], scorecard: undefined }),
    })
    const html = renderPanel(emptyQaApplicant, 'details', true)

    expect(html).toContain('0 questions')
    expect(html).toContain('No questions recorded for this interview session.')
    expect(html).not.toContain('<table')
  })

  it('renders details-empty state when candidate has no interviewResult', () => {
    const noInterviewApplicant = makeApplicant({ interviewResult: undefined, aiScore: undefined })
    const html = renderPanel(noInterviewApplicant, 'details', true)

    expect(html).toContain('data-testid="details-empty"')
    expect(html).toContain('No interview yet')
    expect(html).not.toContain('<table')
  })

  it('renders ApplicantResumePanel in vendor candidates mode via ApplicantsSearch with details tab selected', () => {
    const applicant = makeApplicant({ id: 'cand-url-1', candidateName: 'Arjun Mehta' })
    const html = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        { initialEntries: ['/vendor/candidates?applicant=cand-url-1&tab=details'] },
        createElement(ApplicantsSearch, {
          mode: 'candidates',
          applicants: [applicant],
          jobs: [],
          loading: false,
          onRetry: () => {},
          loadRanking: false,
          loadInviteStatus: false,
          now: NOW,
        }),
      ),
    )

    expect(html).toContain('data-testid="applicant-panel"')
    expect(html).toContain('aria-label="Candidate details"')
    expect(html).toContain('<th scope="col">Category</th>')
    expect(html).toContain('<th scope="col">Questions Asked</th>')
    expect(html).toContain('<th scope="col">Answered</th>')
    expect(html).toContain('No response provided')
  })
})

describe('CareerIntelligenceDashboard embedded & industryAlignment edge cases', () => {
  it('hides "Resume Visibility" and "Your resume is kept private and not shared with recruiters." when embedded={true}', () => {
    const result = makeInterviewResult({
      scorecard: { careerScore: 76, industryAlignment: 88, finalCareerStatus: 'Industry Ready' },
    })

    const standaloneHtml = renderDashboard(result, false)
    expect(standaloneHtml).toContain('Resume Visibility')
    expect(standaloneHtml).toContain('Private · Not Shared')
    expect(standaloneHtml).toContain('Your resume is kept private and not shared with recruiters.')

    const embeddedHtml = renderDashboard(result, true)
    expect(embeddedHtml).not.toContain('Resume Visibility')
    expect(embeddedHtml).not.toContain('Private · Not Shared')
    expect(embeddedHtml).not.toContain('Your resume is kept private and not shared with recruiters')
    expect(embeddedHtml).toContain('RESUME POSITIONING INTELLIGENCE™')
    expect(embeddedHtml).toContain('Strengthen visibility around:')
  })

  it('renders sc.industryAlignment in the Industry Alignment ring and updates strokeDashoffset', () => {
    const result = makeInterviewResult({
      overall: 60,
      resumeFitScore: 55,
      scorecard: { careerScore: 60, industryAlignment: 88, finalCareerStatus: 'Industry Ready' },
    })

    const html = renderDashboard(result, true)
    const expectedOffset = 2 * Math.PI * 25 * (1 - 88 / 100)
    expect(html).toContain('INDUSTRY ALIGNMENT')
    expect(html).toContain('>88%<')
    expect(html).toContain(`stroke-dashoffset="${expectedOffset}"`)
  })

  it('clamps sc.industryAlignment to [0, 100] and respects 0 without falling back', () => {
    const zeroResult = makeInterviewResult({
      overall: 80,
      resumeFitScore: 75,
      scorecard: { careerScore: 80, industryAlignment: 0 },
    })
    expect(renderDashboard(zeroResult, true)).toContain('>0%<')

    const overResult = makeInterviewResult({
      overall: 80,
      scorecard: { careerScore: 80, industryAlignment: 145 },
    })
    expect(renderDashboard(overResult, true)).toContain('>100%<')

    const negativeResult = makeInterviewResult({
      overall: 80,
      scorecard: { careerScore: 80, industryAlignment: -20 },
    })
    expect(renderDashboard(negativeResult, true)).toContain('>0%<')
  })

  it('falls back to result.resumeFitScore then careerScore when sc.industryAlignment is undefined', () => {
    const fromResumeFit = makeInterviewResult({
      overall: 62,
      resumeFitScore: 71,
      scorecard: { careerScore: 62 },
    })
    expect(renderDashboard(fromResumeFit, true)).toContain('>71%<')

    const fromCareerScore = makeInterviewResult({
      overall: 64,
      resumeFitScore: undefined,
      scorecard: { careerScore: 64 },
    })
    expect(renderDashboard(fromCareerScore, true)).toContain('>64%<')
  })
})

describe('printScorecard captureElementCanvas error-path style restoration', () => {
  class FakeHTMLElement {
    tagName = 'DIV'
    style = { cssText: '', display: '' }
    scrollHeight = 800
    offsetHeight = 800
    parentElement: FakeHTMLElement | null = null
    private attrs = new Map<string, string>()

    constructor(tag = 'DIV') {
      this.tagName = tag
    }

    setAttribute(k: string, v: string) {
      this.attrs.set(k, v)
    }

    getAttribute(k: string) {
      return this.attrs.get(k) ?? null
    }

    removeAttribute(k: string) {
      this.attrs.delete(k)
    }

    hasAttribute(k: string) {
      return this.attrs.has(k)
    }

    querySelectorAll() {
      return []
    }

    appendChild() {}

    remove = vi.fn()

    cloneNode() {
      return new FakeHTMLElement(this.tagName)
    }
  }

  function setupMinimalDom(initialBodyCss: string, initialHtmlCss: string) {
    const reportRoot = new FakeHTMLElement('DIV')
    let appendedHost: FakeHTMLElement | null = null
    const body = {
      style: { cssText: initialBodyCss },
      appendChild: vi.fn((node: FakeHTMLElement) => {
        appendedHost = node
      }),
    }
    const documentElement = {
      style: { cssText: initialHtmlCss },
    }

    vi.stubGlobal('HTMLElement', FakeHTMLElement)
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0)
      return 0
    })
    vi.stubGlobal('document', {
      body,
      documentElement,
      fonts: { ready: Promise.resolve() },
      createElement: (tag: string) => new FakeHTMLElement(tag.toUpperCase()),
      querySelector: () => null,
      getElementById: (id: string) => (id === 'career-intelligence-dashboard' ? reportRoot : null),
    })

    return {
      body,
      documentElement,
      getHostRemove: () => appendedHost?.remove,
    }
  }

  it('restores document.body.style.cssText and document.documentElement.style.cssText when html2canvas rejects', async () => {
    const initialBodyCss = 'overflow: hidden; background-color: rgb(255, 255, 255);'
    const initialHtmlCss = 'font-size: 16px; overflow-y: scroll;'
    const { body, documentElement, getHostRemove } = setupMinimalDom(initialBodyCss, initialHtmlCss)

    mockHtml2Canvas.mockImplementation(async () => {
      body.style.cssText = 'overflow: visible; height: auto;'
      documentElement.style.cssText = 'overflow: visible;'
      throw new Error('Canvas tainted by CORS')
    })

    const { downloadScorecardPdf } = await import('../lib/printScorecard')
    await expect(downloadScorecardPdf('Priya Nair')).rejects.toThrow('Canvas tainted by CORS')

    expect(body.style.cssText).toBe(initialBodyCss)
    expect(documentElement.style.cssText).toBe(initialHtmlCss)
    expect(getHostRemove()).toHaveBeenCalledTimes(1)
  })

  it('restores body and documentElement cssText on buildScorecardPdfBase64 even if html2canvas throws synchronously', async () => {
    const initialBodyCss = 'margin: 0px;'
    const initialHtmlCss = 'height: 100%;'
    const { body, documentElement, getHostRemove } = setupMinimalDom(initialBodyCss, initialHtmlCss)

    mockHtml2Canvas.mockImplementation(() => {
      body.style.cssText = 'mutated: true;'
      documentElement.style.cssText = 'mutated: true;'
      throw new Error('Sync capture failure')
    })

    const { buildScorecardPdfBase64 } = await import('../lib/printScorecard')
    await expect(buildScorecardPdfBase64()).rejects.toThrow('Sync capture failure')

    expect(body.style.cssText).toBe(initialBodyCss)
    expect(documentElement.style.cssText).toBe(initialHtmlCss)
    expect(getHostRemove()).toHaveBeenCalledTimes(1)
  })

  it('throws "Report is not on the page." when the report element is missing', async () => {
    vi.stubGlobal('HTMLElement', FakeHTMLElement)
    vi.stubGlobal('document', {
      querySelector: () => null,
      getElementById: () => null,
    })

    const { downloadScorecardPdf } = await import('../lib/printScorecard')
    await expect(downloadScorecardPdf('Priya Nair')).rejects.toThrow('Report is not on the page.')
  })
})
