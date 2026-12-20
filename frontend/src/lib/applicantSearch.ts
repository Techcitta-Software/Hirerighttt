/**
 * Applicants page (vendor side): resume-database style search over the organisation's candidate list.
 *
 * Everything here is pure and runs on the list the page already loaded from GET /api/vendor/candidates (plus the
 * per-job ranking from GET /api/vendor/jobs/:id/applicants). It only reads the scores, ranks and names the API
 * sends; it never recomputes them.
 *
 * Keyword & Boolean syntax (familiar from resume databases):
 *   react typescript        both words must appear (AND is implied)
 *   react, typescript       commas separate terms cleanly just like spaces (never searched literally)
 *   react AND typescript    same
 *   react OR vue            either word (or || / |)
 *   react NOT angular       exclude word (or -angular / !angular / -"exact phrase")
 *   (react OR vue) AND ts   grouped boolean expression
 *   "design system"         exact phrase
 */
import { candidateScore, needsIntegrityReview } from './candidateSearch'
import { hasResumeContent } from './employerCandidateUtils'
import { compareTopCandidature, roleSkillsFitOf } from './jobApplicantFilters'
import { formatPhoneForDisplay } from './phone'
import { buildTimelineMarkers, countByCategory } from './proctorTimeline'
import { latestJob, yearsWithinBand } from './resumeExperience'
import { normalizeFlagSections } from './reviewEventsToFlagSections'
import type { EmployerApplicant } from './store'

/* ─────────────────────────── Query parsing ─────────────────────────── */

/**
 * `clauses`: AND of clauses, each an OR of alternatives (words or quoted phrases), all lower-case.
 * `exclude`: words / phrases that must not appear anywhere on the applicant.
 */
export type KeywordQuery = { clauses: string[][]; exclude: string[] }

export type BooleanExpr =
  | { kind: 'term'; value: string }
  | { kind: 'not'; child: BooleanExpr }
  | { kind: 'and'; items: BooleanExpr[] }
  | { kind: 'or'; items: BooleanExpr[] }

type LexToken =
  | { type: 'term'; value: string; quoted: boolean }
  | { type: 'and' }
  | { type: 'or' }
  | { type: 'not' }
  | { type: 'lparen' }
  | { type: 'rparen' }

function lexBooleanInput(input: string): LexToken[] {
  const out: LexToken[] = []
  // Commas/semicolons/whitespace cleanly separate tokens without becoming part of any search term.
  const re = /(-|!)?\s*"([^"]*)"|(\|\||&&|[()|&!])|([^\s,;()|&"]+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(input))) {
    if (m[2] !== undefined) {
      const phrase = m[2].trim().toLowerCase().replace(/\s+/g, ' ')
      if (!phrase) continue
      if (m[1]) out.push({ type: 'not' })
      out.push({ type: 'term', value: phrase, quoted: true })
      continue
    }
    if (m[3]) {
      const sym = m[3]
      if (sym === '(') out.push({ type: 'lparen' })
      else if (sym === ')') out.push({ type: 'rparen' })
      else if (sym === '|' || sym === '||') out.push({ type: 'or' })
      else if (sym === '&' || sym === '&&') out.push({ type: 'and' })
      else if (sym === '!') out.push({ type: 'not' })
      continue
    }
    const raw = (m[4] || '').trim()
    if (!raw) continue
    const upper = raw.toUpperCase()
    if (upper === 'OR') {
      out.push({ type: 'or' })
      continue
    }
    if (upper === 'AND') {
      out.push({ type: 'and' })
      continue
    }
    if (upper === 'NOT' || raw === '-' || raw === '!') {
      out.push({ type: 'not' })
      continue
    }
    if ((raw.startsWith('-') || raw.startsWith('!')) && raw.length > 1) {
      const stripped = raw.slice(1).toLowerCase()
      if (stripped) {
        out.push({ type: 'not' })
        out.push({ type: 'term', value: stripped, quoted: false })
      }
      continue
    }
    out.push({ type: 'term', value: raw.toLowerCase(), quoted: false })
  }
  return out
}

export function parseBooleanQuery(input: string): BooleanExpr | null {
  const tokens = lexBooleanInput(input)
  if (!tokens.length) return null
  let pos = 0

  const peek = (): LexToken | undefined => tokens[pos]
  const consume = (): LexToken => tokens[pos++]

  function parseOr(): BooleanExpr | null {
    const left = parseAnd()
    if (!left) {
      while (peek()?.type === 'or') {
        consume()
        const next = parseAnd()
        if (next) return next
      }
      return null
    }
    const items: BooleanExpr[] = [left]
    while (peek()?.type === 'or') {
      consume()
      const right = parseAnd()
      if (right) items.push(right)
    }
    return items.length === 1 ? items[0] : { kind: 'or', items }
  }

  function parseAnd(): BooleanExpr | null {
    const items: BooleanExpr[] = []
    while (pos < tokens.length) {
      const tok = peek()
      if (!tok || tok.type === 'or' || tok.type === 'rparen') break
      if (tok.type === 'and') {
        consume()
        continue
      }
      const next = parseNot()
      if (next) items.push(next)
      else if (peek() === tok) consume()
    }
    if (!items.length) return null
    return items.length === 1 ? items[0] : { kind: 'and', items }
  }

  function parseNot(): BooleanExpr | null {
    if (peek()?.type === 'not') {
      consume()
      const child = parseNot()
      return child ? { kind: 'not', child } : null
    }
    return parsePrimary()
  }

  function parsePrimary(): BooleanExpr | null {
    const tok = peek()
    if (!tok) return null
    if (tok.type === 'lparen') {
      consume()
      const inner = parseOr()
      if (peek()?.type === 'rparen') consume()
      return inner
    }
    if (tok.type === 'term') {
      consume()
      return { kind: 'term', value: tok.value }
    }
    return null
  }

  const expr = parseOr()
  // Recover any trailing terms if unmatched closing parentheses occurred.
  if (pos < tokens.length) {
    const rest: BooleanExpr[] = expr ? [expr] : []
    while (pos < tokens.length) {
      if (peek()?.type === 'rparen') {
        consume()
        continue
      }
      const extra = parseOr()
      if (extra) rest.push(extra)
      else consume()
    }
    if (!rest.length) return null
    return rest.length === 1 ? rest[0] : { kind: 'and', items: rest }
  }
  return expr
}

function collectPositiveTerms(expr: BooleanExpr | null, out: Set<string>): void {
  if (!expr) return
  if (expr.kind === 'term') {
    out.add(expr.value)
    return
  }
  if (expr.kind === 'not') return
  for (const item of expr.items) collectPositiveTerms(item, out)
}

export function booleanQueryTerms(expr: BooleanExpr | null): string[] {
  const out = new Set<string>()
  collectPositiveTerms(expr, out)
  return Array.from(out).sort((a, b) => b.length - a.length)
}

export function parseKeywordQuery(input: string): KeywordQuery {
  const tokens = lexBooleanInput(input)
  const exclude: string[] = []
  const clauses: string[][] = []
  let joinNext = false
  let negateNext = false
  for (const t of tokens) {
    if (t.type === 'lparen' || t.type === 'rparen') continue
    if (t.type === 'not') {
      negateNext = true
      continue
    }
    if (t.type === 'or') {
      if (clauses.length) joinNext = true
      negateNext = false
      continue
    }
    if (t.type === 'and') {
      joinNext = false
      negateNext = false
      continue
    }
    if (negateNext) {
      exclude.push(t.value)
      negateNext = false
      continue
    }
    if (joinNext && clauses.length) clauses[clauses.length - 1].push(t.value)
    else clauses.push([t.value])
    joinNext = false
  }
  // Drop duplicate alternatives inside a clause.
  return { clauses: clauses.map((c) => Array.from(new Set(c))), exclude: Array.from(new Set(exclude)) }
}

export function isEmptyQuery(q: KeywordQuery): boolean {
  return q.clauses.length === 0 && q.exclude.length === 0
}

/** Every searched term (for highlighting). Longest first so phrases win over their own words. */
export function queryTerms(query: KeywordQuery): string[] {
  return Array.from(new Set(query.clauses.flat())).sort((a, b) => b.length - a.length)
}

/** Splits text into highlighted / plain parts for the given terms (case-insensitive). */
export function highlightParts(text: string, terms: string[]): { text: string; match: boolean }[] {
  const usable = terms.filter((t) => t.length > 0)
  if (!text || !usable.length) return [{ text, match: false }]
  const pattern = usable.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
  const splitter = new RegExp(`(${pattern})`, 'gi')
  const exact = new RegExp(`^(?:${pattern})$`, 'i')
  return text
    .split(splitter)
    .filter((p) => p !== '')
    .map((p) => ({ text: p, match: exact.test(p) }))
}

/* ─────────────────────────── Derived fields ─────────────────────────── */

