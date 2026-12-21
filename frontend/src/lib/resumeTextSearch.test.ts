import { describe, expect, it } from 'vitest'
import {
  analyzeResumeSkills,
  buildExtractedResumeDocument,
  formatExtractedResumeText,
  searchResumeSections,
} from './resumeTextSearch'
import type { EmployerApplicant } from './store'

function baseApplicant(overrides: Partial<EmployerApplicant> = {}): EmployerApplicant {
  return {
    id: 'cand-1',
    jobId: '',
    jobTitle: '',
    company: '',
    candidateName: 'Gandi Chandra Sekhar',
    candidateEmail: 'chandra@gmail.com',
    candidatePhone: '+91 77889 96655',
    currentRole: 'Computer Science undergraduate',
    experienceYears: '<1 yr',
    currentLocation: 'Hyderabad',
    resumeName: 'resumee (2).pdf',
    hasResumeFile: true,
    status: 'In Review',
    appliedAt: '2026-12-01',
    ...overrides,
  }
}

describe('resumeTextSearch', () => {
  it('splits single-line OCR dumps into headings and bullet lines', () => {
    const singleLine =
      'GANDI CHANDRA SEKHAR Hyderabad chandra@gmail.com PROFESSIONAL SUMMARY Final-year CS student building AI and backend systems. TECHNICAL SKILLS Languages: Python, TypeScript, SQL PROJECTS AI Interviewer • Built FastAPI backend with PostgreSQL • Added React resume search CERTIFICATIONS AWS Cloud Practitioner'
    const formatted = formatExtractedResumeText(singleLine)
    const lines = formatted.split('\n')
    expect(lines).toContain('PROFESSIONAL SUMMARY')
    expect(lines).toContain('TECHNICAL SKILLS')
    expect(lines).toContain('PROJECTS')
    expect(lines).toContain('• Built FastAPI backend with PostgreSQL')
    expect(lines).toContain('CERTIFICATIONS')
  })

  it('groups sections, counts keyword matches, filters matching lines, and excludes negated terms', () => {
    const applicant = baseApplicant({
      resumeText: [
        'Gandi Chandra Sekhar',
        'PROFESSIONAL SUMMARY',
        'Backend developer focused on Python and FastAPI APIs.',
        'TECHNICAL SKILLS',
        'Languages: Python, TypeScript, SQL',
        'EXPERIENCE',
        '• Built Python ETL pipelines and FastAPI services',
        '• Deployed Java Spring microservice (legacy)',
      ].join('\n'),
    })
    const doc = buildExtractedResumeDocument(applicant, ['Python', 'FastAPI', 'Docker'])
    expect(doc.source).toBe('resumeText')
    expect(doc.sections.map((s) => s.key)).toEqual(['header', 'summary', 'skills', 'experience'])

    const allResult = searchResumeSections(doc, 'Python')
    expect(allResult.totalMatches).toBe(3)
    expect(allResult.matchingLineCount).toBe(3)
    expect(allResult.visibleSections.find((s) => s.key === 'header')?.lines).toHaveLength(1)

    const filteredResult = searchResumeSections(doc, 'Python -ETL', 'all', true)
    expect(filteredResult.totalMatches).toBe(2)
    expect(filteredResult.matchingLineCount).toBe(2)
    expect(filteredResult.visibleSections.some((s) => s.key === 'header')).toBe(false)
    expect(filteredResult.visibleSections.some((s) => s.key === 'experience')).toBe(false)

    const onlySkills = searchResumeSections(doc, 'Python', 'skills', true)
    expect(onlySkills.visibleSections).toHaveLength(1)
    expect(onlySkills.visibleSections[0].lines[0].text).toContain('TypeScript')
  })

  it('computes skill mentions and supports sorting by mentions and alphabetically', () => {
    const applicant = baseApplicant({
      resumeText:
        'TECHNICAL SKILLS\nPython, React, SQL\nPROJECTS\n• Python RAG agent\n• Python FastAPI service with SQL',
    })
    const doc = buildExtractedResumeDocument(applicant, ['SQL', 'React', 'Python', 'Kubernetes'])
    const byMentions = analyzeResumeSkills(doc, ['SQL', 'React', 'Python', 'Kubernetes'], 'mentions')
    expect(byMentions.map((s) => [s.skill, s.mentions])).toEqual([
      ['Python', 3],
      ['SQL', 2],
      ['React', 1],
      ['Kubernetes', 0],
    ])

    const asc = analyzeResumeSkills(doc, ['SQL', 'React', 'Python', 'Kubernetes'], 'alpha-asc')
    expect(asc.map((s) => s.skill)).toEqual(['Kubernetes', 'Python', 'React', 'SQL'])

    const desc = analyzeResumeSkills(doc, ['SQL', 'React', 'Python', 'Kubernetes'], 'alpha-desc')
    expect(desc.map((s) => s.skill)).toEqual(['SQL', 'React', 'Python', 'Kubernetes'])
  })

  it('falls back cleanly to structured profile fields when resumeText is missing', () => {
    const applicant = baseApplicant({
      resumeText: '',
      whoAreYou: 'Full-stack engineer focused on React and PostgreSQL.',
      workExperiences: [{ company: 'Acme', jobTitle: 'SWE', responsibilities: '• Built GraphQL API' }],
      education: [{ institution: 'IIT', degree: 'B.Tech', endYear: '2024' }],
    })
    const doc = buildExtractedResumeDocument(applicant, ['React', 'PostgreSQL'])
    expect(doc.source).toBe('profileFallback')
    const found = searchResumeSections(doc, 'GraphQL', 'all', true)
    expect(found.totalMatches).toBe(1)
    expect(found.visibleSections[0].key).toBe('experience')
  })
})
