import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { indexApplicant } from '../../lib/applicantSearch'
import type { EmployerApplicant } from '../../lib/store'
import { ResumeTabWorkspace } from './ResumeTabWorkspace'

function makeApplicant(overrides: Partial<EmployerApplicant> = {}): EmployerApplicant {
  return {
    id: 'cand-chandra',
    jobId: '',
    jobTitle: '',
    company: '',
    candidateName: 'Gandi Chandra Sekhar',
    candidateEmail: 'chandra@gmail.com',
    candidateUserId: '58d477fcbaf53738',
    candidatePhone: '77889 96655',
    currentRole: 'Computer Science undergraduate',
    experienceYears: '<1 yr',
    resumeName: 'resumee (2).pdf',
    hasResumeFile: true,
    recordSource: 'platform',
    primarySkills: ['SQL', 'React', 'Python', 'Docker'],
    resumeText:
      'GANDI CHANDRA SEKHAR PROFESSIONAL SUMMARY Computer Science student focused on Python and backend systems. TECHNICAL SKILLS Languages: Python, SQL, React PROJECTS AI Resume Parser • Built Python OCR pipeline and FastAPI API • Indexed skills in PostgreSQL',
    status: 'In Review',
    appliedAt: '2026-12-10',
    ...overrides,
  }
}

describe('ResumeTabWorkspace', () => {
  it('renders formatted OCR sections, highlights page terms, and lists skills sorted by mention count when no original file is shown', () => {
    const row = indexApplicant(makeApplicant({ hasResumeFile: false }))
    const html = renderToStaticMarkup(
      createElement(ResumeTabWorkspace, {
        row,
        pageTerms: ['FastAPI'],
        canOriginal: false,
        originalResume: true,
        fileMissing: false,
        fileName: 'resumee (2).pdf',
        downloadDisabled: false,
        onDownload: () => {},
        onMissingFile: () => {},
        onGoProfile: () => {},
      }),
    )

    expect(html).toContain('data-testid="resume-extracted-text"')
    expect(html).toContain('data-testid="resume-filter-panel"')
    expect(html).toContain('Extracted OCR text')
    expect(html).toContain('• Built Python OCR pipeline and <mark')
    expect(html).toContain('>FastAPI</mark>')
    expect(html).toContain('data-testid="resume-keyword-search"')
    expect(html).toContain('data-testid="resume-only-matches-toggle"')
    expect(html).toContain('data-testid="resume-skill-sort"')

    // Python appears 3 times while Docker appears 0 times -> Python rendered first in the skill list.
    const pythonIdx = html.indexOf('Python</span><span')
    const dockerIdx = html.indexOf('Docker</span><span')
    expect(pythonIdx).toBeGreaterThan(-1)
    expect(dockerIdx).toBeGreaterThan(pythonIdx)
  })

  it('shows Original file and Extracted (OCR) toggle alongside the right filter panel when a stored file exists', () => {
    const row = indexApplicant(makeApplicant())
    const html = renderToStaticMarkup(
      createElement(ResumeTabWorkspace, {
        row,
        pageTerms: [],
        canOriginal: true,
        originalResume: true,
        fileMissing: false,
        fileName: 'resumee (2).pdf',
        downloadDisabled: false,
        onDownload: () => {},
        onMissingFile: () => {},
        onGoProfile: () => {},
      }),
    )

    expect(html).toContain('Original file')
    expect(html).toContain('Extracted (OCR)')
    expect(html).toContain('Loading the resume')
    expect(html).toContain('data-testid="resume-filter-panel"')
    expect(html).toContain('aria-label="Download Gandi Chandra Sekhar&#x27;s original resume"')
  })

  it('shows the clean empty state only when neither a stored file nor resume/profile content exists', () => {
    const row = indexApplicant(
      makeApplicant({
        candidateName: 'Blank User',
        candidateEmail: '',
        candidatePhone: '',
        currentRole: '',
        experienceYears: '',
        resumeName: null,
        hasResumeFile: false,
        primarySkills: [],
        resumeText: '',
      }),
    )
    const html = renderToStaticMarkup(
      createElement(ResumeTabWorkspace, {
        row,
        pageTerms: [],
        canOriginal: false,
        originalResume: true,
        fileMissing: false,
        fileName: 'Original resume',
        downloadDisabled: true,
        onDownload: () => {},
        onMissingFile: () => {},
        onGoProfile: () => {},
      }),
    )

    expect(html).toContain('data-testid="resume-empty"')
    expect(html).toContain('No resume file uploaded')
    expect(html).toContain('Go to Profile')
  })
})