const SECTION_HEADING = /^\s*(?:[A-Z][A-Z &/]{2,40}|[A-Za-z][A-Za-z &/]{2,40}:)\s*$/

/** Lines under a resume heading (e.g. "SKILLS", "Education:"), until the next heading. Empty when absent. */
function resumeSection(resumeText: string | undefined, heading: RegExp, maxLines = 4): string[] {
  if (!resumeText) return []
  const lines = resumeText.split(/\r?\n/)
  const start = lines.findIndex((l) => heading.test(l.trim()))
  if (start === -1) return []
  const out: string[] = []
  // "Skills: React, Node" on the heading line itself.
  const inline = lines[start].split(':').slice(1).join(':').trim()
  if (inline) out.push(inline)
  for (let i = start + 1; i < lines.length && out.length < maxLines; i += 1) {
    const line = lines[i].trim()
    if (!line) {
      if (out.length) break
      continue
    }
    if (SECTION_HEADING.test(line) && !/[,|•]/.test(line)) break
    out.push(line)
  }
  return out
}

const SKILLS_HEADING = /^(?:key\s+|technical\s+|core\s+)?skills(?:\s*(?:&|and)\s*tools)?\s*:?(?:\s|$)/i
const EDUCATION_HEADING = /^(?:education|academic(?:s| qualifications?)?|qualifications?)\s*:?(?:\s|$)/i

/** Skills listed on the resume (its Skills section), as written. */
export function resumeSkills(resumeText: string | undefined): string[] {
  const raw = resumeSection(resumeText, SKILLS_HEADING, 4)
    .join(',')
    .split(/[,|•·;]/)
    .map((s) => s.replace(/^[-*\s]+/, '').trim())
    .filter((s) => s.length > 1 && s.length <= 32 && !/^\d+$/.test(s))
  const seen = new Set<string>()
  const out: string[] = []
  for (const s of raw) {
    const key = s.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(s)
    if (out.length >= 15) break
  }
  return out
}

/** First line of the resume's Education section, when it has one. */
export type ResumeHeadline = { title: string; company: string; location: string }

const NO_HEADLINE: ResumeHeadline = { title: '', company: '', location: '' }
const SECTION_WORD = /^(summary|profile|experience|education|skills|projects|objective|contact)\b/i

/**
 * Current title, company and location from the resume's headline line, the line under the name such as
 * "Senior Software Engineer at Flipside Tech | Bengaluru" or "Frontend Developer | Chennai, India | me@x.com".
 * Only what the resume says: anything that does not look like a headline gives empty fields (never a guess).
 */
