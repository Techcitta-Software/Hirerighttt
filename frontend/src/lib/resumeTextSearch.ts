import { highlightParts, parseKeywordQuery, queryTerms } from './applicantSearch'
import type { EmployerApplicant } from './store'

export type ResumeSectionKey =
  | 'header'
  | 'summary'
  | 'skills'
  | 'experience'
  | 'projects'
  | 'education'
  | 'certifications'
  | 'achievements'
  | 'other'

export type ResumeSectionLine = {
  id: string
  text: string
  isBullet: boolean
}

export type ResumeSection = {
  key: ResumeSectionKey
  label: string
  lines: ResumeSectionLine[]
}

export type ExtractedResumeDocument = {
  source: 'resumeText' | 'profileFallback' | 'empty'
  sections: ResumeSection[]
  fullText: string
}

export type ResumeSkillSort = 'mentions' | 'alpha-asc' | 'alpha-desc'

export type ResumeSkillStat = {
  skill: string
  mentions: number
  inResume: boolean
  fromProfile: boolean
}

export type ResumeSectionSummary = {
  key: ResumeSectionKey
  label: string
  lineCount: number
  matchingLineCount: number
  matchCount: number
}

export type FilteredResumeLine = ResumeSectionLine & {
  matchCount: number
  hasMatch: boolean
}

export type FilteredResumeSection = {
  key: ResumeSectionKey
  label: string
  lines: FilteredResumeLine[]
  matchCount: number
}

export type ResumeSearchResult = {
  terms: string[]
  totalMatches: number
  matchingLineCount: number
  sectionSummaries: ResumeSectionSummary[]
  visibleSections: FilteredResumeSection[]
}

type HeadingRule = {
  key: ResumeSectionKey
  label: string
  pattern: RegExp
}

const SECTION_RULES: HeadingRule[] = [
  {
    key: 'summary',
    label: 'Summary',
    pattern: /^(?:professional\s+summary|career\s+summary|executive\s+summary|career\s+objective|about\s+me|summary|objective|profile)\s*:?$/i,
  },
  {
    key: 'skills',
    label: 'Skills',
    pattern: /^(?:technical\s+skills|core\s+competencies|core\s+skills|key\s+skills|skills\s*(?:&|and)\s*tools|technologies|tech\s+stack|skills)\s*:?$/i,
  },
  {
    key: 'experience',
    label: 'Experience',
    pattern: /^(?:work\s+experience|professional\s+experience|employment\s+history|career\s+history|internships?|experience)\s*:?$/i,
  },
  {
    key: 'projects',
    label: 'Projects',
    pattern: /^(?:key\s+projects|academic\s+projects|personal\s+projects|notable\s+projects|selected\s+projects|projects)\s*:?$/i,
  },
  {
    key: 'education',
    label: 'Education',
    pattern: /^(?:academic\s+background|academic\s+qualifications|educational\s+qualifications|education)\s*:?$/i,
  },
  {
    key: 'certifications',
    label: 'Certifications',
    pattern: /^(?:licenses?\s*(?:&|and)\s*certifications?|certifications?|certificates?|courses?\s*(?:&|and)\s*certifications?)\s*:?$/i,
  },
  {
    key: 'achievements',
    label: 'Leadership & Achievements',
    pattern: /^(?:leadership(?:\s*(?:&|and)\s*activities)?|achievements?|honors?\s*(?:&|and)\s*awards?|awards?|extracurricular(?:\s+activities)?|publications?|volunteering)\s*:?$/i,
  },
]

const INLINE_CAPS_HEADINGS =
  'PROFESSIONAL SUMMARY|CAREER SUMMARY|EXECUTIVE SUMMARY|CAREER OBJECTIVE|SUMMARY|OBJECTIVE|TECHNICAL SKILLS|CORE COMPETENCIES|CORE SKILLS|KEY SKILLS|SKILLS & TOOLS|SKILLS AND TOOLS|TECH STACK|SKILLS|WORK EXPERIENCE|PROFESSIONAL EXPERIENCE|EMPLOYMENT HISTORY|INTERNSHIPS?|EXPERIENCE|KEY PROJECTS|ACADEMIC PROJECTS|PERSONAL PROJECTS|PROJECTS|ACADEMIC QUALIFICATIONS|EDUCATION|LICENSES & CERTIFICATIONS|CERTIFICATIONS|CERTIFICATES|LEADERSHIP|ACHIEVEMENTS|AWARDS|EXTRACURRICULAR|PUBLICATIONS'

