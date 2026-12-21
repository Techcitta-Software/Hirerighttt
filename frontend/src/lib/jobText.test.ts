import { describe, expect, it } from 'vitest'
import { jobDescriptionBullets, parseJobDescriptionSections, pickSimilarJobs } from './jobText'

describe('jobText helpers', () => {
  it('parses structured JD headings into paragraphs and bullets', () => {
    const jd = [
      'About us',
      'We build AI hiring workflows.',
      '',
      'Responsibilities',
      '- Design scalable APIs in FastAPI.',
      '- Collaborate with frontend engineers.',
      '',
      'Qualifications',
      '• 2+ years with Python and PostgreSQL.',
    ].join('\n')

    const sections = parseJobDescriptionSections(jd)
    expect(sections.map((s) => s.title)).toEqual(['About us', 'Job details', 'Qualification'])
    expect(sections[0].paragraphs).toEqual(['We build AI hiring workflows.'])
    expect(sections[1].bullets).toEqual([
      'Design scalable APIs in FastAPI.',
      'Collaborate with frontend engineers.',
    ])
    expect(sections[2].bullets).toEqual(['2+ years with Python and PostgreSQL.'])
  })

  it('recognizes Job Overview and Key Responsibilities headings', () => {
    const jd = [
      'Job Overview',
      'We are looking for a skilled AI Engineer.',
      'Key Responsibilities',
      'Design, develop, and deploy AI models.',
    ].join('\n')
    const sections = parseJobDescriptionSections(jd)
    expect(sections.map((s) => s.title)).toEqual(['About us', 'Job details'])
    expect(sections[0].paragraphs).toEqual(['We are looking for a skilled AI Engineer.'])
    expect(sections[1].paragraphs).toEqual(['Design, develop, and deploy AI models.'])
  })

  it('splits multi-paragraph plain JDs cleanly when no headings exist', () => {
    const jd = 'First intro paragraph.\nSecond paragraph with more details.\n- Bullet item one'
    const sections = parseJobDescriptionSections(jd)
    expect(sections.map((s) => s.title)).toEqual(['About the role', 'Job details'])
    expect(sections[0].paragraphs).toEqual(['First intro paragraph.'])
    expect(sections[1].paragraphs).toEqual(['Second paragraph with more details.'])
    expect(sections[1].bullets).toEqual(['Bullet item one'])
  })

  it('keeps jobDescriptionBullets deduplicating the opening paragraph', () => {
    const jd = 'Build scalable React interfaces for enterprise workflows.\n- Ship accessible TypeScript components.'
    expect(jobDescriptionBullets(jd, 'Build scalable React interfaces for enterprise workflows.')).toEqual([
      'Ship accessible TypeScript components.',
    ])
  })

  it('picks similar jobs prioritized by shared skills and title overlap', () => {
    const target = { id: '1', title: 'AI Associate Engineer', skillTags: ['Python', 'FastAPI', 'RAG'], location: 'Hyderabad' }
    const pool = [
      target,
      { id: '2', title: 'HR Recruiter', skillTags: ['Sourcing'], location: 'Mumbai' },
      { id: '3', title: 'Backend Python Engineer', skillTags: ['Python', 'FastAPI'], location: 'Hyderabad' },
      { id: '4', title: 'ML Engineer', skillTags: ['Python'], location: 'Remote' },
    ]
    expect(pickSimilarJobs(target, pool, 2).map((j) => j.id)).toEqual(['3', '4'])
  })
})