export function resumeHeadline(resumeText: string | undefined): ResumeHeadline {
  const lines = String(resumeText ?? '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 4)
  const line = lines.slice(1).find((l) => !SECTION_WORD.test(l) && (l.includes('|') || /\s(at|@)\s/i.test(l)))
  if (!line || line.length > 200) return NO_HEADLINE
  const parts = line
    .split(/\s*[|•·]\s*/)
    .map((p) => p.trim())
    .filter((p) => p && !/@|https?:|www\.|\d{5,}|\+\d/.test(p.replace(/\s/g, '')))
  if (!parts.length) return NO_HEADLINE
  const [first, ...rest] = parts
  const m = first.match(/^(.{2,80}?)\s+(?:at|@)\s+(.{2,80})$/i)
  const title = (m ? m[1] : first).trim()
  const company = m ? m[2].trim() : ''
  if (title.length > 80 || /\d{4}/.test(title)) return NO_HEADLINE
  const location = rest.find((p) => /^[A-Za-z][A-Za-z .,'/()-]{1,60}$/.test(p)) ?? ''
  return { title, company, location }
}

export function resumeEducation(resumeText: string | undefined): string {
  const line = resumeSection(resumeText, EDUCATION_HEADING, 1)[0] || ''
  return line.replace(/^[-*•\s]+/, '').slice(0, 140)
}

const SUMMARY_HEADING = /^(?:professional\s+|profile\s+|career\s+)?(?:summary|profile|objective|about(?:\s+me)?)\s*:?(?:\s|$)/i
const EXPERIENCE_HEADING = /^(?:work\s+|professional\s+|employment\s+)?(?:experience|history|employment)\s*:?(?:\s|$)/i
const BULLET = /^[-*•▪●]\s*/

/** The resume's own summary paragraph (Summary / Profile / Objective section), one line, at most `max` characters. */
export function resumeSummary(resumeText: string | undefined, max = 240): string {
  const text = resumeSection(resumeText, SUMMARY_HEADING, 3)
    .map((l) => l.replace(BULLET, '').trim())
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (text.length <= max) return text
  const cut = text.slice(0, max)
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), max - 20)).replace(/[,;:\s]+$/, '')}…`
}

export type ResumeRole = { title: string; company: string; location: string; period: string; points: string[] }

/**
 * Roles in the resume's Experience section: "Title, Company, City (Jun 2022 - Present)" or "Title at Company | 2021 -
 * Present", each with its bullet points. Only lines that look like a role start one; never a guess beyond the text.
 */
export function resumeExperienceEntries(resumeText: string | undefined, maxRoles = 6): ResumeRole[] {
  const lines = resumeSection(resumeText, EXPERIENCE_HEADING, 60)
  const roles: ResumeRole[] = []
  for (const raw of lines) {
    const line = raw.trim()
    if (BULLET.test(line)) {
      const last = roles.at(-1)
      if (last && last.points.length < 4) last.points.push(line.replace(BULLET, '').trim())
      continue
    }
    if (roles.length >= maxRoles) break
    const periodMatch = line.match(/\(([^)]*\d{4}[^)]*)\)\s*$/) || line.match(/[|,–-]\s*((?:[A-Za-z]{3,9}\s+)?\d{4}\s*[-–—to]+\s*(?:present|current|now|(?:[A-Za-z]{3,9}\s+)?\d{4}))\s*$/i)
    const period = periodMatch ? periodMatch[1].replace(/\s*[-–—]\s*/, ' – ').trim() : ''
    const head = periodMatch ? line.slice(0, periodMatch.index).replace(/[\s|,–-]+$/, '') : line
    const at = head.match(/^(.{2,80}?)\s+(?:at|@)\s+(.{2,80})$/i)
    const parts = at ? [at[1], ...at[2].split(/\s*[,|]\s*/)] : head.split(/\s*[,|]\s*/)
    const [title = '', company = '', location = ''] = parts.map((p) => p.trim())
    if (!title || title.length > 80 || (!company && !period)) {
      // A plain sentence under Experience: add it to the previous role's points.
      const last = roles.at(-1)
      if (last && last.points.length < 4 && line.length > 3) last.points.push(line)
      continue
    }
    roles.push({ title, company, location, period, points: [] })
  }
  return roles
}

/** Every line of the Education section ("B.Tech IT, Anna University, 2020"). */
export function resumeEducationEntries(resumeText: string | undefined): string[] {
  return resumeSection(resumeText, EDUCATION_HEADING, 4)
    .map((l) => l.replace(BULLET, '').trim())
    .filter(Boolean)
}

const CERTIFICATIONS_HEADING = /^(?:certifications?|certificates?|licen[cs]es?(?:\s*(?:&|and)\s*certifications?)?)\s*:?(?:\s|$)/i
const LANGUAGES_HEADING = /^(?:languages?(?:\s+known)?|spoken\s+languages?)\s*:?(?:\s|$)/i
const PROJECTS_HEADING = /^(?:key\s+|personal\s+|academic\s+|side\s+)?projects?\s*:?(?:\s|$)/i

/** Lines of a list-like section (one item per line or bullet), as written. */
function resumeListSection(resumeText: string | undefined, heading: RegExp, max: number): string[] {
  return resumeSection(resumeText, heading, max)
    .map((l) => l.replace(BULLET, '').trim())
    .filter((l) => l.length > 1)
}

/** Certifications / licences listed on the resume, one per line. Empty when the resume has no such section. */
export function resumeCertifications(resumeText: string | undefined): string[] {
  return resumeListSection(resumeText, CERTIFICATIONS_HEADING, 6)
}

/** Projects listed on the resume ("Expense tracker PWA: Next.js, IndexedDB…"), one per line. */
export function resumeProjects(resumeText: string | undefined): string[] {
  return resumeListSection(resumeText, PROJECTS_HEADING, 5)
}

/** Languages the resume lists ("English, Hindi, Tamil"), split on commas / bullets. */
export function resumeLanguages(resumeText: string | undefined): string[] {
  const seen = new Set<string>()
  return resumeSection(resumeText, LANGUAGES_HEADING, 3)
    .join(',')
    .split(/[,|•·;]/)
    .map((s) => s.replace(/^[-*\s]+/, '').trim())
    .filter((s) => {
      const key = s.toLowerCase()
      if (s.length < 2 || s.length > 40 || seen.has(key)) return false
      seen.add(key)
      return true
    })
    .slice(0, 8)
}

/** Sources where the application's `primarySkills` are the JOB's skills, not the candidate's. */
const JOB_SKILL_SOURCES = new Set(['application', 'interview_report'])

/**
 * The candidate's own skills: skills the ATS check found on the resume, the resume's Skills section, and (for
 * profile / vault rows) the skills on their profile. An application's `primarySkills` are the job's, so they are not
 * used for application rows.
 */
/** Spellings of one skill that must be one filter chip. */
const SKILL_CHIP_SAME_AS: Record<string, string> = {
  reactjs: 'react', nodejs: 'node', expressjs: 'express', vuejs: 'vue', nextjs: 'next', postgres: 'postgresql',
  js: 'javascript', ts: 'typescript', k8s: 'kubernetes', golang: 'go', restapis: 'restapi', restfulapis: 'restapi',
  restapi: 'restapi', amazonwebservices: 'aws', msexcel: 'excel', advancedexcel: 'excel',
}

/** "Excel (pivot tables, XLOOKUP)" -> "Excel": the chip shows the skill, not the detail written after it. */
export function skillChipLabel(raw: string): string {
  const name = String(raw ?? '').replace(/\s+/g, ' ').trim()
  const base = name.replace(/\s*[([][^)\]]*[)\]]\s*$/, '').trim()
  return base.length >= 1 ? base : name
}

/** One key per skill: "Excel", "MS Excel", "Excel (pivot tables)" and "excel" all match the same filter. */
export function skillChipKey(raw: string): string {
  const key = skillChipLabel(raw).toLowerCase().replace(/^(?:ms|microsoft|adobe|apache)\s+/, '').replace(/[^a-z0-9+#]/g, '')
  return SKILL_CHIP_SAME_AS[key] ?? key
}

export function applicantSkills(a: EmployerApplicant): string[] {
  const fromJobSource = !a.recordSource || JOB_SKILL_SOURCES.has(a.recordSource)
  const lists: (string[] | undefined)[] = [
    a.matchedSkills,
    a.interviewResult?.roleSkillsAnalysis?.onResume,
    resumeSkills(a.resumeText),
    fromJobSource ? undefined : a.primarySkills,
  ]
  const seen = new Set<string>()
  const out: string[] = []
  for (const list of lists) {
    for (const s of list || []) {
      const name = skillChipLabel(String(s || ''))
      const key = skillChipKey(name)
      if (!name || !key || seen.has(key)) continue
      seen.add(key)
      out.push(name)
    }
  }
  return out
}

/** Years of experience as a number ("3-5 years" → 3, "6+ yrs" → 6, "2.5" → 2.5); null when unknown. */
export function experienceYearsOf(a: Pick<EmployerApplicant, 'experienceYears'> & { resumeText?: string }): number | null {
  // A band ("8 – 12 Years") is not the candidate's figure: the resume's own dates / statement inside that band are.
  const precise = yearsWithinBand(a.experienceYears, a.resumeText)
  if (precise !== null) return precise
  const m = String(a.experienceYears ?? '').match(/\d+(?:\.\d+)?/)
  if (m) return Number(m[0])
  // No experience on the application: the resume's own "6 years of experience" / "6+ yrs experience", never a guess.
  const r = String(a.resumeText ?? '').match(/(\d{1,2}(?:\.\d)?)\s*\+?\s*(?:years?|yrs?)\b[^.\n]{0,20}?\bexperience/i)
  return r ? Number(r[1]) : null
}

/** Every job of this organisation the applicant applied to (one row per person, even with several applications). */
export function jobIdsOf(a: Pick<EmployerApplicant, 'jobId' | 'appliedJobIds'>): string[] {
  if (a.appliedJobIds?.length) return a.appliedJobIds
  return a.jobId ? [a.jobId] : []
}

/** Camera / integrity flags raised during the interview (proctoring summary, else face violations). */
function proctorMarkers(a: Pick<EmployerApplicant, 'interviewResult'>) {
  const integrity = a.interviewResult?.integrity
  const logs = Array.isArray(integrity?.logs) ? integrity.logs : []
  return buildTimelineMarkers(logs, normalizeFlagSections(integrity?.proctoring?.flaggedSections))
}

/** "No face 3, Multiple faces 1, Left tab / window 1": the same breakdown as the timeline bar's summary line. */
export function proctorFlagBreakdown(a: Pick<EmployerApplicant, 'interviewResult'>): string[] {
  return countByCategory(proctorMarkers(a)).map((c) => `${c.label} ${c.count}`)
}

/** Recruiter notes that are not camera deviations: the interview ended early, or the camera was off by choice. */
export function proctorNotes(a: Pick<EmployerApplicant, 'interviewResult'>): string[] {
  const r = a.interviewResult
  const integrity = r?.integrity
  const notes: string[] = []
  if (r?.endedEarly || integrity?.endedEarly || integrity?.banned) notes.push('Ended early: left the interview tab')
  if (integrity?.cameraOffByChoice) notes.push('Camera off by choice')
  return notes
}

export function proctorFlagCount(a: Pick<EmployerApplicant, 'interviewResult'>): number {
  const integrity = a.interviewResult?.integrity
  // Same source as the timeline bar under the video ("5 deviations"), so the card and the bar never disagree.
  const logs = Array.isArray(integrity?.logs) ? integrity.logs : []
  const sections = normalizeFlagSections(integrity?.proctoring?.flaggedSections)
  if (logs.length || sections.length) return proctorMarkers(a).length
  const total = integrity?.proctoring?.counts?.total
  if (typeof total === 'number') return total
  return integrity?.faceViolations ?? 0
}

/** Last activity we know of: the interview completion, else the application / profile update date. */
export function lastActiveAt(a: Pick<EmployerApplicant, 'interviewCompletedAt' | 'appliedAt' | 'interviewResult'>): string {
  const dates = [a.interviewCompletedAt, a.appliedAt, a.interviewResult?.date].filter(
    (d): d is string => Boolean(d) && !Number.isNaN(new Date(String(d)).getTime()),
  )
  return dates.sort().at(-1) || ''
}

export type InterviewStatus = 'completed' | 'not_interviewed'
export function interviewStatusOf(a: Pick<EmployerApplicant, 'aiScore' | 'interviewResult'>): InterviewStatus {
  return a.interviewResult || candidateScore(a) !== null ? 'completed' : 'not_interviewed'
}

const UNKNOWN_ROLE = '—'

function tidyRole(value: string | undefined): string {
  return String(value || '').replace(/\s+/g, ' ').trim()
}

/** An intro paragraph ("I'm a builder who…") is not a job title. */
function isIntroParagraph(text: string, intro: string): boolean {
  if (!text) return true
  if (intro && text === intro) return true
  if (/^(?:i['’]?m|i am)\b/i.test(text)) return true
  if (text.length > 100) return true
  return false
}

function usableRole(value: string | undefined, intro: string): string {
  const text = tidyRole(value)
  return text && !isIntroParagraph(text, intro) ? text : ''
}

/**
 * Card headline and current-role filter.
 * currentRole (else the row's role) when that is a real title; otherwise the latest workExperiences job title.
 * Neither, or only an intro paragraph: "—".
 */
export function resolveApplicantRole(
  a: Pick<EmployerApplicant, 'role' | 'currentRole' | 'whoAreYou' | 'workExperiences'>,
): { label: string; explicit: boolean; company: string } {
  const intro = tidyRole(a.whoAreYou)
  const explicit = usableRole(a.currentRole, intro) || usableRole(a.role, intro)
  if (explicit) return { label: explicit, explicit: true, company: '' }
  const job = latestJob(a.workExperiences || [])
  const title = usableRole(job?.jobTitle, intro)
  if (title) return { label: title, explicit: false, company: tidyRole(job?.company) }
  return { label: UNKNOWN_ROLE, explicit: false, company: '' }
}

/** Row score cell: an active session reads "In progress" instead of "Not interviewed". */
export function interviewProgressLabel(
  a: Pick<EmployerApplicant, 'interviewSessionStatus'>,
  inviteInProgress = false,
): 'In progress' | 'Interview in progress' | null {
  if (a.interviewSessionStatus === 'active') return 'In progress'
  if (inviteInProgress) return 'Interview in progress'
  return null
}

/** Shortlist is the recruiter's list on the job. The same words are used on rows, the drawer, and the bulk bar. */
export const SHORTLIST_HINT = 'Shortlist moves the applicant forward on the job (their application status changes).'

/** How the row reached this organisation, in recruiter words. */
export function sourceLabel(source: string | undefined): string {
  switch (source) {
    case 'application':
      return 'Applied to your job'
    case 'interview':
    case 'interview_report':
      return 'Shared an interview'
    case 'vault':
      return 'Candidates'
    case 'talent':
    case 'platform':
      return 'FynTalent talent pool'
    default:
      return 'Other'
  }
}

/* ─────────────────────────── Filters ─────────────────────────── */

export type ScoreBucket = '80+' | '60-79' | '40-59' | '<40'
/** Same cut-offs as the score buckets, so the two filter groups read the same way. */
export type FitBucket = '80+' | '60-79' | '40-59' | '<40'
export type ActiveWithin = 0 | 7 | 15 | 30 | 90
export type ResumeFilter = '' | 'yes' | 'no'

/**
 * Candidates experience radios. Adjacent buckets share an edge: the lower bound is inclusive and the upper bound
 * is exclusive, so 2.5 and 5.5 years each land in exactly one bucket. 8+ is `>= 8`.
 */
export const CANDIDATE_EXPERIENCE_PRESETS: { id: string; label: string; min: string; max: string }[] = [
  { id: '0-1', label: '0–1 yr', min: '0', max: '1' },
  { id: '1-3', label: '1–3 yrs', min: '1', max: '3' },
  { id: '3-5', label: '3–5 yrs', min: '3', max: '5' },
  { id: '5-8', label: '5–8 yrs', min: '5', max: '8' },
  { id: '8+', label: '8+ yrs', min: '8', max: '' },
]

/** `'any'` when both bounds are empty; a preset id when the bounds match one; null for a custom top-bar range. */
export function experiencePresetId(expMin: string, expMax: string): string | null {
  const min = expMin.trim()
  const max = expMax.trim()
  if (min === '' && max === '') return 'any'
  return CANDIDATE_EXPERIENCE_PRESETS.find((p) => p.min === min && p.max === max)?.id ?? null
}

/**
 * Spelling variants folded into the city label we show (bangalore → Bengaluru).
 * This is not a list of filters: a city appears only when a candidate has it.
 */
const LOCATION_ALIASES: Record<string, string> = {
  bangalore: 'Bengaluru',
  bengaluru: 'Bengaluru',
  bombay: 'Mumbai',
  madras: 'Chennai',
  calcutta: 'Kolkata',
  gurgaon: 'Gurugram',
}

/** The person's city as we show it: trimmed, empty when unknown, with spelling aliases folded. */
export function foldLocationLabel(raw: string | null | undefined): string {
  const trimmed = String(raw ?? '').trim().replace(/\s+/g, ' ')
  if (!trimmed || trimmed.toLowerCase() === 'unknown') return ''
  return LOCATION_ALIASES[trimmed.toLowerCase()] ?? trimmed
}

function explicitLocation(a: EmployerApplicant): string {
  const extra = a as EmployerApplicant & {
    currentLocation?: string | null
    location?: string | null
    city?: string | null
  }
  for (const value of [extra.currentLocation, extra.location, extra.city]) {
    const label = foldLocationLabel(value)
    if (label) return label
  }
  return ''
}

/** Explicit location field when the applicant has one, otherwise the resume headline city. */
export function locationLabelOf(a: EmployerApplicant, headline: ResumeHeadline = resumeHeadline(a.resumeText)): string {
  return explicitLocation(a) || foldLocationLabel(headline.location)
}

function canonicalCities(values: string[]): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of values) {
    const label = foldLocationLabel(raw)
    const key = label.toLowerCase()
    if (!label || seen.has(key)) continue
    seen.add(key)
    out.push(label)
  }
  return out
}

/** City name as its own word (or phrase), so "pune" does not match "punes". */
function textHasCityWord(text: string, city: string): boolean {
  const phrase = city.trim()
  if (!phrase || !text.trim()) return false
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(?:^|[^A-Za-z0-9])${escaped}(?=$|[^A-Za-z0-9])`, 'i').test(text)
}

