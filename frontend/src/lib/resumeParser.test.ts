import { describe, expect, it, vi } from 'vitest'

// The PDF library needs browser APIs; the text parser under test does not.
vi.mock('pdfjs-dist', () => ({ getDocument: () => ({}), GlobalWorkerOptions: {} }))
vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({ default: '' }))

import { parseResumeText } from './resumeParser'

const RESUME = `Priya Nair
Senior Full Stack Engineer | Bengaluru | priya.nair@example.com | +91 98450 11223

SUMMARY
Full stack engineer with 5 years building SaaS products on React, Node.js, TypeScript and PostgreSQL.

EXPERIENCE
Senior Software Engineer, Finlytics Pvt Ltd (2022 - Present)
- Built a real-time reconciliation dashboard in React and TypeScript used by 400+ finance teams.
- Reduced API p95 latency from 820ms to 240ms by adding Redis caching and fixing N+1 queries in PostgreSQL.
Software Engineer, CartBase Technologies (2019 - 2022)
- Developed REST APIs in Node.js and Express serving 1.2M monthly users.
- Implemented CI/CD with GitHub Actions, cutting release time by 60%.

SKILLS
React, TypeScript, Node.js, PostgreSQL, Redis, Docker, Kafka, AWS, Python, REST APIs
`

describe('parseResumeText', () => {
  const parsed = parseResumeText(RESUME)

  it('does not split camelCase product names', () => {
    const blob = JSON.stringify(parsed)
    expect(blob).not.toMatch(/Type Script|Postgre SQL|Git Hub|Saa S|Cart Base/)
  })

  it('keeps headline skills', () => {
    const skills = (parsed.skills ?? []) as string[]
    expect(skills).toEqual(expect.arrayContaining(['React', 'TypeScript', 'PostgreSQL', 'Node.js']))
  })

  it('cleans company names', () => {
    const companies = (parsed.workExperiences ?? []).map((w) => w.company)
    expect(companies.join('|')).not.toContain('()')
    expect(companies.some((c) => c.includes('Finlytics'))).toBe(true)
  })
})

describe('employer line "Company City, Country" with the title and dates on the next line', () => {
  const text = `Asha Rao
+91 90000 00000 | asha.rao@example.com

Professional Summary
AI engineer building LLM-powered workflows and backend services.

Professional Experience
Acme Software Private Limited Hyderabad, India
AI Associate Engineer July 2026 – Present
• Built retrieval pipelines with embeddings and semantic search.
• Developed FastAPI services backed by PostgreSQL.

Education
Sreenidhi Institute of Science and Technology Hyderabad, India
Bachelor of Technology (B.Tech) 2022 – 2026
`

  it('reads the title from the next line, never the country', () => {
    const r = parseResumeText(text)
    expect(r.currentRole).toBe('AI Associate Engineer')
    const job = r.workExperiences?.[0]
    expect(job?.jobTitle).toBe('AI Associate Engineer')
    expect(job?.company).toBe('Acme Software Private Limited')
    expect(job?.location).toBe('Hyderabad, India')
    expect(job?.currentlyWorking).toBe(true)
  })

  it.each(['India', 'Hyderabad', 'Hyderabad, India', 'Remote'])('never uses the place "%s" as the role', (place) => {
    const r = parseResumeText(text.replace('Hyderabad, India\nAI', `${place}\nAI`))
    expect(r.currentRole).toBe('AI Associate Engineer')
    expect(r.workExperiences?.[0]?.jobTitle).toBe('AI Associate Engineer')
  })
})

describe('a place glued onto the same line as the title', () => {
  const text = `Bharath Krishna Pachimatla
AI Engineer
Hyderabad, India

WORK EXPERIENCE
across India Mar 2026 AI Associate Engineer
– Present Techcitta Software Private Limited · Hyderabad, India
• Built retrieval pipelines with embeddings and semantic search.
`

  it('drops the place and keeps the title, and keeps the city as the job location', () => {
    const r = parseResumeText(text)
    expect(r.currentRole).toBe('AI Associate Engineer')
    expect(r.workExperiences?.[0]).toMatchObject({
      jobTitle: 'AI Associate Engineer',
      company: 'Techcitta Software Private Limited',
      location: 'Hyderabad, India',
    })
  })
})