const INLINE_TITLE_COLON_HEADINGS =
  'Professional Summary|Summary|Technical Skills|Key Skills|Core Skills|Skills|Work Experience|Professional Experience|Experience|Internships|Key Projects|Academic Projects|Projects|Education|Certifications|Certificates|Leadership|Achievements|Awards'

/** Normalizes single-line PDF/OCR dumps into readable heading and bullet lines. */
export function formatExtractedResumeText(rawText: string): string {
  const cleaned = rawText
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .trim()
  if (!cleaned) return ''

  // Break inline ALL-CAPS headings and Title-Case colon headings onto fresh lines.
  let normalized = cleaned
    .replace(new RegExp(`([^\\n])\\s+(${INLINE_CAPS_HEADINGS})(?=\\s|\\b)`, 'g'), '$1\n$2\n')
    .replace(new RegExp(`([^\\n])\\s+(${INLINE_TITLE_COLON_HEADINGS}):`, 'g'), '$1\n$2:')
    // Split inline bullets (• ▪ ◦ ●) onto separate lines when OCR collapsed paragraphs.
    .replace(/([^\n])\s*([•▪◦●])\s*/g, '$1\n• ')
    .replace(/\n{3,}/g, '\n\n')

  return normalized
    .split('\n')
    .map((line) => line.replace(/[ \t]{2,}/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
}

function matchSectionHeading(line: string): { key: ResumeSectionKey; label: string; inlineRest: string } | null {
  const trimmed = line.replace(/^[-•▪◦●\s]+/, '').trim()
  if (!trimmed || trimmed.length > 90) return null

  for (const rule of SECTION_RULES) {
    if (rule.pattern.test(trimmed)) {
      return { key: rule.key, label: rule.label, inlineRest: '' }
    }
  }

  const colonIdx = trimmed.indexOf(':')
  if (colonIdx > 1 && colonIdx < 42) {
    const head = trimmed.slice(0, colonIdx).trim()
    const rest = trimmed.slice(colonIdx + 1).trim()
    for (const rule of SECTION_RULES) {
      if (rule.pattern.test(head)) {
        return { key: rule.key, label: rule.label, inlineRest: rest }
      }
    }
  }

  return null
}

function isBulletLine(line: string): boolean {
  return /^(?:[•▪◦●\-*]\s+|\d+[.)]\s+)/.test(line)
}

function addLine(section: ResumeSection, rawLine: string, counter: { idx: number }): void {
  const text = rawLine.trim()
  if (!text) return
  section.lines.push({
    id: `${section.key}-${counter.idx++}`,
    text,
    isBullet: isBulletLine(text),
  })
}

function buildFromProfileFields(applicant: EmployerApplicant, skills: string[]): ResumeSection[] {
  const sections: ResumeSection[] = []
  const counter = { idx: 0 }
  const push = (key: ResumeSectionKey, label: string, lines: string[]) => {
    const clean = lines.map((l) => l.trim()).filter(Boolean)
    if (!clean.length) return
    const sec: ResumeSection = { key, label, lines: [] }
    clean.forEach((l) => addLine(sec, l, counter))
    sections.push(sec)
  }

  const headerLines = [
    applicant.candidateName,
    [applicant.currentRole, applicant.currentLocation, applicant.experienceYears].filter(Boolean).join(' · '),
    [applicant.candidateEmail, applicant.candidatePhone].filter(Boolean).join(' · '),
  ].filter(Boolean)
  push('header', 'Header & Contact', headerLines)

  const summaryLines = [applicant.whoAreYou || '', applicant.experienceSummary || ''].filter(Boolean)
  push('summary', 'Summary', summaryLines)

  if (skills.length) {
    push('skills', 'Skills', [skills.join(', ')])
  }

  if (applicant.workExperiences?.length) {
    const expLines: string[] = []
    for (const w of applicant.workExperiences) {
      const title = [w.jobTitle, w.company].filter(Boolean).join(' — ')
      const dates = [w.startDate, w.currentlyWorking ? 'Present' : w.endDate].filter(Boolean).join(' – ')
      const header = [title, dates, w.location].filter(Boolean).join(' · ')
      if (header) expLines.push(header)
      if (w.responsibilities?.trim()) {
        for (const piece of w.responsibilities.split(/\n+|•/)) {
          const item = piece.trim()
          if (item) expLines.push(`• ${item}`)
        }
      }
    }
    push('experience', 'Experience', expLines)
  }

  if (applicant.education?.length) {
    const eduLines = applicant.education.map((e) => {
      const years = [e.startYear, e.endYear].filter(Boolean).join(' – ')
      return [e.degree, e.fieldOfStudy, e.institution, years, e.gpa ? `GPA ${e.gpa}` : '']
        .filter(Boolean)
        .join(' · ')
    })
    push('education', 'Education', eduLines)
  }

  if (applicant.certifications?.length) {
    push(
      'certifications',
      'Certifications',
      applicant.certifications.map((c) => `• ${[c.name, c.organization, c.dateEarned].filter(Boolean).join(' · ')}`),
    )
  }

  const strengthLines = (applicant.keyStrengths || '')
    .split(/\n+|•/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => `• ${s}`)
  const achieveLines = [
    ...(applicant.achievements || []).map((a) => `• ${a}`),
    ...(applicant.awards || []).map((a) => `• ${a}`),
    ...strengthLines,
  ]
  push('achievements', 'Leadership & Achievements', achieveLines)

  const bodySections = sections.filter((s) => s.key !== 'header' && s.lines.length > 0)
  return bodySections.length ? sections.filter((s) => s.lines.length > 0) : []
}

/** Builds structured, searchable sections from `resumeText`, falling back to parsed profile fields if absent. */
export function buildExtractedResumeDocument(
  applicant: EmployerApplicant,
  skills: string[],
): ExtractedResumeDocument {
  const raw = (applicant.resumeText || '').trim()
  if (raw) {
    const formatted = formatExtractedResumeText(raw)
    const rawLines = formatted.split('\n')
    const sections: ResumeSection[] = []
    const counter = { idx: 0 }
    let current: ResumeSection = { key: 'header', label: 'Header & Contact', lines: [] }

    for (const line of rawLines) {
      const heading = matchSectionHeading(line)
      if (heading) {
        if (current.lines.length) sections.push(current)
        current = { key: heading.key, label: heading.label, lines: [] }
        if (heading.inlineRest) addLine(current, heading.inlineRest, counter)
      } else {
        addLine(current, line, counter)
      }
    }
    if (current.lines.length) sections.push(current)

    // Merge consecutive sections of the same key+label if headings appeared twice, or return cleanly.
    return {
      source: 'resumeText',
      sections,
      fullText: sections.map((s) => `${s.label}\n${s.lines.map((l) => l.text).join('\n')}`).join('\n\n'),
    }
  }

  const fallbackSections = buildFromProfileFields(applicant, skills)
  if (fallbackSections.length) {
    return {
      source: 'profileFallback',
      sections: fallbackSections,
      fullText: fallbackSections.map((s) => `${s.label}\n${s.lines.map((l) => l.text).join('\n')}`).join('\n\n'),
    }
  }

  return { source: 'empty', sections: [], fullText: '' }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function countSkillOccurrences(haystack: string, skill: string): number {
  const needle = skill.trim()
  if (!needle || !haystack) return 0
  const escaped = escapeRegExp(needle)
  const startsWord = /^[A-Za-z0-9]/.test(needle)
  const endsWord = /[A-Za-z0-9]$/.test(needle)
  const prefix = startsWord ? '(?<![A-Za-z0-9])' : ''
  const suffix = endsWord ? '(?![A-Za-z0-9])' : ''
  const re = new RegExp(`${prefix}${escaped}${suffix}`, 'gi')
  let count = 0
  while (re.exec(haystack)) count += 1
  return count
}

function extractInlineSkillsFromSections(sections: ResumeSection[]): string[] {
  const out: string[] = []
  for (const sec of sections) {
    if (sec.key !== 'skills') continue
    for (const line of sec.lines) {
      // Strip optional category prefix like "Programming Languages: Python, Java"
      const withoutBullet = line.text.replace(/^[•▪◦●\-*]\s*/, '')
      const colonIdx = withoutBullet.indexOf(':')
      const body =
        colonIdx > 0 && colonIdx < 36 ? withoutBullet.slice(colonIdx + 1) : withoutBullet
      for (const piece of body.split(/[,|;]/)) {
        const clean = piece.replace(/\.$/, '').trim()
        if (clean.length >= 2 && clean.length <= 36) out.push(clean)
      }
    }
  }
  return out
}

/** Counts skill mentions in the resume text and sorts them by frequency or alphabetically. */
export function analyzeResumeSkills(
  doc: ExtractedResumeDocument,
  candidateSkills: string[],
  sortBy: ResumeSkillSort = 'mentions',
): ResumeSkillStat[] {
  const seen = new Map<string, { skill: string; fromProfile: boolean }>()
  for (const raw of candidateSkills) {
    const s = raw.trim()
    if (!s) continue
    const low = s.toLowerCase()
    if (!seen.has(low)) seen.set(low, { skill: s, fromProfile: true })
  }
  for (const s of extractInlineSkillsFromSections(doc.sections)) {
    const low = s.toLowerCase()
    if (!seen.has(low)) seen.set(low, { skill: s, fromProfile: false })
  }

  const bodyText = doc.sections.map((s) => s.lines.map((l) => l.text).join('\n')).join('\n')
  const stats: ResumeSkillStat[] = Array.from(seen.values()).map(({ skill, fromProfile }) => {
    const mentions = countSkillOccurrences(bodyText, skill)
    return {
      skill,
      mentions,
      inResume: mentions > 0,
      fromProfile,
    }
  })

  stats.sort((a, b) => {
    if (sortBy === 'alpha-asc') return a.skill.localeCompare(b.skill)
    if (sortBy === 'alpha-desc') return b.skill.localeCompare(a.skill)
    if (b.mentions !== a.mentions) return b.mentions - a.mentions
    if (a.fromProfile !== b.fromProfile) return a.fromProfile ? -1 : 1
    return a.skill.localeCompare(b.skill)
  })
  return stats
}

/** Searches and filters extracted resume sections by boolean/keyword query, section, and line filter mode. */
export function searchResumeSections(
  doc: ExtractedResumeDocument,
  query: string,
  sectionFilter: ResumeSectionKey | 'all' = 'all',
  onlyMatchingLines = false,
): ResumeSearchResult {
  const parsed = parseKeywordQuery(query)
  const terms = queryTerms(parsed)
  const excludes = parsed.exclude

  const sectionSummaries: ResumeSectionSummary[] = []
  const visibleSections: FilteredResumeSection[] = []
  let totalMatches = 0
  let matchingLineCount = 0

  for (const section of doc.sections) {
    let sectionMatches = 0
    let sectionMatchingLines = 0
    const evaluatedLines: FilteredResumeLine[] = section.lines.map((line) => {
      if (!terms.length) {
        return { ...line, matchCount: 0, hasMatch: false }
      }
      const lower = line.text.toLowerCase()
      if (excludes.some((ex) => lower.includes(ex))) {
        return { ...line, matchCount: 0, hasMatch: false }
      }
      const parts = highlightParts(line.text, terms)
      let hits = 0
      for (const p of parts) {
        if (p.match) hits += 1
      }
      if (hits > 0) {
        sectionMatches += hits
        sectionMatchingLines += 1
      }
      return { ...line, matchCount: hits, hasMatch: hits > 0 }
    })

    sectionSummaries.push({
      key: section.key,
      label: section.label,
      lineCount: section.lines.length,
      matchingLineCount: sectionMatchingLines,
      matchCount: sectionMatches,
    })

    if (sectionFilter !== 'all' && section.key !== sectionFilter) continue

    const filteredLines =
      onlyMatchingLines && terms.length > 0
        ? evaluatedLines.filter((l) => l.hasMatch)
        : evaluatedLines

    if (!filteredLines.length) continue

    totalMatches += sectionMatches
    matchingLineCount += sectionMatchingLines
    visibleSections.push({
      key: section.key,
      label: section.label,
      lines: filteredLines,
      matchCount: sectionMatches,
    })
  }

  return {
    terms,
    totalMatches,
    matchingLineCount,
    sectionSummaries,
    visibleSections,
  }
}