function candidateMatchesCity(row: IndexedApplicant, city: string): boolean {
  const wanted = foldLocationLabel(city)
  if (!wanted) return false
  if (row.locationLabel.toLowerCase() === wanted.toLowerCase()) return true
  return textHasCityWord(row.applicant.resumeText || '', wanted)
}

export type ApplicantFilters = {
  keywords: string
  /** Free text matched against the resume and role (the API has no separate location field). */
  location: string
  expMin: string
  expMax: string
  jobs: string[]
  interview: InterviewStatus[]
  score: ScoreBucket[]
  /** Inclusive interview-score window. 0 and 100 together mean any score, including people with none. */
  scoreMin: number
  scoreMax: number
  fit: FitBucket[]
  skills: string[]
  /** Current-role checkboxes (any of). Values are trimmed lower-case role text. */
  roles: string[]
  /** City checkboxes (any of). Labels taken from the candidates, not a fixed city list. */
  cities: string[]
  /** Resume radio. Empty means any. */
  resume: ResumeFilter
  sources: string[]
  activeWithin: ActiveWithin
  integrityReviewOnly: boolean
  savedOnly: boolean
  shortlistedOnly: boolean
}

export const EMPTY_APPLICANT_FILTERS: ApplicantFilters = {
  keywords: '',
  location: '',
  expMin: '',
  expMax: '',
  jobs: [],
  interview: [],
  score: [],
  scoreMin: 0,
  scoreMax: 100,
  fit: [],
  skills: [],
  roles: [],
  cities: [],
  resume: '',
  sources: [],
  activeWithin: 0,
  integrityReviewOnly: false,
  savedOnly: false,
  shortlistedOnly: false,
}

/** Candidates mode drops these so a stale applicants link cannot filter the resume database with no control for it. */
export function stripCandidateIgnoredFilters(filters: ApplicantFilters): ApplicantFilters {
  return {
    ...filters,
    jobs: [],
    fit: [],
    sources: [],
    // Location is the search-bar field. The old city checkboxes have no control, so a leftover ?city= must not filter.
    cities: [],
    integrityReviewOnly: false,
    savedOnly: false,
    shortlistedOnly: false,
  }
}

/**
 * Filters actually applied by ApplicantsSearch.
 * Applications keeps the job scope plus the search card. Candidates drops the rail groups that page does not show.
 */
export function filtersForApplicantSearch(
  mode: 'candidates' | 'applications',
  filters: ApplicantFilters,
): ApplicantFilters {
  if (mode === 'applications') {
    return {
      ...EMPTY_APPLICANT_FILTERS,
      keywords: filters.keywords,
      location: filters.location,
      expMin: filters.expMin,
      expMax: filters.expMax,
      jobs: filters.jobs,
    }
  }
  return stripCandidateIgnoredFilters(filters)
}

export type InterviewRadio = 'any' | 'interviewed' | '80' | '60' | 'not'

/** Which candidates Interview radio matches the current interview + score filters. Null when the combo is custom. */
export function interviewRadioOf(f: Pick<ApplicantFilters, 'interview' | 'score'>): InterviewRadio | null {
  const noScore = f.score.length === 0
  const noInterview = f.interview.length === 0
  if (noInterview && noScore) return 'any'
  if (noScore && f.interview.length === 1 && f.interview[0] === 'completed') return 'interviewed'
  if (noInterview && f.score.length === 1 && f.score[0] === '80+') return '80'
  if (noInterview && f.score.length === 2 && f.score.includes('80+') && f.score.includes('60-79')) return '60'
  if (noScore && f.interview.length === 1 && f.interview[0] === 'not_interviewed') return 'not'
  return null
}

export function filtersForInterviewRadio(value: InterviewRadio): Pick<ApplicantFilters, 'interview' | 'score'> {
  switch (value) {
    case 'any':
      return { interview: [], score: [] }
    case 'interviewed':
      return { interview: ['completed'], score: [] }
    case '80':
      return { interview: [], score: ['80+'] }
    case '60':
      return { interview: [], score: ['80+', '60-79'] }
    case 'not':
      return { interview: ['not_interviewed'], score: [] }
  }
}

export type ApplicantSort = 'relevance' | 'score' | 'fit' | 'recent' | 'experience'

export const SORT_LABELS: Record<ApplicantSort, string> = {
  relevance: 'Relevance',
  score: 'Interview score',
  fit: 'Skills fit',
  recent: 'Recently active',
  experience: 'Experience',
}

export function scoreBucketOf(score: number | null): ScoreBucket | null {
  if (score === null) return null
  if (score >= 80) return '80+'
  if (score >= 60) return '60-79'
  if (score >= 40) return '40-59'
  return '<40'
}

export function fitBucketOf(fit: number | null): FitBucket | null {
  if (fit === null) return null
  if (fit >= 80) return '80+'
  if (fit >= 60) return '60-79'
  if (fit >= 40) return '40-59'
  return '<40'
}

/** Everything the search needs about one applicant, computed once per list. */
export type IndexedApplicant = {
  applicant: EmployerApplicant
  skills: string[]
  skillKeys: Set<string>
  experience: number | null
  score: number | null
  fit: number | null
  flags: number
  review: boolean
  lastActive: string
  interview: InterviewStatus
  education: string
  /** The resume's summary paragraph (empty when it has none). */
  summary: string
  /** Title / company / location from the resume headline line (empty when the resume has none). */
  headline: ResumeHeadline
  /** Trimmed lower-case role (current role, else the latest job title, else "—"). */
  roleKey: string
  /** First spelling of that role on this person. */
  roleLabel: string
  /** This person's city (explicit field, else resume headline). Original spelling, alias-folded, empty when unknown. */
  locationLabel: string
  hasResume: boolean
  /** Lower-case search fields. */
  fields: { name: string; role: string; skills: string; job: string; contact: string; location: string; resume: string }
}

const lc = (v: unknown) => String(v ?? '').toLowerCase()

export function indexApplicant(a: EmployerApplicant): IndexedApplicant {
  const skills = applicantSkills(a)
  const parsedHeadline = resumeHeadline(a.resumeText)
  // No company on the headline line: the current (first) role in the Experience section, when its title matches.
  let headline = parsedHeadline
  if (parsedHeadline.title && !parsedHeadline.company) {
    const current = resumeExperienceEntries(a.resumeText, 1)[0]
    if (current?.company && current.title.toLowerCase() === parsedHeadline.title.toLowerCase()) {
      headline = { ...parsedHeadline, company: current.company }
    }
  }
  const resolved = resolveApplicantRole(a)
  let roleLabel = resolved.label
  if (!resolved.explicit && resolved.label !== UNKNOWN_ROLE) {
    // Structured jobs win over a resume headline line. The intro paragraph never does.
    headline = { title: resolved.label, company: resolved.company, location: headline.location }
  } else if (!resolved.explicit) {
    const fromHeadline = tidyRole(headline.title)
    const intro = tidyRole(a.whoAreYou)
    if (fromHeadline && !isIntroParagraph(fromHeadline, intro)) {
      roleLabel = fromHeadline
    } else {
      headline = { title: UNKNOWN_ROLE, company: '', location: headline.location }
    }
  }
  const resolvedLocation = locationLabelOf(a, headline)
  return {
    applicant: a,
    skills,
    skillKeys: new Set(skills.map((s) => skillChipKey(s))),
    experience: experienceYearsOf(a),
    score: candidateScore(a),
    fit: roleSkillsFitOf(a),
    flags: proctorFlagCount(a),
    review: needsIntegrityReview(a),
    lastActive: lastActiveAt(a),
    interview: interviewStatusOf(a),
    education: resumeEducation(a.resumeText),
    summary: resumeSummary(a.resumeText),
    headline,
    roleKey: roleLabel.toLowerCase(),
    roleLabel,
    locationLabel: resolvedLocation,
    hasResume: hasResumeContent(a),
    fields: {
      name: lc(a.candidateName),
      role: lc(roleLabel === UNKNOWN_ROLE ? '' : roleLabel),
      skills: lc(skills.join(' | ')),
      job: `${lc(a.jobTitle)} ${lc(a.company)}`,
      contact: `${lc(a.candidateEmail)} ${lc(a.candidatePhone)}`,
      location: lc(resolvedLocation),
      resume: lc(a.resumeText),
    },
  }
}

const TERM_WEIGHTS = { name: 10, role: 6, skills: 6, job: 4, contact: 8, location: 4, resume: 1 } as const

function scoreSingleTerm(row: IndexedApplicant, term: string): number {
  const f = row.fields
  let best = 0
  if (f.name.includes(term)) best = Math.max(best, TERM_WEIGHTS.name)
  if (f.contact.includes(term)) best = Math.max(best, TERM_WEIGHTS.contact)
  if (f.role.includes(term)) best = Math.max(best, TERM_WEIGHTS.role)
  if (f.skills.includes(term)) best = Math.max(best, TERM_WEIGHTS.skills)
  if (f.job.includes(term)) best = Math.max(best, TERM_WEIGHTS.job)
  if (f.location.includes(term)) best = Math.max(best, TERM_WEIGHTS.location)
  if (f.resume.includes(term)) {
    const hits = f.resume.split(term).length - 1
    best = Math.max(best, TERM_WEIGHTS.resume + Math.min(4, hits - 1))
  }
  return best
}

function evalBooleanScore(row: IndexedApplicant, expr: BooleanExpr): { match: boolean; score: number } {
  switch (expr.kind) {
    case 'term': {
      const s = scoreSingleTerm(row, expr.value)
      return { match: s > 0, score: s }
    }
    case 'not': {
      const inner = evalBooleanScore(row, expr.child)
      return { match: !inner.match, score: inner.match ? 0 : 1 }
    }
    case 'and': {
      let total = 0
      for (const item of expr.items) {
        const res = evalBooleanScore(row, item)
        if (!res.match) return { match: false, score: 0 }
        total += res.score
      }
      return { match: true, score: Math.max(1, total) }
    }
    case 'or': {
      let matched = false
      let best = 0
      for (const item of expr.items) {
        const res = evalBooleanScore(row, item)
        if (res.match) {
          matched = true
          if (res.score > best) best = res.score
        }
      }
      return { match: matched, score: matched ? Math.max(1, best) : 0 }
    }
  }
}

export function booleanMatchScore(row: IndexedApplicant, expr: BooleanExpr | null): number {
  if (!expr) return 1
  const res = evalBooleanScore(row, expr)
  return res.match ? Math.max(1, res.score) : 0
}

/** 0 when a clause is not satisfied; otherwise a relevance score (higher = stronger match). */
export function keywordMatchScore(row: IndexedApplicant, query: KeywordQuery): number {
  const f0 = row.fields
  for (const ex of query.exclude) {
    if (
      f0.name.includes(ex) ||
      f0.role.includes(ex) ||
      f0.skills.includes(ex) ||
      f0.job.includes(ex) ||
      f0.location.includes(ex) ||
      f0.resume.includes(ex)
    ) {
      return 0
    }
  }
  if (!query.clauses.length) return 1
  let total = 0
  for (const clause of query.clauses) {
    let best = 0
    for (const term of clause) {
      best = Math.max(best, scoreSingleTerm(row, term))
    }
    if (best === 0) return 0
    total += best
  }
  return total
}

function daysSince(iso: string, now: number): number {
  const t = new Date(iso).getTime()
  return Number.isNaN(t) ? Number.POSITIVE_INFINITY : (now - t) / 86_400_000
}

/**
 * The search-bar location field. Matches the city label (including Bangalore → Bengaluru) and the same
 * text in the resume, role or job, so the removed checkbox list is not required.
 */
function matchesTypedLocation(row: IndexedApplicant, raw: string): boolean {
  const parts = raw
    .split(/[,;]+/)
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean)
  if (!parts.length) return true
  const haystacks = [row.locationLabel.toLowerCase(), row.fields.resume, row.fields.role, row.fields.job]
  return parts.some((typed) => {
    const folded = foldLocationLabel(typed).toLowerCase()
    const needles = folded === typed ? [typed] : [typed, folded]
    return needles.some((needle) => haystacks.some((hay) => hay.includes(needle)))
  })
}

/** Which filter group a check belongs to; facet counts ignore their own group (standard faceted search). */
type Group = 'base' | 'jobs' | 'interview' | 'score' | 'fit' | 'skills' | 'sources' | 'active' | 'roles' | 'cities' | 'resume'

/** Preset radios use [min, max). Any other min/max (the top bar) stays inclusive on both ends. */
function matchesExperience(years: number | null, expMin: string, expMax: string): boolean {
  const minRaw = expMin.trim()
  const maxRaw = expMax.trim()
  const min = minRaw === '' ? null : Number(minRaw)
  const max = maxRaw === '' ? null : Number(maxRaw)
  const hasMin = min !== null && Number.isFinite(min)
  const hasMax = max !== null && Number.isFinite(max)
  if (!hasMin && !hasMax) return true
  if (years === null) return false
  const preset = CANDIDATE_EXPERIENCE_PRESETS.some((p) => p.min === minRaw && p.max === maxRaw)
  if (hasMin && years < (min as number)) return false
  if (preset) {
    if (hasMax && years >= (max as number)) return false
  } else if (hasMax && years > (max as number)) {
    return false
  }
  return true
}

function passes(
  row: IndexedApplicant,
  f: ApplicantFilters,
  ctx: { query: BooleanExpr | null; saved: ReadonlySet<string>; now: number },
  skip?: Group,
): boolean {
  const a = row.applicant
  if (skip !== 'base') {
    if (f.location.trim() && !matchesTypedLocation(row, f.location)) return false
    if (!matchesExperience(row.experience, f.expMin, f.expMax)) return false
    if (f.integrityReviewOnly && !row.review) return false
    if (f.savedOnly && !ctx.saved.has(a.id)) return false
    if (f.shortlistedOnly && a.status !== 'Shortlisted') return false
    if (booleanMatchScore(row, ctx.query) === 0) return false
  }
  if (skip !== 'jobs' && f.jobs.length && !jobIdsOf(a).some((id) => f.jobs.includes(id))) return false
  if (skip !== 'interview' && f.interview.length && !f.interview.includes(row.interview)) return false
  if (skip !== 'score' && (f.scoreMin > 0 || f.scoreMax < 100)) {
    if (row.score === null || row.score < f.scoreMin || row.score > f.scoreMax) return false
  }
  if (skip !== 'score' && f.score.length) {
    const b = scoreBucketOf(row.score)
    if (!b || !f.score.includes(b)) return false
  }
  if (skip !== 'fit' && f.fit.length) {
    const b = fitBucketOf(row.fit)
    if (!b || !f.fit.includes(b)) return false
  }
  if (skip !== 'skills' && f.skills.length && !f.skills.every((s) => row.skillKeys.has(skillChipKey(s)))) return false
  if (skip !== 'roles' && f.roles.length) {
    const wanted = new Set(f.roles.map((r) => r.trim().toLowerCase()).filter(Boolean))
    if (!row.roleKey || !wanted.has(row.roleKey)) return false
  }
  if (skip !== 'cities' && f.cities.length && !f.cities.some((city) => candidateMatchesCity(row, city))) return false
  if (skip !== 'resume' && f.resume === 'yes' && !row.hasResume) return false
  if (skip !== 'resume' && f.resume === 'no' && row.hasResume) return false
  if (skip !== 'sources' && f.sources.length && !f.sources.includes(row.applicant.recordSource || '')) return false
  if (skip !== 'active' && f.activeWithin > 0 && daysSince(row.lastActive, ctx.now) > f.activeWithin) return false
  return true
}

export type FacetCount = { value: string; label: string; count: number }

export type ApplicantFacets = {
  jobs: FacetCount[]
  interview: FacetCount[]
  score: FacetCount[]
  fit: FacetCount[]
  skills: FacetCount[]
  roles: FacetCount[]
  cities: FacetCount[]
  resume: FacetCount[]
  /** Counts for the candidates Interview radio, with interview and score filters cleared. */
  interviewChoices: { interviewed: number; score80: number; score60: number; notInterviewed: number }
  sources: FacetCount[]
  active: FacetCount[]
  /** Counts for "Has proctoring flags", "Shortlisted" and "Saved for later". */
  lists: { review: number; shortlisted: number; saved: number }
}

export type ApplicantSearchResult = {
  rows: IndexedApplicant[]
  facets: ApplicantFacets
  terms: string[]
}

/**
 * The platform's top-candidature order (interview score, Role Skills Fit, …). A rank is per job, so ranks are only
 * compared between applicants of the same job; across jobs the same rule runs on the scores alone.
 */
function topOrder(x: EmployerApplicant, y: EmployerApplicant): number {
  if (x.jobId && x.jobId === y.jobId) return compareTopCandidature(x, y)
  return compareTopCandidature({ ...x, rank: null }, { ...y, rank: null })
}

function compareRows(sort: ApplicantSort, hasQuery: boolean, rel: Map<IndexedApplicant, number>) {
  const byRecent = (x: IndexedApplicant, y: IndexedApplicant) => y.lastActive.localeCompare(x.lastActive)
  return (x: IndexedApplicant, y: IndexedApplicant): number => {
    switch (sort) {
      case 'score':
        return (y.score ?? -1) - (x.score ?? -1) || topOrder(x.applicant, y.applicant) || byRecent(x, y)
      case 'fit':
        return (y.fit ?? -1) - (x.fit ?? -1) || (y.score ?? -1) - (x.score ?? -1) || byRecent(x, y)
      case 'recent':
        return byRecent(x, y)
      case 'experience':
        return (y.experience ?? -1) - (x.experience ?? -1) || byRecent(x, y)
      default:
        // Relevance: keyword strength first when searching, then the platform's own ranking order
        // (interview score, Role Skills Fit, rank), then the most recent.
        return (
          (hasQuery ? (rel.get(y) ?? 0) - (rel.get(x) ?? 0) : 0) ||
          topOrder(x.applicant, y.applicant) ||
          byRecent(x, y)
        )
    }
  }
}

const SCORE_LABELS: Record<ScoreBucket, string> = { '80+': '80 – 100', '60-79': '60 – 79', '40-59': '40 – 59', '<40': 'Below 40' }
const FIT_LABELS: Record<FitBucket, string> = { '80+': '80 – 100%', '60-79': '60 – 79%', '40-59': '40 – 59%', '<40': 'Below 40%' }

export function searchApplicants(
  rows: IndexedApplicant[],
  filters: ApplicantFilters,
  sort: ApplicantSort,
  opts: { saved?: ReadonlySet<string>; now?: number; jobTitles?: Record<string, string> } = {},
): ApplicantSearchResult {
  const query = parseBooleanQuery(filters.keywords)
  const ctx = { query, saved: opts.saved ?? new Set<string>(), now: opts.now ?? Date.now() }

  const matched = rows.filter((r) => passes(r, filters, ctx))
  const rel = new Map<IndexedApplicant, number>()
  const hasQuery = query !== null
  if (hasQuery) for (const r of matched) rel.set(r, booleanMatchScore(r, query))
  matched.sort(compareRows(sort, hasQuery, rel))

  // Facet counts: rows passing every filter except the facet's own group.
  const pool = (g: Group) => rows.filter((r) => passes(r, filters, ctx, g))
  const tally = <K extends string>(list: IndexedApplicant[], keyOf: (r: IndexedApplicant) => K | K[] | null) => {
    const m = new Map<K, number>()
    for (const r of list) {
      const k = keyOf(r)
      for (const key of Array.isArray(k) ? k : k === null ? [] : [k]) m.set(key, (m.get(key) ?? 0) + 1)
    }
    return m
  }

  const jobCounts = tally(pool('jobs'), (r) => jobIdsOf(r.applicant))
  const jobTitles: Record<string, string> = { ...(opts.jobTitles ?? {}) }
  for (const r of rows) if (r.applicant.jobId && !jobTitles[r.applicant.jobId]) jobTitles[r.applicant.jobId] = r.applicant.jobTitle
  const jobs = Array.from(new Set([...Object.keys(jobTitles), ...filters.jobs]))
    .filter(Boolean)
    .map((id) => ({ value: id, label: jobTitles[id] || 'Job', count: jobCounts.get(id) ?? 0 }))
    // A stable order: options must not jump around when a count changes.
    .sort((a, b) => a.label.localeCompare(b.label) || a.value.localeCompare(b.value))

  const ic = tally(pool('interview'), (r) => r.interview)
  const interview: FacetCount[] = [
    { value: 'completed', label: 'Interview completed', count: ic.get('completed') ?? 0 },
    { value: 'not_interviewed', label: 'Not interviewed yet', count: ic.get('not_interviewed') ?? 0 },
  ]

  const sc = tally(pool('score'), (r) => scoreBucketOf(r.score))
  const score = (Object.keys(SCORE_LABELS) as ScoreBucket[]).map((b) => ({ value: b, label: SCORE_LABELS[b], count: sc.get(b) ?? 0 }))

  const fc = tally(pool('fit'), (r) => fitBucketOf(r.fit))
  const fit = (Object.keys(FIT_LABELS) as FitBucket[]).map((b) => ({ value: b, label: FIT_LABELS[b], count: fc.get(b) ?? 0 }))

  // Skills: keep the first spelling seen for each skill.
  const skillPool = pool('skills')
  const skillNames = new Map<string, string>()
  for (const r of skillPool) for (const s of r.skills) if (!skillNames.has(skillChipKey(s))) skillNames.set(skillChipKey(s), s)
  const skc = tally(skillPool, (r) => Array.from(r.skillKeys))
  const skills = Array.from(skc.entries())
    .map(([key, count]) => ({ value: skillNames.get(key) || key, label: skillNames.get(key) || key, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
  for (const s of filters.skills) {
    if (!skills.some((x) => x.value.toLowerCase() === s.toLowerCase())) skills.unshift({ value: s, label: s, count: 0 })
  }

  const soc = tally(pool('sources'), (r) => r.applicant.recordSource || null)
  const sources = Array.from(soc.entries())
    .map(([value, count]) => ({ value, label: sourceLabel(value), count }))
    .sort((a, b) => b.count - a.count)

  const activePool = pool('active')
  const active = ([7, 15, 30, 90] as const).map((d) => ({
    value: String(d),
    label: `Last ${d} days`,
    count: activePool.filter((r) => daysSince(r.lastActive, ctx.now) <= d).length,
  }))

  // The three on/off filters: how many rows each would leave, with every other filter applied.
  const lists = {
    review: rows.filter((r) => r.review && passes(r, { ...filters, integrityReviewOnly: false }, ctx)).length,
    shortlisted: rows.filter(
      (r) => r.applicant.status === 'Shortlisted' && passes(r, { ...filters, shortlistedOnly: false }, ctx),
    ).length,
    saved: rows.filter((r) => ctx.saved.has(r.applicant.id) && passes(r, { ...filters, savedOnly: false }, ctx)).length,
  }

  const roleLabels = new Map<string, string>()
  for (const r of rows) {
    if (r.roleKey && !roleLabels.has(r.roleKey)) roleLabels.set(r.roleKey, r.roleLabel)
  }
  const rolePool = pool('roles')
  const roleCounts = tally(rolePool, (r) => (r.roleKey ? r.roleKey : null))
  const roles = Array.from(roleCounts.entries())
    .map(([value, count]) => ({ value, label: roleLabels.get(value) || value, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
  for (const role of filters.roles) {
    const key = role.trim().toLowerCase()
    if (!key || roles.some((x) => x.value === key)) continue
    roles.unshift({ value: key, label: roleLabels.get(key) || role.trim(), count: 0 })
  }

  const cityPool = pool('cities')
  const cityLabels = new Map<string, string>()
  const cityCounts = new Map<string, number>()
  for (const r of cityPool) {
    const label = r.locationLabel.trim()
    if (!label) continue
    const key = label.toLowerCase()
    if (!cityLabels.has(key)) cityLabels.set(key, label)
    cityCounts.set(key, (cityCounts.get(key) ?? 0) + 1)
  }
  const cities = Array.from(cityCounts.entries())
    .map(([key, count]) => ({ value: cityLabels.get(key) || key, label: cityLabels.get(key) || key, count }))
    .filter((c) => c.count > 0)
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
  for (const city of filters.cities) {
    const label = foldLocationLabel(city)
    const key = label.toLowerCase()
    if (!label || cities.some((c) => c.value.toLowerCase() === key)) continue
    cities.push({ value: label, label, count: 0 })
  }

  const resumePool = pool('resume')
  const resumeYes = resumePool.filter((r) => r.hasResume).length
  const resume: FacetCount[] = [
    { value: 'yes', label: 'Has a resume', count: resumeYes },
    { value: 'no', label: 'No resume yet', count: resumePool.length - resumeYes },
  ]

  const interviewPool = rows.filter((r) => passes(r, { ...filters, interview: [], score: [] }, ctx))
  const interviewChoices = {
    interviewed: interviewPool.filter((r) => r.interview === 'completed').length,
    score80: interviewPool.filter((r) => scoreBucketOf(r.score) === '80+').length,
    score60: interviewPool.filter((r) => {
      const bucket = scoreBucketOf(r.score)
      return bucket === '80+' || bucket === '60-79'
    }).length,
    notInterviewed: interviewPool.filter((r) => r.interview === 'not_interviewed').length,
  }

  return {
    rows: matched,
    facets: { jobs, interview, score, fit, skills, roles, cities, resume, interviewChoices, sources, active, lists },
    terms: booleanQueryTerms(query),
  }
}

/** Applied-filter chips: one per active value, each with the patch that removes it. */
const INTERVIEW_RADIO_LABEL: Record<Exclude<InterviewRadio, 'any'>, string> = {
  interviewed: 'Interviewed',
  '80': 'Score 80 and above',
  '60': 'Score 60 and above',
  not: 'Not interviewed yet',
}

export function activeFilterChips(
  f: ApplicantFilters,
  labels: { jobs?: Record<string, string>; roles?: Record<string, string> } = {},
): { key: string; label: string; clear: Partial<ApplicantFilters> }[] {
  const chips: { key: string; label: string; clear: Partial<ApplicantFilters> }[] = []
  if (f.keywords.trim()) chips.push({ key: 'kw', label: `Keywords: ${f.keywords.trim()}`, clear: { keywords: '' } })
  if (f.location.trim()) chips.push({ key: 'loc', label: `Location: ${f.location.trim()}`, clear: { location: '' } })
  if (f.expMin.trim() || f.expMax.trim()) {
    const label = f.expMin && f.expMax ? `${f.expMin}–${f.expMax} yrs` : f.expMin ? `${f.expMin}+ yrs` : `Up to ${f.expMax} yrs`
    chips.push({ key: 'exp', label: `Experience: ${label}`, clear: { expMin: '', expMax: '' } })
  }
  for (const id of f.jobs) chips.push({ key: `job-${id}`, label: labels.jobs?.[id] || 'Job', clear: { jobs: f.jobs.filter((j) => j !== id) } })
  if (f.scoreMin > 0 || f.scoreMax < 100) {
    chips.push({
      key: 'score-range',
      label: `Score ${f.scoreMin}–${f.scoreMax}`,
      clear: { scoreMin: 0, scoreMax: 100 },
    })
  }
  const interviewChoice = interviewRadioOf(f)
  if (interviewChoice && interviewChoice !== 'any') {
    chips.push({ key: 'iv', label: INTERVIEW_RADIO_LABEL[interviewChoice], clear: { interview: [], score: [] } })
  } else if (interviewChoice === null) {
    for (const s of f.interview) {
      chips.push({ key: `iv-${s}`, label: s === 'completed' ? 'Interview completed' : 'Not interviewed', clear: { interview: f.interview.filter((x) => x !== s) } })
    }
    for (const b of f.score) chips.push({ key: `sc-${b}`, label: `Score ${SCORE_LABELS[b]}`, clear: { score: f.score.filter((x) => x !== b) } })
  }
  for (const b of f.fit) chips.push({ key: `fit-${b}`, label: `Skills fit ${FIT_LABELS[b]}`, clear: { fit: f.fit.filter((x) => x !== b) } })
  for (const s of f.skills) chips.push({ key: `sk-${s}`, label: s, clear: { skills: f.skills.filter((x) => x !== s) } })
  for (const role of f.roles) {
    const key = role.trim().toLowerCase()
    if (!key) continue
    chips.push({
      key: `role-${key}`,
      label: labels.roles?.[key] || labels.roles?.[role] || role.trim(),
      clear: { roles: f.roles.filter((r) => r.trim().toLowerCase() !== key) },
    })
  }
  for (const city of f.cities) {
    chips.push({ key: `city-${city}`, label: city, clear: { cities: f.cities.filter((c) => c !== city) } })
  }
  if (f.resume === 'yes') chips.push({ key: 'cv', label: 'Has a resume', clear: { resume: '' } })
  if (f.resume === 'no') chips.push({ key: 'cv', label: 'No resume yet', clear: { resume: '' } })
  for (const s of f.sources) chips.push({ key: `src-${s}`, label: sourceLabel(s), clear: { sources: f.sources.filter((x) => x !== s) } })
  if (f.activeWithin) chips.push({ key: 'active', label: `Active in ${f.activeWithin} days`, clear: { activeWithin: 0 } })
  if (f.integrityReviewOnly) chips.push({ key: 'review', label: 'Needs integrity review', clear: { integrityReviewOnly: false } })
  if (f.shortlistedOnly) chips.push({ key: 'short', label: 'Shortlisted', clear: { shortlistedOnly: false } })
  return chips
}

/** "Showing 1–20 of 134 applicants" (or candidates, on the resume database). */
export function resultRangeLabel(
  page: number,
  pageSize: number,
  total: number,
  noun: 'applicant' | 'candidate' = 'applicant',
): string {
  const plural = `${noun}s`
  if (total === 0) return `No ${plural} found`
  const from = (page - 1) * pageSize + 1
  const to = Math.min(total, page * pageSize)
  return `Showing ${from}–${to} of ${total} ${total === 1 ? noun : plural}`
}

/** "Immediate" is an immediate joiner; "15 days" is a notice period. Empty when the candidate has not said. */
export function availabilityLabel(noticePeriod: string | undefined): string {
  const value = String(noticePeriod || '').replace(/\s+/g, ' ').trim()
  if (!value) return ''
  if (/^immediate(?:\s+joiner)?$/i.test(value)) return 'Immediate joiner'
  if (/notice/i.test(value)) return value
  if (/\b(?:day|days|week|weeks|month|months)\b/i.test(value)) return `${value} notice`
  return value
}

export function relativeActive(iso: string, now: number): string {
  const t = new Date(iso).getTime()
  if (!iso || Number.isNaN(t)) return ''
  const days = Math.floor((now - t) / 86_400_000)
  if (days <= 0) return 'Active today'
  if (days === 1) return 'Active yesterday'
  if (days < 30) return `Active ${days} days ago`
  return `Active ${new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}`
}

/** A line of the resume around the first searched keyword ("…led the React migration…"). */
export function keywordSnippet(text: string | undefined, terms: string[], radius = 70): string {
  if (!text || !terms.length) return ''
  const lower = text.toLowerCase()
  let at = -1
  for (const t of terms) {
    const i = lower.indexOf(t)
    if (i !== -1 && (at === -1 || i < at)) at = i
  }
  if (at === -1) return ''
  // Stay on the line that has the keyword: a window across lines glued headings ("EXPERIENCE Data Engineer…") to text.
  const lineStart = text.lastIndexOf('\n', at - 1) + 1
  const nl = text.indexOf('\n', at)
  const lineEnd = nl === -1 ? text.length : nl
  let start = Math.max(lineStart, at - radius)
  let end = Math.min(lineEnd, at + radius)
  // Whole words only: move the cut points to the nearest spaces.
  if (start > lineStart) {
    const space = text.slice(start, at).search(/\s/)
    if (space !== -1) start += space + 1
  }
  if (end < lineEnd) {
    const tail = text.slice(at, end)
    const space = Math.max(tail.lastIndexOf(' '), tail.lastIndexOf('\n'))
    if (space > 0) end = at + space
  }
  const body = text.slice(start, end).replace(BULLET, '').replace(/\s+/g, ' ').trim()
  return `${start > lineStart ? '…' : ''}${body}${end < lineEnd ? '…' : ''}`
}

/** "6 yrs", "1 yr", "<1 yr"; the raw text when it has no number; "" when unknown. */
export function formatExperience(raw: string | undefined): string {
  const text = String(raw ?? '').trim()
  if (!text) return ''
  const n = experienceYearsOf({ experienceYears: text })
  if (n === null) return text
  if (n < 1) return '<1 yr'
  const plus = /\+/.test(text) ? '+' : ''
  return `${Number.isInteger(n) ? n : n.toFixed(1)}${plus} ${n === 1 && !plus ? 'yr' : 'yrs'}`
}

/** The row's experience label: the application's own value, else what the resume states. */
export function experienceLabel(row: Pick<IndexedApplicant, 'applicant' | 'experience'>): string {
  // "9 yrs" worked out from the resume beats the band's lower bound ("8 – 12 Years" -> "8 yrs").
  const precise = yearsWithinBand(row.applicant.experienceYears, row.applicant.resumeText)
  if (precise !== null) return formatExperience(`${precise}`)
  return formatExperience(row.applicant.experienceYears || (row.experience !== null ? `${row.experience}` : ''))
}

/* ─────────────────────────── URL state ─────────────────────────── */

/** Drawer tabs, in order: the profile is the landing tab. */
export type PanelTabKey = 'profile' | 'resume' | 'report' | 'details'

/** A `tab=` value from the address bar. Old links: `contact` (now a section of Profile) opens Profile. */
export function panelTabFromParam(value: string | null): PanelTabKey {
  return value === 'resume' || value === 'report' || value === 'details' ? value : 'profile'
}

/** Everything that defines the view, as kept in the address bar (reload / share / back-forward reproduce it). */
export type ApplicantsUrlState = {
  filters: ApplicantFilters
  sort: ApplicantSort
  page: number
  applicant: string | null
  tab: PanelTabKey
}

function clampScore(value: string | null, fallback: number): number {
  if (value === null || value.trim() === '') return fallback
  const n = Math.round(Number(value))
  if (!Number.isFinite(n)) return fallback
  return Math.min(100, Math.max(0, n))
}

/** `smin` / `smax` from the address bar. A reversed pair is swapped so the low end stays on the left. */
export function readScoreRange(params: URLSearchParams): { scoreMin: number; scoreMax: number } {
  let scoreMin = clampScore(params.get('smin'), 0)
  let scoreMax = clampScore(params.get('smax'), 100)
  if (scoreMin > scoreMax) [scoreMin, scoreMax] = [scoreMax, scoreMin]
  return { scoreMin, scoreMax }
}

const SORTS: ApplicantSort[] = ['relevance', 'score', 'fit', 'recent', 'experience']
const SCORE_BUCKETS: ScoreBucket[] = ['80+', '60-79', '40-59', '<40']
const FIT_BUCKETS: FitBucket[] = ['80+', '60-79', '40-59', '<40']
const ACTIVE_WINDOWS: ActiveWithin[] = [0, 7, 15, 30, 90]

export function readApplicantsUrl(params: URLSearchParams): ApplicantsUrlState {
  const all = (k: string) => params.getAll(k).filter(Boolean)
  const num = (k: string) => {
    const v = params.get(k) ?? ''
    return v !== '' && Number.isFinite(Number(v)) ? v : ''
  }
  // ?jobId= is the address the application alerts link to.
  const jobs = Array.from(new Set([...all('job'), ...all('jobId')]))
  const sort = params.get('sort') as ApplicantSort
  const active = Number(params.get('active') || 0) as ActiveWithin
  const page = Math.max(1, Math.floor(Number(params.get('page') || 1)) || 1)
  return {
    filters: {
      keywords: params.get('q') ?? '',
      location: params.get('loc') ?? '',
      expMin: num('emin'),
      expMax: num('emax'),
      jobs,
      interview: all('iv').filter((v): v is InterviewStatus => v === 'completed' || v === 'not_interviewed'),
      score: all('score').filter((v): v is ScoreBucket => SCORE_BUCKETS.includes(v as ScoreBucket)),
      ...readScoreRange(params),
      fit: all('fit').filter((v): v is FitBucket => FIT_BUCKETS.includes(v as FitBucket)),
      skills: all('skill'),
      roles: Array.from(new Set(all('role').map((r) => r.trim().toLowerCase()).filter(Boolean))),
      cities: canonicalCities(all('city')),
      resume: params.get('cv') === 'yes' || params.get('cv') === 'no' ? (params.get('cv') as ResumeFilter) : '',
      sources: all('src'),
      activeWithin: ACTIVE_WINDOWS.includes(active) ? active : 0,
      integrityReviewOnly: params.get('review') === '1',
      savedOnly: params.get('saved') === '1',
      shortlistedOnly: params.get('short') === '1',
    },
    sort: SORTS.includes(sort) ? sort : 'relevance',
    page,
    applicant: params.get('applicant') || null,
    tab: panelTabFromParam(params.get('tab')),
  }
}

/** Only non-default values are written, so a clean view has a clean address. Unknown params are dropped. */
export function writeApplicantsUrl(state: ApplicantsUrlState): URLSearchParams {
  const p = new URLSearchParams()
  const f = state.filters
  if (f.keywords.trim()) p.set('q', f.keywords)
  if (f.location.trim()) p.set('loc', f.location)
  if (f.expMin !== '') p.set('emin', f.expMin)
  if (f.expMax !== '') p.set('emax', f.expMax)
  f.jobs.forEach((v) => p.append('job', v))
  f.interview.forEach((v) => p.append('iv', v))
  f.score.forEach((v) => p.append('score', v))
  if (f.scoreMin > 0) p.set('smin', String(f.scoreMin))
  if (f.scoreMax < 100) p.set('smax', String(f.scoreMax))
  f.fit.forEach((v) => p.append('fit', v))
  f.skills.forEach((v) => p.append('skill', v))
  f.roles.forEach((v) => p.append('role', v))
  f.cities.forEach((v) => p.append('city', v))
  if (f.resume === 'yes' || f.resume === 'no') p.set('cv', f.resume)
  f.sources.forEach((v) => p.append('src', v))
  if (f.activeWithin) p.set('active', String(f.activeWithin))
  if (f.integrityReviewOnly) p.set('review', '1')
  if (f.savedOnly) p.set('saved', '1')
  if (f.shortlistedOnly) p.set('short', '1')
  if (state.sort !== 'relevance') p.set('sort', state.sort)
  if (state.page > 1) p.set('page', String(state.page))
  if (state.applicant) {
    p.set('applicant', state.applicant)
    if (state.tab !== 'profile') p.set('tab', state.tab)
  }
  return p
}

/* ─────────────────────────── CSV export ─────────────────────────── */

function csvCell(value: unknown): string {
  let text = String(value ?? '')
  // Spreadsheet formula injection: a leading = + - @ is made literal.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/** The rows as CSV. Contact columns carry what the API returned. */
export function applicantsToCsv(rows: IndexedApplicant[]): string {
  const header = [
    'Name',
    'Title',
    'Experience',
    'Applied for',
    'Source',
    'Interview score',
    'Rank',
    'Skills fit',
    'Proctoring flags',
    'Status',
    'Key skills',
    'Email',
    'Phone',
    'Last active',
  ]
  const lines = rows.map((r) => {
    const a = r.applicant
    const visible = Boolean(a.candidateEmail)
    return [
      a.candidateName,
      a.role || '',
      experienceLabel(r),
      a.jobTitle || '',
      sourceLabel(a.recordSource),
      r.score ?? '',
      typeof a.rank === 'number' ? a.rank : '',
      r.fit !== null ? Math.round(r.fit) : '',
      r.interview === 'completed' ? r.flags : '',
      a.status,
      r.skills.join('; '),
      visible ? a.candidateEmail : '',
      visible ? formatPhoneForDisplay(a.candidatePhone) : '',
      r.lastActive ? r.lastActive.slice(0, 10) : '',
    ]
      .map(csvCell)
      .join(',')
  })
  return [header.join(','), ...lines].join('\r\n')
}
