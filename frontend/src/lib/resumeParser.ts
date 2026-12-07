import {
  LOCATION_OPTIONS,
  SKILL_OPTIONS,
  createEmptyMetric,
  type ProfileFormData,
  type WorkExperience,
  type Certification,
  type PerformanceMetric,
} from '../data/wizard'
import { apiFetch } from './api'
import { ensureApiSession } from './apiSession'
import { clientLlmAllowed } from './clientLlm'
import { computeExperience, latestJob, monthsToLabel } from './resumeExperience'
import { extractNameFromText, looksLikePersonName, normalizePersonName, pickRole } from './resumeName'
import { resumeNameOf } from './candidateName'
import { deriveCompanyTitle, deriveHighestEducation } from './profileDefaults'
import type { EducationEntry } from './store'

export { extractNameFromText }

/** pdfjs-dist and its worker are large: load them only when a PDF is actually read. */
async function loadPdfJs() {
  const [pdfjs, worker] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ])
  if (pdfjs.GlobalWorkerOptions.workerSrc !== worker.default) {
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default
  }
  return pdfjs
}

const CLIENT_GEMINI_MODEL =
  import.meta.env.VITE_PRIMARY_MODEL || 'gemini-3.5-flash-lite'

export type ResumeExtract = Partial<
  Pick<
    ProfileFormData,
    | 'whoAreYou'
    | 'whatDrivesYou'
    | 'keyStrengths'
    | 'currentRole'
    | 'totalExperience'
    | 'currentLocation'
    | 'skills'
    | 'experienceSummary'
    | 'workExperiences'
    | 'achievements'
    | 'metrics'
    | 'certifications'
  >
> & {
  fullName?: string
  /** Full extracted text used by Ava for resume-accurate questions. */
  resumeText?: string
  /** Degrees on the resume (degree, institution, years). */
  education?: EducationEntry[]
  /** Months of work the job dates show; the band in totalExperience is only a range ("8 – 12 Years"). */
  experienceMonths?: number
  email?: string
  phone?: string
  /** Content hash from /api/resume/parse so replace can reuse that parse. */
  fileHash?: string
  /**
   * "rules" is a deterministic server extract, not a model profile.
   * "llm" and "cache" are model extracts (a cache hit is a previous model extract).
   */
  parseSource?: 'rules' | 'llm' | 'cache' | string
}

/** Maps parsed resume fields into onboarding profile shape (shared by upload + wizard). */
export function resumeExtractToProfilePatch(
  extract: ResumeExtract,
): Partial<ProfileFormData> {
  const patch: Partial<ProfileFormData> = {}
  // The candidate's name always comes from the resume that was just read ("KAVYA IYER" -> "Kavya Iyer"), so an older
  // resume's name or the signup name cannot stick. Cleared when this resume has no readable name.
  const resumeFullName = extract.resumeText
    ? resumeNameOf({ resumeFullName: extract.fullName, resumeText: extract.resumeText })
    : normalizePersonName(extract.fullName)
  if (extract.fullName || extract.resumeText) Object.assign(patch, { resumeFullName })
  if (resumeFullName) {
    Object.assign(patch, { name: resumeFullName, fullName: resumeFullName })
  }
  if (extract.whoAreYou) patch.whoAreYou = extract.whoAreYou
  if (extract.keyStrengths) patch.keyStrengths = extract.keyStrengths
  if (extract.currentRole) patch.currentRole = extract.currentRole
  if (extract.totalExperience) patch.totalExperience = extract.totalExperience
  if (extract.currentLocation) patch.currentLocation = extract.currentLocation
  if (extract.skills?.length) patch.skills = extract.skills
  if (extract.experienceSummary) patch.experienceSummary = extract.experienceSummary
  if (extract.workExperiences?.length) {
    patch.workExperiences = extract.workExperiences.map((exp) => ({
      ...exp,
      fromResume: true,
    }))
    patch.noPriorWorkExperience = false
  } else if (extract.totalExperience) {
    // Fresher (no real job on the resume) -> "no prior work experience"; anyone with experience -> not.
    patch.noPriorWorkExperience = /fresher/i.test(extract.totalExperience)
  }
  if (extract.achievements?.length) patch.achievements = extract.achievements
  if (extract.metrics !== undefined) {
    patch.metrics = extract.metrics.length ? extract.metrics : [createEmptyMetric()]
  }
  if (extract.certifications?.length) {
    patch.certifications = extract.certifications.map((cert) => ({
      ...cert,
      fromResume: true,
    }))
  }
  if (extract.resumeText) patch.resumeText = extract.resumeText
  if (extract.resumeText) {
    // A new resume replaces the old one's degrees and months (an empty value clears them).
    Object.assign(patch, { education: extract.education ?? [], experienceMonths: extract.experienceMonths ?? 0 })
  }
  // Filled when the resume has them. Callers that already have a value only apply these when the field is empty.
  const companyTitle = deriveCompanyTitle(extract.workExperiences)
  const highestEducation = deriveHighestEducation(extract.education)
  if (companyTitle) Object.assign(patch, { currentCompanyTitle: companyTitle })
  if (highestEducation) Object.assign(patch, { highestEducation })
  if (extract.phone?.trim()) Object.assign(patch, { contactPhone: extract.phone.trim() })
  return patch
}

/** A text fragment as returned by pdf.js `getTextContent()`. */
export type PdfTextItem = {
  str?: string
  /** [scaleX, skewY, skewX, scaleY, x, y] */
  transform?: number[]
  width?: number
  hasEOL?: boolean
}

type PdfPart = { x: number; w: number; str: string }

/** Join the fragments of one visual line, adding a space only where there is a real gap. */
function joinPdfParts(parts: PdfPart[]): string {
  const ordered = [...parts].sort((p, q) => p.x - q.x)
  let line = ''
  let prevEnd = Number.NEGATIVE_INFINITY
  for (const part of ordered) {
    const gap = part.x - prevEnd
    const needsSpace = line !== '' && gap > 1.2 && !/\s$/.test(line) && !/^[\s,.;:)\]!?%]/.test(part.str)
    line += (needsSpace ? ' ' : '') + part.str
    prevEnd = part.x + part.w
  }
  return line.replace(/\s+/g, ' ').trim()
}

const COLUMN_GAP_PT = 24 // a gap this wide inside one line is a gutter between columns, not a word space

/**
 * Where two columns are separated by a gutter, return the x position where the right column starts; otherwise null.
 *
 * The right column starts at about the same x on every line, while the left column ends wherever its text ends, so
 * the votes are cast on the START of the right-hand fragment. A one-off wide gap (a right-aligned date) lands on a
 * different x each time and never wins. Real content is required on both sides.
 */
const DATE_ONLY = /^[\s\d\-–—/.,()[\]]*(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*|present|current|till\s+date|to\s+date|\d{4}|\d{1,2}\/\d{4})(?:[\s\d\-–—/.,()[\]]|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*|present|current|till\s+date|to\s+date)*$/i

/**
 * The right edge of the widest vertical gap with text on both sides.
 * A date sitting just left of a job title does not open a gap this wide, so it stays with the title.
 * A column of right-aligned dates is rejected: that gap is alignment, not a sidebar.
 */
function findEmptyBandBoundary(rows: { y: number; parts: PdfPart[] }[]): number | null {
  const parts = rows.flatMap((row) => row.parts).filter((part) => part.str.trim() && part.w > 0)
  if (parts.length < 8) return null
  const rightEdge = Math.max(...parts.map((part) => part.x + part.w))
  const bins = new Array(Math.ceil(rightEdge) + 2).fill(0)
  for (const part of parts) {
    const start = Math.max(0, Math.floor(part.x))
    const end = Math.min(bins.length - 1, Math.floor(part.x + part.w))
    for (let i = start; i <= end; i += 1) bins[i] += 1
  }
  const bands: { start: number; end: number }[] = []
  let run: number | null = null
  for (let i = 0; i < bins.length; i += 1) {
    const empty = bins[i] <= 1
    if (empty && run === null) run = i
    else if (!empty && run !== null) {
      const gapStart = run
      if (i - gapStart >= COLUMN_GAP_PT && gapStart > 8) {
        const leftN = parts.filter((part) => part.x + part.w <= gapStart).length
        const rightN = parts.filter((part) => part.x >= i).length
        if (leftN >= 6 && rightN >= 6) bands.push({ start: run, end: i })
      }
      run = null
    }
  }
  bands.sort((a, b) => b.end - b.start - (a.end - a.start))
  for (const band of bands) {
    const rightLines = rows
      .map((row) => [...row.parts].filter((part) => part.x >= band.end).sort((a, b) => a.x - b.x)[0]?.str.trim() || '')
      .filter(Boolean)
    const dateLike = rightLines.filter((line) => DATE_ONLY.test(line)).length
    if (rightLines.length >= 4 && dateLike < rightLines.length * 0.6) return band.end
  }
  return null
}

function findColumnBoundary(rows: { y: number; parts: PdfPart[] }[]): number | null {
  const band = findEmptyBandBoundary(rows)
  if (band !== null) return band
  const BUCKET = 12
  const votes = new Map<number, { x: number; str: string }[]>()
  let multiPartRows = 0
  for (const row of rows) {
    const parts = [...row.parts].sort((p, q) => p.x - q.x)
    if (parts.length < 2) continue
    multiPartRows += 1
    const seen = new Set<number>()
    for (let i = 1; i < parts.length; i += 1) {
      const gap = parts[i].x - (parts[i - 1].x + parts[i - 1].w)
      if (gap >= COLUMN_GAP_PT) {
        const bucket = Math.round(parts[i].x / BUCKET)
        if (!seen.has(bucket)) {
          seen.add(bucket)
          votes.set(bucket, [...(votes.get(bucket) ?? []), { x: parts[i].x, str: parts[i].str }])
        }
      }
    }
  }
  let bestStarts: { x: number; str: string }[] = []
  for (const [bucket, starts] of votes) {
    // neighbouring buckets describe the same column edge
    const group = [...starts, ...(votes.get(bucket - 1) ?? []), ...(votes.get(bucket + 1) ?? [])]
    if (group.length > bestStarts.length) bestStarts = group
  }
  if (bestStarts.length < 4 || bestStarts.length < multiPartRows * 0.5) return null
  // A column of right-aligned dates ("Jan 2021 - Present") is not a second column: the right side must be real text.
  const dateLike = bestStarts.filter((s) => DATE_ONLY.test(s.str.trim())).length
  if (dateLike >= bestStarts.length * 0.6) return null
  const boundary = Math.min(...bestStarts.map((s) => s.x)) - 6
  const leftRows = rows.filter((r) => r.parts.some((p) => p.x + p.w <= boundary)).length
  const rightRows = rows.filter((r) => r.parts.some((p) => p.x >= boundary)).length
  return leftRows >= 4 && rightRows >= 4 ? boundary : null
}

/**
 * Rebuild the visual lines of a PDF page from its text fragments.
 *
 * pdf.js returns loose fragments ("Python", ",", " with hands-on"...). Joining them all with a space (as this code
 * used to) turns a whole page into ONE line, which breaks name, role, dates, skills and certification parsing.
 * Instead, fragments are grouped by their vertical position (same baseline = same line), ordered left to right, and
 * a space is added only where there is a real gap between two fragments.
 *
 * Two-column layouts (a sidebar next to the experience) are read one column at a time, so the left and right
 * columns are never glued into the same line.
 */
export function pdfItemsToLines(items: PdfTextItem[]): string[] {
  const rows: { y: number; parts: PdfPart[] }[] = []
  const TOLERANCE = 2.5 // points; superscripts and mixed fonts sit within this of the baseline

  for (const item of items) {
    const str = item.str ?? ''
    if (!str) continue
    const x = item.transform?.[4] ?? 0
    const y = item.transform?.[5] ?? 0
    const w = item.width ?? 0
    const row = rows.find((r) => Math.abs(r.y - y) <= TOLERANCE)
    if (row) row.parts.push({ x, w, str })
    else rows.push({ y, parts: [{ x, w, str }] })
  }

  rows.sort((a, b) => b.y - a.y) // PDF y grows upwards: top of the page first
  const boundary = findColumnBoundary(rows)
  const lines: string[] = []

  if (boundary === null) {
    for (const row of rows) {
      const clean = joinPdfParts(row.parts)
      if (clean) lines.push(clean)
    }
    return lines
  }

  // Two columns: full-width lines (title, summary) split the page into bands; inside a band, left column first.
  let left: string[] = []
  let right: string[] = []
  const flush = () => {
    lines.push(...left, ...right)
    left = []
    right = []
  }
  for (const row of rows) {
    const crossesGutter = row.parts.some((p) => p.x < boundary - 4 && p.x + p.w > boundary + 8)
    if (crossesGutter) {
      flush()
      const clean = joinPdfParts(row.parts)
      if (clean) lines.push(clean)
      continue
    }
    const leftText = joinPdfParts(row.parts.filter((p) => p.x < boundary))
    const rightText = joinPdfParts(row.parts.filter((p) => p.x >= boundary))
    if (leftText) left.push(leftText)
    if (rightText) right.push(rightText)
  }
  flush()
  return lines
}

/** The server re-reads the file when client text is shorter than this. Do not invent text to clear it. */
const SERVER_OWNS_PDF_TEXT_BELOW = 40

async function fileBytesBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  let binary = ''
  const size = 0x8000
  for (let i = 0; i < bytes.length; i += size) {
    binary += String.fromCharCode(...bytes.subarray(i, i + size))
  }
  return btoa(binary)
}

/**
 * pdf.js text, even when it is only a few characters. A short result is still returned: scanned and
 * Flate-compressed PDFs are read on the server from the original bytes. Never scan the PDF source for
 * parenthesized strings — that path turns compressed streams into garbage.
 */
async function extractPdfText(file: File): Promise<string> {
  const data = new Uint8Array(await file.arrayBuffer())
  try {
    const { getDocument } = await loadPdfJs()
    const pdf = await getDocument({ data }).promise
    const chunks: string[] = []
    for (let page = 1; page <= pdf.numPages; page += 1) {
      const content = await (await pdf.getPage(page)).getTextContent()
      const lines = pdfItemsToLines(content.items as PdfTextItem[])
      if (lines.length) chunks.push(lines.join('\n'))
    }
    return chunks.join('\n')
  } catch (err) {
    console.warn('[ResumeParser] pdfjs-dist parse error:', err)
    return ''
  }
}

/** When pdf.js (or another local read) is under 40 characters, keep the server's resume text. */
function textForExtract(localText: string, serverText: string): string {
  if (localText.trim().length >= SERVER_OWNS_PDF_TEXT_BELOW) return localText
  return serverText.trim().length > localText.trim().length ? serverText : localText
}

async function extractDocxText(file: File): Promise<string> {
  try {
    const mammoth = (await import('mammoth')).default
    const result = await mammoth.extractRawText({
      arrayBuffer: await file.arrayBuffer(),
    })
    if (result.value?.trim()) return result.value
  } catch (err) {
    console.warn('[ResumeParser] mammoth DOCX extraction warning:', err)
  }
  return await file.text()
}

export async function extractResumeText(file: File): Promise<string> {
  const ext = file.name.split('.').pop()?.toLowerCase()
  if (file.type === 'application/pdf' || ext === 'pdf') {
    return extractPdfText(file)
  }
  if (
    file.type ===
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    ext === 'docx'
  ) {
    return extractDocxText(file)
  }
  if (
    file.type.startsWith('text/') ||
    ext === 'txt' ||
    ext === 'text' ||
    ext === 'md' ||
    ext === 'rtf' ||
    ext === 'json'
  ) {
    return await file.text()
  }
  if (file.type === 'application/msword' || ext === 'doc') {
    try {
      const txt = await file.text()
      if (txt.replace(/[^\x20-\x7E\n]/g, '').trim().length > 60) {
        return txt.replace(/[^\x20-\x7E\n]/g, ' ')
      }
    } catch {}
    throw new Error('Legacy .doc files can’t be reliably parsed in-browser. Please save as PDF, DOCX, or TXT.')
  }
  if (file.type.startsWith('image/') || ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'tif', 'tiff', 'heic'].includes(ext || '')) {
    throw new Error('This looks like a picture of a resume. Upload the PDF or DOCX version so the text can be read exactly.')
  }
  // Try plain text extraction for any other format
  try {
    const fallbackText = await file.text()
    if (fallbackText && fallbackText.trim().length > 30) return fallbackText
  } catch {}
  throw new Error(`Unsupported file type (.${ext || 'unknown'}). Please upload a PDF, DOCX, or TXT file.`)
}

/**
 * Lines a PDF repeats on every page — "Page 2 of 2", "Priya Rao - Resume", a bare page number — are not resume
 * content and must not become a job title or company.
 */
function stripPageNoise(lines: string[], fullName: string): string[] {
  const name = fullName.trim().toLowerCase()
  return lines.filter((line, index) => {
    const l = line.trim()
    if (/^(?:page\s*)?\d{1,3}\s*(?:of|\/)\s*\d{1,3}$/i.test(l)) return false
    if (/^[-–—\s]*\d{1,3}[-–—\s]*$/.test(l) && l.length <= 6) return false
    if (/^(?:resume|curriculum vitae|cv|confidential)$/i.test(l) && index > 0) return false
    if (name && index > 0 && l.toLowerCase().startsWith(name) && /^(?:[-–—|:,\s]+)(?:resume|cv|curriculum vitae|page\b.*)$/i.test(l.slice(name.length))) return false
    return true
  })
}

function cleanLines(text: string): string[] {
  return text
    .replace(/\r/g, '\n')
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
}

const DEFAULT_SECTION_STOPS = [
  'experience',
  'work experience',
  'employment',
  'education',
  'skills',
  'projects',
  'certifications?',
  'achievements?',
  'awards?',
  'summary',
  'profile',
  'objective',
  'contact',
]

/** Experience sections must not stop at bare "experience" (truncates real job blocks). */
const EXPERIENCE_SECTION_LABELS = [
  'work experience',
  'professional experience',
  'employment history',
  'employment details',
  'work history',
  'relevant experience',
  'industry experience',
  'career history',
  'internship experience',
  'internships?',
  'employment',
  'experience',
]

const EXPERIENCE_SECTION_STOPS = [
  'work experience',
  'professional experience',
  'employment history',
  'employment details',
  'education',
  'academic background',
  'skills',
  'technical skills',
  'core competencies',
  'projects',
  'certifications?',
  'certificates?',
  'achievements?',
  'key achievements?',
  'awards?',
  'summary',
  'profile',
  'objective',
  'contact',
  'references',
  'declaration',
  'major projects?',
  'key projects?',
  'selected projects?',
  'academic projects?',
  'personal projects?',
  'project details',
  'academic qualifications?',
  'personal details',
  'technology matrix',
  'leadership',
  'extra[-\\s]?curricular',
  'volunteer',
]

/**
 * PDF extraction sometimes glues a section title onto the previous word ("...teamsSkills").
 * Only break before a known section heading — never split camelCase generally, which used to
 * turn "TypeScript" into "Type Script" and "PostgreSQL" into "Postgre SQL".
 */
const GLUED_SECTION_RE =
  /([a-z0-9.,)])(Experience|Education|Skills|Projects?|Summary|Certifications?|Achievements?|Objective|Languages|Awards|References)\b/g

/** PDF fonts emit private-use glyphs for bullets (Wingdings/Symbol) and ligatures as single characters. */
const chars = (...codes: number[]) => String.fromCharCode(...codes)
const INVISIBLE_RE = new RegExp(`[${chars(0xad, 0x200b, 0x200c, 0x200d, 0x2060, 0xfeff)}]`, 'g')
const PRIVATE_BULLET_RE = new RegExp(`[${chars(0xf0b7, 0xf0a7, 0xf0d8, 0xf076, 0xf0fc, 0xf02d, 0xf0a8, 0xf09f)}]`, 'g')
const LEADING_BULLET_RE = new RegExp(
  `^[ \t]*[${chars(0x25cf, 0x25cb, 0x25e6, 0x25aa, 0x25ab, 0x25a0, 0x25a1, 0x25c6, 0x25c7, 0x27a2, 0x27a4, 0x25ba, 0x25b6, 0x25b8, 0x2023, 0x2043, 0x2219, 0xb7, 0x2713, 0x2714, 0x2794, 0x2192)}][ \t]*`,
  'gm',
)
const LIGATURES: [number, string][] = [[0xfb00, 'ff'], [0xfb01, 'fi'], [0xfb02, 'fl'], [0xfb03, 'ffi'], [0xfb04, 'ffl']]

function normalizeGlyphs(text: string): string {
  let out = text.replace(INVISIBLE_RE, '').replace(PRIVATE_BULLET_RE, chars(0x2022)).replace(LEADING_BULLET_RE, chars(0x2022) + ' ')
  for (const [code, plain] of LIGATURES) out = out.split(chars(code)).join(plain)
  // A PDF with a broken font map turns dashes and bullets into U+FFFD ("Staff Nurse ? ICU", "3?4", "? Own the ...").
  out = out
    .replace(new RegExp(`^[ \\t]*${chars(0xfffd)}[ \\t]+`, 'gm'), chars(0x2022) + ' ')
    .replace(new RegExp(`(\\S) ${chars(0xfffd)} (?=\\S)`, 'g'), '$1 – ')
    .replace(new RegExp(`(\\d)${chars(0xfffd)}(?=\\d)`, 'g'), '$1–')
  return out
    .replace(new RegExp(`[${chars(0x2010, 0x2011, 0x2012)}]`, 'g'), '-')
    .replace(new RegExp(`[${chars(0x2018, 0x2019)}]`, 'g'), "'")
    .replace(new RegExp(`[${chars(0x201c, 0x201d)}]`, 'g'), '"')
}

/** "devel-<newline>opment" -> "development": a word hyphenated across a line wrap. */
function joinHyphenatedWraps(text: string): string {
  return text.replace(/([a-z]{2,})-\n([a-z]{2,})/g, '$1$2')
}

function normalizeResumeText(text: string): string {
  return joinHyphenatedWraps(normalizeGlyphs(text))
    .replace(/\r/g, '\n')
    // a table row "Core Banking<tab>Finacle, Flexcube" reads as "Core Banking: Finacle, Flexcube"
    .replace(/^([^\t\n]{2,40})\t+(?=\S)/gm, '$1: ')
    .replace(/[ \t]+/g, ' ')
    .replace(GLUED_SECTION_RE, '$1\n$2')
    .replace(/\n{3,}/g, '\n\n')
}

function sectionBody(text: string, labels: string[], stopLabels = DEFAULT_SECTION_STOPS): string {
  const pattern = new RegExp(
    `(?:^|\\n)\\s*(?:${labels.join('|')})\\s*[:-]?\\s*\\n?([\\s\\S]*?)(?=\\n\\s*(?:${stopLabels.join('|')})\\b|$)`,
    'i',
  )
  const match = text.match(pattern)
  return match?.[1]?.trim() ?? ''
}

/** PDFs often glue section titles into one line — slice between known headers. */
function inlineExperienceSection(text: string): string {
  const startRe =
    /\b(?:work\s+experience|professional\s+experience|employment\s+(?:history|details)|internship\s+experience|internships?|employment)\b[:\s-]*/i
  const start = text.match(startRe)
  if (!start || start.index === undefined) return ''
  const rest = text.slice(start.index + start[0].length)
  const endRe =
    /\b(?:education|academic|skills|technical\s+skills|certifications?|projects|achievements?|awards?|contact|references|declaration)\b/i
  const end = endRe.exec(rest)
  const slice = (end ? rest.slice(0, end.index) : rest).trim()
  return slice.length >= 20 ? slice : ''
}

function pickExperienceSectionBody(text: string): string {
  const normalized = normalizeResumeText(text)
  const fromSection = sectionBody(
    normalized,
    EXPERIENCE_SECTION_LABELS,
    EXPERIENCE_SECTION_STOPS,
  )
  if (fromSection.trim().length >= 20) return fromSection
  return inlineExperienceSection(normalized)
}

function clip(value: string, max: number) {
  const trimmed = value.replace(/\s+/g, ' ').trim()
  if (trimmed.length <= max) return trimmed
  return `${trimmed.slice(0, max - 1).trimEnd()}…`
}

/**
 * The candidate's own location from the header block: "Hyderabad, Telangana", "Noida, Uttar Pradesh", "London, UK".
 * A city in the wizard's list is reported by that name; any other city is reported as written.
 */
function pickLocationFromHeader(lines: string[], fullName: string): string {
  const NOT_PLACE = /@|https?:|www\.|linkedin|github|\d|resume|curriculum|student|fresher|b\.?tech|m\.?tech|mba|degree|summary|objective|experience|education|skills/i
  for (const rawLine of lines.slice(0, 8)) {
    if (fullName && rawLine.toLowerCase().includes(fullName.toLowerCase()) && rawLine.length <= fullName.length + 2) continue
    for (const segment of rawLine.split(/\s*[|•·]\s*|\s{2,}|\s+[-–—]\s+/)) {
      const seg = segment.trim().replace(/^(?:location|address|city)\s*[:-]\s*/i, '')
      if (!seg || seg.length > 45 || NOT_PLACE.test(seg) || TITLE_LINE.test(seg)) continue
      const option = LOCATION_OPTIONS.find((l) => l !== 'Other' && new RegExp(`\\b${l.replace(/\s+/g, '\\s+')}\\b`, 'i').test(seg))
      if (option) return option
      if (/^[A-Z][A-Za-z.'\- ]+(?:,\s*[A-Z][A-Za-z.'\- ]+){1,2}$/.test(seg)) return seg
    }
  }
  return ''
}

function pickLocation(text: string): string {
  for (const location of LOCATION_OPTIONS) {
    if (new RegExp(`\\b${location.replace(/\s+/g, '\\s+')}\\b`, 'i').test(text)) {
      return location
    }
  }
  if (/\bremote\b/i.test(text)) return 'Remote'
  return ''
}

/** Short forms people actually write on resumes -> the canonical skill label. */
const SKILL_ALIASES: Record<string, string[]> = {
  'React.js': ['react', 'reactjs'],
  'Node.js': ['node', 'nodejs'],
  'Express.js': ['express', 'expressjs'],
  'Vue.js': ['vue', 'vuejs'],
  'Next.js': ['nextjs'],
  PostgreSQL: ['postgres'],
  'CI/CD': ['ci cd', 'cicd'],
}

/**
 * Tools and technologies recognised anywhere in a resume. This is only a dictionary used to spot words that are on
 * the page; nothing in it is ever added to a resume that does not contain it. Single letters ("C", "R") and common
 * English words ("Go") are left out because they cannot be told apart from ordinary text.
 */
const SKILL_VOCABULARY = [
  'Selenium', 'Cypress', 'Playwright', 'JMeter', 'Postman', 'Jira', 'TestNG', 'JUnit', 'Appium', 'Power BI',
  'Tableau', 'Looker', 'Excel', 'Figma', 'WordPress', 'PHP', 'Laravel', 'Kotlin', 'Swift', 'Ruby', 'Ruby on Rails',
  'Flutter', 'React Native', 'Terraform', 'Ansible', 'Jenkins', 'Spark', 'Hadoop', 'Airflow', 'Snowflake',
  'Databricks', 'MATLAB', 'AutoCAD', 'SolidWorks', 'STAAD Pro', 'Primavera P6', 'Revit', 'SAP', 'Salesforce',
  'Photoshop', 'Illustrator', 'gRPC', 'GraphQL', 'Redis', 'Elasticsearch', 'RabbitMQ', 'Linux', 'Bash', 'C++', 'C#',
  '.NET', 'Spring Boot', 'Hibernate', 'Django', 'Flask', 'FastAPI', 'Angular', 'Svelte', 'Tailwind CSS', 'Bootstrap',
  'Pandas', 'NumPy', 'TensorFlow', 'PyTorch', 'Scikit-learn', 'OpenCV', 'Kafka', 'Microservices', 'REST APIs',
  'Oracle', 'MongoDB', 'MySQL', 'PostgreSQL', 'SQLite', 'DynamoDB', 'Firebase', 'Azure', 'GCP', 'Kubernetes',
  'Docker', 'GitHub Actions', 'GitLab CI', 'Amplitude', 'Mixpanel', 'Google Analytics', 'Tally', 'QuickBooks',
  'Patient Care', 'BLS', 'ACLS',
]

/** Spellings of the same skill that must count as one entry. */
const SKILL_SAME_AS: Record<string, string> = {
  reactjs: 'react', nodejs: 'node', expressjs: 'express', vuejs: 'vue', nextjs: 'next', postgres: 'postgresql',
  cicd: 'cicd', golang: 'go', restapis: 'restapi', restfulapis: 'restapi', restapi: 'restapi', restful: 'restapi',
  amazonwebservices: 'aws', ml: 'machinelearning', largelanguagemodels: 'llms', largelanguagemodel: 'llms',
  llm: 'llms', retrievalaugmentedgeneration: 'rag', naturallanguageprocessing: 'nlp', restfulapi: 'restapi',
  k8s: 'kubernetes', js: 'javascript', ts: 'typescript',
}

function skillKey(skill: string): string {
  const base = skill.replace(/\s*\([^)]*\)\s*$/, '') || skill
  // "Adobe Photoshop" / "Photoshop", "Apache Spark" / "Spark": one skill
  const key = base.toLowerCase().replace(/^(?:ms|microsoft|adobe|apache)\s+/, '').replace(/[^a-z0-9+#]/g, '')
  return SKILL_SAME_AS[key] ?? key
}

function pickSkills(text: string): string[] {
  const lower = text.toLowerCase()
  const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const SOFT = new Set(['communication', 'leadership'])
  const catalog = [...SKILL_OPTIONS.filter((skill) => !SOFT.has(skill.toLowerCase())), ...SKILL_VOCABULARY]
  const found = catalog.filter((skill) => {
    const names = [skill, ...(SKILL_ALIASES[skill] ?? [])]
    return names.some((name) =>
      new RegExp(`(?<![\\w.])${escape(name).replace(/\s+/g, '\\s+')}(?![\\w])`, 'i').test(lower),
    )
  })
  return [...new Set(found)].slice(0, 40)
}

const SKILL_SECTION_LABELS = [
  'technical skills', 'key skills', 'core skills', 'computer skill set', 'computer skills', 'it skills', 'skill set',
  'skills & tools', 'tools & technologies', 'technology matrix', 'technologies', 'skills',
]
const SKILL_SECTION_STOPS = [
  'professional experience', 'work experience', 'experience', 'employment', 'education', 'academic', 'projects?',
  'certifications?', 'achievements?', 'awards?', 'professional summary', 'summary', 'profile', 'objective',
  'declaration', 'languages? known', 'interests', 'hobbies', 'personal details', 'key achievements?', 'major projects?',
  'leadership', 'academic qualifications?', 'techno-functional expertise',
]

/** Split on commas / semicolons / pipes that are not inside brackets. */
function splitTopLevel(value: string): string[] {
  const out: string[] = []
  let depth = 0
  let current = ''
  for (const ch of value) {
    if (ch === '(' || ch === '[') depth += 1
    if (ch === ')' || ch === ']') depth = Math.max(0, depth - 1)
    if (depth === 0 && /[,;|•·]/.test(ch)) {
      out.push(current)
      current = ''
    } else {
      current += ch
    }
  }
  out.push(current)
  return out
}

/** The candidate's own skills, in their own words, from the "Technical Skills" section. */
function pickSkillsFromSection(text: string): string[] {
  const body = sectionBody(text, SKILL_SECTION_LABELS, SKILL_SECTION_STOPS)
  if (!body) return []
  return skillsFromBody(body)
}

/** "TOOLS" on its own line followed by one tool per line (designer resumes). */
function pickToolsSection(text: string): string[] {
  const m = text.match(
    /(?:^|\n)\s*(?:tools(?:\s*(?:&|and)\s*(?:software|technologies))?|software|design\s+tools)\s*\n([\s\S]*?)(?=\n\s*(?:contact|skills|education|experience|work\s+experience|profile|summary|projects|certifications?|languages?)\b|$)/i,
  )
  return m ? skillsFromBody(m[1]) : []
}

function skillsFromBody(body: string): string[] {
  const rows = body.split('\n').map((l) => l.trim()).filter(Boolean)
  // One skill per line ("UI Design" / "UX Research" / ...): each line is its own entry.
  const onePerLine = rows.length >= 3 && rows.every((l) => l.split(/\s+/).length <= 4 && !/[,;|:]/.test(l))
  // Join wrapped lines; a new "Category:" line starts a new entry.
  const entries: string[] = []
  for (const line of rows) {
    if (onePerLine || /^[A-Z][^:,|]{1,45}:\s/.test(line) || !entries.length) entries.push(line)
    else entries[entries.length - 1] += ' ' + line
  }
  const seen = new Set<string>()
  const skills: string[] = []
  for (const entry of entries) {
    const list = entry.replace(/^[^:]{1,45}:\s*/, '')
    for (const raw of splitTopLevel(list)) {
      const skill = raw.replace(/^[\s•·=:\-–]+/, '').replace(/[\s.:]+$/, '').replace(/\s+/g, ' ').trim()
      const words = skill.split(' ').length
      if (skill.length < 1 || skill.length > 40 || words > 5) continue
      // "Ubuntu.Redhat" is two skills run together; "Node.js" and "ASP.NET" are single ones
      const glued = skill.match(/^([A-Za-z]{3,})\.([A-Z][a-z]{2,})$/)
      if (glued) {
        for (const part of [glued[1], glued[2]]) {
          const k = part.toLowerCase()
          if (!seen.has(k)) { seen.add(k); skills.push(part) }
        }
        continue
      }
      if (/^(and|etc\.?|basics?)$/i.test(skill)) continue
      const key = skill.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      skills.push(skill)
    }
  }
  return skills
}

function mergeSkills(fromSection: string[], fromCatalog: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const skill of [...fromSection, ...fromCatalog]) {
    const key = skillKey(skill)
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push(skill)
  }
  return out.slice(0, 80)
}

function pickName(lines: string[]): string {
  return extractNameFromText(lines.join('\n')) || ''
}

const COUNTRY_NAMES =
  'India|USA|U\\.S\\.A?|United States|UK|United Kingdom|Canada|Australia|Germany|Singapore|UAE|Remote'
const COUNTRY_TAIL = new RegExp(
  `\\s+([A-Z][A-Za-z.]+)(?:\\s([A-Z][A-Za-z.]+))?,\\s*(?:${COUNTRY_NAMES})\\b.*$`,
)
const TITLE_WORD = /^(?:engineer|developer|manager|designer|scientist|analyst|architect|consultant|specialist|lead|executive|administrator|associate|intern|officer|programmer|tester)$/i

/** "AI Associate Engineer Hyderabad, India |" -> "AI Associate Engineer" (removes only the city and country). */
/** A location or "open to relocation" line is not a job title. */
function isRelocationRole(value: string): boolean {
  const v = value.replace(/\s+/g, ' ').trim()
  if (!v) return false
  if (/\b(?:open\s+to\s+(?:relocat|work)|relocat\w*|willing\s+to\s+relocat)\b/i.test(v)) return true
  if (/^(?:across\s+)?(?:india|usa|uk|uae|remote)$/i.test(v)) return true
  if (/^[A-Za-z .'-]+,\s*(?:India|USA|UK|UAE|United States|United Kingdom)$/i.test(v) && !TITLE_LINE.test(v)) return true
  return false
}

const COUNTRY_ONLY = new RegExp(`^(?:${COUNTRY_NAMES})$`, 'i')

/** "India", "Hyderabad", "Hyderabad, India", "Remote": a place, which is never a job title or an employer. */
function isPlaceName(value: string): boolean {
  const v = value.replace(/\s+/g, ' ').replace(/^[\s,;|·•-]+|[\s,;|·•-]+$/g, '').trim()
  if (!v || TITLE_LINE.test(v) || isCompanyLike(v)) return false
  if (isRelocationRole(v) || COUNTRY_ONLY.test(v)) return true
  const parts = v.split(/\s*,\s*/)
  if (parts.length > 3 || v.split(/\s+/).length > 5) return false
  return parts.every(
    (p) => COUNTRY_ONLY.test(p) || LOCATION_OPTIONS.some((l) => l !== 'Other' && l.toLowerCase() === p.toLowerCase()),
  )
}

/** A role must be a title: never a place or an "open to relocation" line. */
function isNotARole(value: string): boolean {
  return isRelocationRole(value) || isPlaceName(value)
}

function cleanJobTitle(title: string): string {
  const withoutLocation = title.replace(COUNTRY_TAIL, (_whole, first: string, second?: string) => {
    // "Engineer Hyderabad, India": the first word is part of the title, only the city goes.
    if (second && TITLE_WORD.test(first)) return ` ${first}`
    return ''
  })
  return peelPlaceFromTitle(
    withoutLocation
      .replace(/\s*[|,;]+\s*$/g, '')
      .replace(/^\s*[|,;]+\s*/g, '')
      .replace(/\s{2,}/g, ' ')
      .trim(),
  )
}

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "[08/2024]" or "08/2024" -> "Aug 2024". */
function numericDatesToMonthNames(line: string): string {
  return line.replace(/\[?\b(0?[1-9]|1[0-2])\/((?:19|20)\d{2})\b\]?/g, (_m, month: string, year: string) => `${MONTH_SHORT[Number(month) - 1]} ${year}`)
}

/** Words that make a phrase a job title, across professions (not only software). */
const TITLE_LINE = new RegExp(
  '\\b(?:' +
    [
      'engineer', 'developer', 'manager', 'designer', 'scientist', 'analyst', 'architect', 'consultant', 'specialist',
      'executive', 'administrator', 'programmer', 'tester', 'intern', 'associate', 'lead', 'officer', 'recruiter',
      'trainee', 'nurse', 'doctor', 'physician', 'surgeon', 'pharmacist', 'technician', 'technologist', 'accountant',
      'auditor', 'teacher', 'lecturer', 'professor', 'trainer', 'instructor', 'supervisor', 'coordinator', 'assistant',
      'director', 'head', 'chief', 'president', 'vp', 'founder', 'owner', 'representative', 'agent', 'clerk', 'cashier',
      'advisor', 'adviser', 'strategist', 'planner', 'scheduler', 'operator', 'mechanic', 'electrician', 'foreman',
      'surveyor', 'estimator', 'inspector', 'editor', 'writer', 'copywriter', 'marketer', 'salesperson', 'buyer',
      'controller', 'secretary', 'receptionist', 'counsellor', 'counselor', 'therapist', 'paralegal', 'attorney',
      'lawyer', 'researcher', 'scholar', 'fellow', 'apprentice', 'freelancer', 'tutor', 'driver', 'chef', 'cook',
      'sde', 'sdet', 'devops', 'sre',
    ].join('|') +
    ')s?\\b',
  'i',
)

/** Words that make a phrase an organisation name rather than a job title. */
const COMPANY_LINE = new RegExp(
  '\\b(?:' +
    [
      'pvt', 'private', 'ltd', 'limited', 'inc', 'llc', 'llp', 'corp', 'corporation', 'company', 'technologies',
      'solutions', 'services', 'systems', 'labs', 'consultancy', 'consultants', 'consulting', 'hospital', 'university',
      'college', 'bank', 'group', 'industries', 'enterprises', 'construction', 'constructions', 'institute', 'school',
      'foundation', 'infotech', 'networks', 'analytics', 'pharma', 'healthcare', 'clinic', 'agency', 'studio',
      'associates', 'partners', 'holdings', 'global',
    ].join('|') +
    ')\\b\\.?',
  'i',
)

function isCompanyLike(value: string): boolean {
  return COMPANY_LINE.test(value)
}

const PLACE_LEAD =
  /^(?:(?:across\s+)?(?:india|usa|uk|uae|united states|united kingdom|remote)|open\s+to\s+(?:relocat\w*|work)(?:\s+across\s+[a-z]+)*)(?:\s*[·|•,]\s*|\s+)/i
const PLACE_CITY_COUNTRY =
  /^[A-Za-z][A-Za-z.'\-]*(?:\s+[A-Za-z][A-Za-z.'\-]*){0,2},\s*(?:india|usa|uk|uae|united states|united kingdom|telangana|karnataka|maharashtra|tamil nadu|kerala|delhi|gujarat|rajasthan|west bengal|andhra pradesh|punjab|haryana|uttar pradesh|madhya pradesh|odisha|bihar|goa|assam)\s+/i
const PLACE_TRAIL =
  /(?:\s*[·|•]\s*|\s+)(?:(?:across\s+)?(?:india|usa|uk|uae|united states|united kingdom|remote)|open\s+to\s+(?:relocat\w*|work)(?:\s+across\s+[a-z]+)*)$/i

/**
 * "across India AI Associate Engineer" -> "AI Associate Engineer".
 * A place glued to the front or the back of a title is not part of the title. A real title word must remain.
 */
function peelPlaceFromTitle(title: string): string {
  let v = title.replace(/\s+/g, ' ').trim()
  for (let i = 0; i < 4; i += 1) {
    let next = v.replace(/^[·|•,\s-]+/, '')
    const city = LOCATION_OPTIONS.find(
      (l) => l !== 'Other' && new RegExp(`^${l.replace(/\s+/g, '\\s+')}(?:\\s*[·|•,]\\s*|\\s+)`, 'i').test(next),
    )
    if (city) next = next.replace(new RegExp(`^${city.replace(/\s+/g, '\\s+')}(?:\\s*[·|•,]\\s*|\\s+)`, 'i'), '')
    next = next.replace(PLACE_CITY_COUNTRY, '').replace(PLACE_LEAD, '').replace(PLACE_TRAIL, '').replace(/[·|•,\s-]+$/g, '').trim()
    if (!next || next === v || !TITLE_LINE.test(next)) break
    v = next
  }
  return v.trim()
}

/** Decide which of two fragments is the job title and which the employer. */
function splitRoleAndCompany(first: string, second: string): { role: string; company: string } {
  const firstRole = looksLikeRole(first) && !isCompanyLike(first)
  const secondRole = looksLikeRole(second) && !isCompanyLike(second)
  if (firstRole && !secondRole) return { role: first, company: second }
  if (secondRole && !firstRole) return { role: second, company: first }
  if (firstRole && secondRole) {
    return isCompanyLike(second) ? { role: first, company: second } : { role: second, company: first }
  }
  if (isCompanyLike(first) && !isCompanyLike(second)) return { role: second, company: first }
  if (isCompanyLike(second) && !isCompanyLike(first)) return { role: first, company: second }
  return { role: second, company: first }
}

/** A job-title fragment: a known role, or any line carrying a title word such as "Intern" or "Developer". */
function looksLikeRole(value: string): boolean {
  return Boolean(pickRole(value)) || TITLE_LINE.test(value)
}


const CURRENT_WORDS = /\b(?:present|current(?:ly)?|ongoing|till\s*(?:date|now|present|today)|to\s*date|until\s*now|now)\b/i

/** "Hyderabad", "Pune, India": a trailing place name that belongs to a company or title, not to its name. */
function stripPlaceTail(value: string): string {
  let v = value.trim()
  const parts = v.split(/\s*,\s*/)
  if (parts.length >= 2) {
    const tail = parts.slice(1).join(', ')
    const tailWords = tail.split(/\s+/).length
    if (tailWords <= 3 && !looksLikeRole(tail) && !isCompanyLike(tail) && /^[A-Z][A-Za-z.\s,]+$/.test(tail)) v = parts[0]
  }
  // "X Throw Facility Management LLP Mumbai" -> a known city glued to the end of a longer company name
  const city = LOCATION_OPTIONS.find((l) => l !== 'Other' && l !== 'Remote' && new RegExp(`\\s${l}$`, 'i').test(v))
  if (city && v.split(/\s+/).length >= 4) v = v.slice(0, v.length - city.length).trim()
  return v
}

/** The place name stripPlaceTail would remove ("Zeta Fintech, Pune" -> "Pune"), or "". */
function placeTailOf(value: string): string {
  const v = value.trim()
  const stripped = stripPlaceTail(v)
  if (stripped === v) return ''
  return tidyFragment(v.slice(stripped.length).replace(/^\s*,\s*/, ''))
}

/**
 * "Staff Nurse" + "ICU, Father Muller Medical College Hospital, Mangaluru" -> title "Staff Nurse – ICU",
 * employer "Father Muller Medical College Hospital", place "Mangaluru". Null when the text after the dash is not
 * "Department, Employer[, City]".
 */
function deptEmployer(titlePart: string, rest: string): { role: string; company: string; place: string } | null {
  const parts = rest.split(/\s*,\s*/).map((x) => x.trim()).filter(Boolean)
  if (parts.length < 2 || !looksLikeRole(titlePart) || isCompanyLike(titlePart)) return null
  const dept = parts[0]
  if (dept.split(/\s+/).length > 3 || isCompanyLike(dept) || looksLikeRole(dept)) return null
  const employerIdx = parts.findIndex((x, i) => i > 0 && isCompanyLike(x))
  if (employerIdx < 0) return null
  const tail = parts.slice(employerIdx + 1).join(', ')
  return { role: `${titlePart.trim()} – ${dept}`, company: parts.slice(1, employerIdx + 1).join(', '), place: tail }
}

function tidyFragment(value: string): string {
  return value
    .replace(/\(\s*\)/g, '')
    .replace(/\bduration\s*[:-]?/gi, '')
    .replace(/[\s,;|\-–—:·•]+$/g, '')
    .replace(/^[\s,;|\-–—:·•]+/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

type JobBlock = { header: string; lines: string[] }

/** Turn one block (a header line and what follows it) into a job, or null when it is not a job. */
function parseJobBlock(block: JobBlock, datePattern: RegExp): WorkExperience | null {
  const lines = [...block.lines]
  const durationRe = /\b(\d{1,2}(?:\.\d+)?)\s*\+?\s*(years?|yrs?|months?)\b/i

  // ---- dates / duration
  let dateStr = (block.header.match(datePattern) || [''])[0].trim()
  let dateFromLine = -1
  if (!dateStr) {
    const idx = lines.slice(0, 2).findIndex((l) => !/^[•\-*]/.test(l) && datePattern.test(l))
    if (idx >= 0) {
      dateStr = (lines[idx].match(datePattern) || [''])[0].trim()
      dateFromLine = idx
    }
  }
  const strip = (text: string) =>
    tidyFragment(text.replace(datePattern, ' ').replace(CURRENT_WORDS, ' ').replace(durationRe, ' '))
  let sawPresent = CURRENT_WORDS.test(block.header)
  let durationMonths: number | undefined
  if (!dateStr) {
    const m = block.header.match(durationRe)
    if (m) durationMonths = Math.round(Number(m[1]) * (/^m/i.test(m[2]) ? 1 : 12))
  }
  const header = strip(block.header.replace(/\s*\(\s*(?:[A-Za-z]{3,9}\.?\s*)?\d{4}[^)]*\)/g, (m) => ` ${m} `)).replace(/\(\s*\)/g, '')

  // ---- split the header into a role and a company
  let role = ''
  let company = ''
  let place = ''
  const pipeCount = (header.match(/\|/g) || []).length
  const dash = header.match(/^(.+?)\s+[-–—]\s+(.+)$/)
  const at = header.match(/^(.+?)\s+(?:at|@)\s+(.+)$/i)

  if (pipeCount >= 2) {
    const segs = header.split('|').map(tidyFragment).filter(Boolean)
    role = segs.find((x) => looksLikeRole(x) && !isCompanyLike(x)) || ''
    company = segs.find((x) => isCompanyLike(x) && x !== role) || segs.find((x) => x !== role) || ''
    // "Title | Company | City": the last short segment that is a place is the location.
    const tail = segs[segs.length - 1] || ''
    if (segs.length >= 3 && tail !== role && tail !== company && tail.split(/\s+/).length <= 3 && !isCompanyLike(tail)) place = tail
  } else if (pipeCount === 1) {
    const [p1, p2] = header.split('|').map(tidyFragment)
    ;({ role, company } = splitRoleAndCompany(p1, p2 || ''))
    if (!p2) { role = looksLikeRole(p1) && !isCompanyLike(p1) ? p1 : ''; company = role ? '' : p1 }
  } else if (at) {
    role = at[1]
    company = at[2]
  } else if (dash && !CURRENT_WORDS.test(dash[1]) && deptEmployer(dash[1], dash[2])) {
    const split = deptEmployer(dash[1], dash[2])!
    role = split.role
    company = split.company
    place = split.place
  } else if (dash && !CURRENT_WORDS.test(dash[1])) {
    place = placeTailOf(dash[2])
    ;({ role, company } = splitRoleAndCompany(stripPlaceTail(dash[1]), stripPlaceTail(dash[2])))
  } else if (header.includes(',') && isPlaceName(tidyFragment(header.slice(header.indexOf(',') + 1)))) {
    // "Techcitta Software Private Limited Hyderabad, India": employer + "City, Country". The part after the comma is
    // a place, not a title; the title is on the next line ("AI Associate Engineer July 2026 – Present").
    const first = header.indexOf(',')
    const head = header.slice(0, first).trim()
    const company0 = stripPlaceTail(head)
    const city = tidyFragment(head.slice(company0.length))
    const country = tidyFragment(header.slice(first + 1))
    place = city ? `${city}, ${country}` : country
    if (looksLikeRole(company0) && !isCompanyLike(company0)) role = company0
    else company = company0
  } else if (header.includes(',')) {
    const first = header.indexOf(',')
    const rest = header.slice(first + 1)
    place = placeTailOf(rest)
    ;({ role, company } = splitRoleAndCompany(header.slice(0, first), stripPlaceTail(rest)))
  } else if (header) {
    if (looksLikeRole(header) && !isCompanyLike(header)) role = header
    else company = header
  }
  role = cleanJobTitle(tidyFragment(stripPlaceTail(role)))
  company = tidyFragment(company)
  // Safety net: a place ("India", "Hyderabad, India") is never a job title. Keep it as the location and read the
  // title from the lines under the header instead.
  if (role && isPlaceName(role)) {
    if (!place) place = role
    role = ''
  }

  // ---- whatever is still missing comes from the lines under the header
  const usable = (l: string) => !/^[•\-*]/.test(l) && l.split(/\s+/).length <= 10 && !/[.;]$/.test(l)
  if (!role) {
    for (let i = 0; i < Math.min(2, lines.length); i += 1) {
      const cand = strip(lines[i])
      if (usable(lines[i]) && cand && looksLikeRole(cand) && !isCompanyLike(cand)) {
        role = tidyFragment(stripPlaceTail(cand))
        lines.splice(i, 1)
        break
      }
    }
  }
  if (!company) {
    for (let i = 0; i < Math.min(2, lines.length); i += 1) {
      const cand = strip(lines[i])
      if (usable(lines[i]) && cand && cand.length >= 2 && cand.length <= 70 && !(looksLikeRole(cand) && !isCompanyLike(cand))) {
        if (CURRENT_WORDS.test(lines[i])) sawPresent = true
        const tail = placeTailOf(cand)
        company = tidyFragment(stripPlaceTail(cand))
        if (!place && tail) place = tail
        lines.splice(i, 1)
        break
      }
    }
  }
  if (dateFromLine >= 0 && lines[dateFromLine] && !strip(lines[dateFromLine])) lines.splice(dateFromLine, 1)

  company = company
    .replace(/^[^A-Za-z0-9]+/, '')
    .replace(/[·•]+\s*$/g, '')
    .replace(new RegExp(`\\s+(?:${COUNTRY_NAMES})\\s*$`, 'i'), '')
    .replace(/\s{2,}/g, ' ')
    .trim()
  if (
    !company ||
    company.length < 2 ||
    company.length > 80 ||
    /^(company|experience|summary|skills|projects|education|university|college|school|responsibilities)$/i.test(company)
  ) {
    return null
  }
  // A line that is only a degree or a school is education, not a job.
  if (/\b(?:bachelor|master|b\.?\s?tech|m\.?\s?tech|b\.?\s?e\b|b\.?\s?sc|m\.?\s?sc|mba|diploma|degree|cgpa|gpa)\b/i.test(`${role} ${company}`) && !role) return null

  const responsibilities = lines
    .filter((l) => /^[•\-*]/.test(l) || l.length > 30)
    .map((l) => l.replace(/^[•\-*]\s*/, '• '))
    .slice(0, 6)
    .join('\n')

  const currentSource = dateStr || (durationMonths ? '' : block.header)
  const isCurrent = (CURRENT_WORDS.test(currentSource) || sawPresent) && !/^\s*(?:19|20)\d{2}\s*[-–—]\s*(?:19|20)\d{2}\s*$/.test(dateStr)
  const [startDate, endDate] = splitDateRange(dateStr)
  const titleForType = role || block.header
  const job: WorkExperience = {
    id: crypto.randomUUID(),
    jobTitle: clip(role, 80),
    company: clip(company, 80),
    employmentType: /\bintern(?:ship)?s?\b|\bapprentice/i.test(titleForType) ? 'Internship' : 'Full-time',
    startDate,
    endDate: isCurrent ? 'Present' : endDate,
    currentlyWorking: isCurrent,
    location: place || pickLocationFromHeader([block.header], ''),
    responsibilities: clip(responsibilities, 800),
  }
  if (durationMonths) job.durationMonths = durationMonths
  return job
}

/** "Sept. 2021 - Present" -> ["Sept. 2021", "Present"]. Splits on a dash, a slash or the word "to" only. */
function splitDateRange(range: string): [string, string] {
  const spaced = range.replace(/([A-Za-z]{3,})((?:19|20)\d{2})/g, '$1 $2')
  const parts = spaced.split(/\s*(?:[-–—/]|\bto\b|\buntil\b|\btill\b)\s*/i).map((p) => p.trim())
  return [parts[0] || '', parts[1] || '']
}

function pickWorkExperiences(text: string): WorkExperience[] {
  // Only parse when a work/employment section exists (never the whole résumé).
  const body = pickExperienceSectionBody(text)
  if (!body || body.trim().length < 20) {
    return []
  }

  const bodyNormalized = body.includes('\n')
    ? body
    : body.replace(/\s{2,}/g, '\n').replace(/\s+(?=(?:19|20)\d{2}\s*[-–—])/g, '\n')

  const lines = bodyNormalized
    .split('\n')
    .map((l) => numericDatesToMonthNames(l.trim()))
    // "Company: Spruce IT (Feb 2024 to Till Now)" / "Role: Technical Recruiter" -> the value after the label
    .map((l) => l.replace(/^(?:company|organi[sz]ation|employer|firm)\s*[:-]\s*/i, '').replace(/^(?:role|designation|position|job\s*title|title)\s*[:-]\s*/i, ''))
    // descriptive labels that are never a job header
    .filter(
      (l) =>
        l &&
        !/^(?:roles?\s*(?:and|&)\s*responsibilit(?:y|ies)|key\s+responsibilit(?:y|ies)|responsibilit(?:y|ies)|clients?|client\s+assignment|environment|tools(?:\s+used)?|technolog(?:y|ies)(?:\s+used)?|projects?(?:\s+name)?)\s*[:-]/i.test(l),
    )
  if (!lines.length) return []

  const datePattern =
    /(?:(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)[a-z]*[\s,.'-]*)?(?:19|20)\d{2}\s*(?:[-–—to/]+\s*(?:Present|Current|Ongoing|Till\s*(?:Date|Now|Present)|To\s*Date|(?:(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)[a-z]*[\s,.'-]*)?(?:19|20)\d{2})?)?|\b(?:19|20)\d{2}\s*[-–—/]\s*(?:(?:19|20)\d{2}|Present|Current|Ongoing)\b/i

  const blocks: { header: string; lines: string[] }[] = []
  let currentBlock: { header: string; lines: string[] } | null = null

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const pipeSegments = line.split('|').map((x) => x.trim()).filter(Boolean)
    // "Sales Manager | Freshline Software Pvt Ltd | Mumbai" (dates on the next line): a job header.
    const pipeJobHeader =
      pipeSegments.length >= 2 &&
      pipeSegments.length <= 4 &&
      pipeSegments.some((x) => looksLikeRole(x) && !isCompanyLike(x)) &&
      (datePattern.test(lines[i + 1] || '') || pipeSegments.some((x) => isCompanyLike(x)))
    const isBullet =
      /^[•\-*]/.test(line) ||
      /^projects?\s*[:\-–]/i.test(line) ||
      // "Project name | Tech | Tech | Tech" with no dates is a project heading, not an employer.
      (!datePattern.test(line) && (line.match(/\|/g) || []).length >= 2 && !pipeJobHeader)
    const hasRole = looksLikeRole(line)
    const hasDate = datePattern.test(line)
    const hasSeparator = /\s+(?:at|@|\||–|—|-)\s+/i.test(line)
    // A sentence ("Worked closely with the hiring manager to ...") is a duty, not a job header.
    const wordCount = line.split(/\s+/).filter((w) => /[A-Za-z0-9]/.test(w)).length
    const looksLikeSentence =
      (!hasDate && wordCount > 14) ||
      (hasDate && wordCount > 20) ||
      (!hasDate && wordCount > 8 && !/\|/.test(line)) ||
      (!hasDate && wordCount > 3 && !hasRole && /^[A-Z][a-z]+(?:ed|ing)\b/.test(line)) ||
      // "Trained 12 new nurses on infection control": a verb, a number and plain words, with no title separator.
      (!hasDate && !hasSeparator && wordCount > 3 && /^[A-Z][a-z]+\s+\d/.test(line)) ||
      (!hasDate && !hasSeparator && wordCount >= 5 && /^[A-Z][a-z]+ed\b/.test(line) &&
        /\s(?:on|for|with|to|the|of|in|across|by|from|into|and)\s/.test(line) && !/,/.test(line)) ||
      /^[a-z]/.test(line)

    const isHeaderCandidate =
      !isBullet &&
      !looksLikeSentence &&
      (hasRole ||
        hasSeparator ||
        (hasDate && line.length < 120) ||
        (hasDate && Boolean(lines[i + 1])))

    // "Wipro Technologies" on its own line, with the title and dates on the next line: a new job starts here.
    const nextLine = lines[i + 1] || ''
    const startsCompanyFirstJob =
      !isBullet &&
      !looksLikeSentence &&
      !hasDate &&
      !hasRole &&
      line.length <= 70 &&
      !/[.:]$/.test(line) &&
      line.split(/\s+/).length <= 8 &&
      Boolean(nextLine) &&
      !/^[•\-*]/.test(nextLine) &&
      (datePattern.test(nextLine) || TITLE_LINE.test(nextLine)) &&
      nextLine.length < 110 &&
      Boolean(currentBlock && currentBlock.lines.length > 0)

    const currentComplete = Boolean(currentBlock && currentBlock.lines.length === 0 && datePattern.test(currentBlock.header) && !/^[a-z]/.test(line))
    const startsNextListedJob = isHeaderCandidate && hasDate && currentComplete
    if ((isHeaderCandidate || startsCompanyFirstJob) && (!currentBlock || currentBlock.lines.length > 0 || startsNextListedJob)) {
      if (currentBlock) blocks.push(currentBlock)
      currentBlock = { header: line, lines: [] }
    } else if (currentBlock) {
      currentBlock.lines.push(line)
    } else if (!isBullet && line.length < 90) {
      currentBlock = { header: line, lines: [] }
    }
  }
  if (currentBlock) blocks.push(currentBlock)

  const experiences: WorkExperience[] = []
  const seen = new Set<string>()
  for (const block of blocks.slice(0, 14)) {
    const job = parseJobBlock(block, datePattern)
    if (!job) continue
    const key = `${job.company}|${job.jobTitle}|${job.startDate}`.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    experiences.push(job)
  }

  return experiences
}

function pickAchievements(text: string): string[] {
  const body = sectionBody(text, ['achievements?', 'accomplishments?', 'awards?'])
  if (!body) {
    return text
      .split('\n')
      .filter((line) => /^[•\-*]/.test(line) || /\d+%|increased|reduced|improved/i.test(line))
      .map((line) => clip(line.replace(/^[•\-*]\s*/, ''), 180))
      .filter(Boolean)
      .slice(0, 4)
  }
  return body
    .split('\n')
    .map((line) => clip(line.replace(/^[•\-*]\s*/, ''), 180))
    .filter((line) => line.length > 12)
    .slice(0, 4)
}

const METRIC_LINE_RE =
  /\d+%|\$\d|\d+\s*(?:x|X)\b|(?:increased|reduced|decreased|improved|saved|grew|boosted|cut|lowered|raised|accelerated|optimized|delivered|achieved|generated)/i

const IMPACT_RE =
  /(?:by|to|up to|down to|from)?\s*(\d+(?:\.\d+)?%|\d+\s*(?:%|percent|pp|x|X)|[$€£]\s*\d[\d,.]*[kKmMbB]?)/i

function metricLinePresentInText(line: string, rawText: string): boolean {
  const hay = rawText.toLowerCase()
  const words = line
    .toLowerCase()
    .replace(/[^a-z0-9\s%$]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 3)
  if (!words.length) return false
  return words.filter((w) => hay.includes(w)).length >= Math.min(2, words.length)
}

function pickTimePeriodFromLine(line: string): string {
  const range = line.match(
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)[a-z]*\s*[,.'-]?\s*(20\d\d|19\d\d)\s*(?:-|–|—|to)\s*(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)[a-z]*\s*[,.'-]?\s*(20\d\d|19\d\d)/i,
  )
  if (!range) return ''
  const m1 = range[1].slice(0, 3)
  const y1 = range[2]
  const m2 = range[3].slice(0, 3)
  const y2 = range[4]
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase()
  return `${cap(m1)} ${y1} - ${cap(m2)} ${y2}`
}

function workExperienceTimeLabel(exp: WorkExperience): string {
  const start = exp.startDate?.trim()
  const end = exp.currentlyWorking ? 'Present' : exp.endDate?.trim()
  if (start && end) return `${start} - ${end}`
  if (start) return start
  return ''
}

function parseMetricLine(
  line: string,
  fallbackPeriod: string,
  rawText: string,
): PerformanceMetric | null {
  const cleaned = line.replace(/^[•\-*]\s*/, '').trim()
  if (cleaned.length < 12 || !METRIC_LINE_RE.test(cleaned)) return null
  if (!metricLinePresentInText(cleaned, rawText)) return null

  const impactMatch = cleaned.match(IMPACT_RE)
  const impact = impactMatch ? clip(impactMatch[0].replace(/^(by|to)\s+/i, '').trim(), 80) : ''

  let metric = ''
  let contribution = clip(cleaned, 180)
  const byIdx = cleaned.toLowerCase().indexOf(' by ')
  if (byIdx > 0) {
    metric = clip(cleaned.slice(0, byIdx).trim(), 100)
    contribution = clip(cleaned.slice(byIdx + 4).trim(), 180)
  } else {
    const clause = cleaned.split(/[.;]/)[0]?.trim() || cleaned
    metric = clip(clause, 100)
  }

  const timePeriod = pickTimePeriodFromLine(cleaned) || fallbackPeriod

  if (!metric && !impact) return null

  return {
    id: crypto.randomUUID(),
    metric,
    contribution,
    impact,
    timePeriod,
  }
}

function pickMetrics(text: string, workExperiences: WorkExperience[] = []): PerformanceMetric[] {
  const fallbackPeriod = workExperiences[0]
    ? workExperienceTimeLabel(workExperiences[0])
    : ''

  const fromAchievements = pickAchievements(text).filter((a) => METRIC_LINE_RE.test(a))
  const fromBullets = text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => /^[•\-*]/.test(line) && METRIC_LINE_RE.test(line))
    .map((line) => line.replace(/^[•\-*]\s*/, '').trim())

  const seen = new Set<string>()
  const lines: string[] = []
  for (const line of [...fromAchievements, ...fromBullets]) {
    const key = line.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    lines.push(line)
    if (lines.length >= 6) break
  }

  return lines
    .map((line) => parseMetricLine(line, fallbackPeriod, text))
    .filter(Boolean) as PerformanceMetric[]
}

function mapAiMetrics(
  parsed: Record<string, unknown>,
  rawText: string,
  workExperiences: WorkExperience[],
): PerformanceMetric[] {
  if (!Array.isArray(parsed.metrics)) return pickMetrics(rawText, workExperiences)

  const fallbackPeriod = workExperiences[0]
    ? workExperienceTimeLabel(workExperiences[0])
    : ''

  const mapped = parsed.metrics
    .map((row: Record<string, unknown>) => {
      const metric = String(row.metric || row.kpi || '').trim()
      const contribution = String(row.contribution || row.action || '').trim()
      const impact = String(row.impact || row.result || '').trim()
      const timePeriod = String(row.timePeriod || row.period || '').trim()
      if (!metric && !contribution && !impact) return null
      const verifyLine = [metric, contribution, impact].filter(Boolean).join(' ')
      if (verifyLine && !metricLinePresentInText(verifyLine, rawText)) return null
      return {
        id: crypto.randomUUID(),
        metric: clip(metric, 100),
        contribution: clip(contribution, 180),
        impact: clip(impact, 80),
        timePeriod: clip(timePeriod || fallbackPeriod, 40),
      }
    })
    .filter(Boolean) as PerformanceMetric[]

  if (mapped.length) return mapped
  return pickMetrics(rawText, workExperiences)
}

const MONTH_MAP: Record<string, string> = {
  jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06',
  jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12',
}

function parseDateToMonthYear(str: string): string {
  if (!str) return ''
  const yyyymm = str.match(/\b(20\d\d|19\d\d)[-/.](0[1-9]|1[0-2])\b/)
  if (yyyymm) return `${yyyymm[1]}-${yyyymm[2]}`

  const monthYear = str.match(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)[a-z]*\s*[,.'-]?\s*(20\d\d|19\d\d)\b/i)
  if (monthYear) {
    const mPrefix = monthYear[1].toLowerCase().slice(0, 3)
    const mNum = MONTH_MAP[mPrefix] || '01'
    return `${monthYear[2]}-${mNum}`
  }

  const yyyy = str.match(/\b(20\d\d|19\d\d)\b/)
  if (yyyy) return `${yyyy[1]}-01`

  return ''
}

function extractCredentialId(str: string): string {
  const match = str.match(/(?:credential\s*id|license(?:\s*no\.?|\s*id)?|verification(?:\s*id)?)\s*[:#-]?\s*([A-Za-z0-9_-]{5,40})/i)
  return match ? match[1].trim() : ''
}

function cleanOrg(org: string): string {
  return org
    .replace(/^[\s:–—|\-,.]+|[\s:–—|\-,.]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function cleanCertName(name: string): string {
  return name
    .replace(/^[•*·\-–—\d.)\s]+|[\s:–—|\-,.]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

const KNOWN_CERT_ISSUERS = [
  'Amazon Web Services', 'AWS', 'Google Cloud Platform', 'Google Cloud', 'Google',
  'Microsoft Azure', 'Microsoft', 'Azure', 'Meta', 'IBM', 'Oracle', 'Cisco',
  'Coursera', 'Udemy', 'edX', 'NPTEL', 'Stanford Online', 'Stanford', 'Harvard',
  'freeCodeCamp', 'HackerRank', 'LinkedIn Learning', 'LinkedIn', 'Pluralsight',
  'Udacity', 'Salesforce', 'Red Hat',
  'Linux Foundation', 'The Linux Foundation', 'DeepLearning.AI', 'DataCamp',
]

export function pickCertifications(text: string): Certification[] {
  if (!text || typeof text !== 'string') return []

  const sectionHeaderRegex = /(?:^|\n)\s*(?:(?:licenses?\s*(?:&|and)\s*)?certifications?|(?:courses?\s*(?:&|and)\s*)?certifications?|certificates?|credentials?|accreditations?)\s*[:-]?\s*\n?([\s\S]*?)(?=\n\s*(?:work\s+experience|professional\s+experience|experience|employment|education|skills|projects|achievements?|awards?|summary|profile|objective|contact|declaration|languages|interests|extracurricular|co-?curricular|activities|volunteer(?:ing)?|hobbies|personal\s+details|references|publications|leadership|positions?\s+of\s+responsibility|key\s+achievements?|major\s+projects?|technology\s+matrix)\b|$)/i

  const match = text.match(sectionHeaderRegex)
  const body = match ? match[1].trim() : ''
  if (!body || body.length < 5) return []

  const rawLines = body.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  const items: string[] = []

  for (const line of rawLines) {
    const bulletParts = line.split(/[•·]+/).map((p) => p.trim()).filter(Boolean)
    for (const bPart of bulletParts) {
      if (bPart.includes('|')) {
        const pipeParts = bPart.split('|').map((p) => p.trim()).filter(Boolean)
        const hasMultipleNamedCerts = pipeParts.filter((p) =>
          /[:]|(?:\s+by\s+)|\s[-–—]\s/i.test(p) && !/(?:credential|license|verification)\s*id/i.test(p)
        ).length >= 2

        if (hasMultipleNamedCerts) {
          items.push(...pipeParts)
          continue
        }
      }
      items.push(bPart)
    }
  }

  const certs: Certification[] = []

  for (const rawItem of items) {
    let item = rawItem
      .replace(/^[•*·\-\d.)\s]+/, '')
      .replace(/\s+/g, ' ')
      .trim()

    if (!item || item.length < 3) continue
    if (/^(certifications?|certificates?|licenses?|courses?|education)$/i.test(item)) continue
    if (/^(english|hindi|telugu|tamil|french|spanish|german)\s*:\s*(fluent|native|proficient|basic|intermediate)/i.test(item)) continue

    const credId = extractCredentialId(item)
    if (credId) {
      item = item.replace(/(?:credential\s*id|license(?:\s*no\.?|\s*id)?|verification(?:\s*id)?)\s*[:#-]?\s*[A-Za-z0-9_-]{5,40}/i, '').trim()
    }

    const dateEarned = parseDateToMonthYear(item)
    if (dateEarned) {
      item = item.replace(/\(?(?:(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)[a-z]*\s*[,.'-]?\s*)?(?:20\d\d|19\d\d)\)?/ig, '').trim()
    }

    let name = ''
    let organization = ''

    // If item has '|', e.g. "Name | Organization"
    if (item.includes('|')) {
      const parts = item.split('|').map((p) => p.trim()).filter(Boolean)
      if (parts.length >= 2) {
        name = cleanCertName(parts[0])
        organization = cleanOrg(parts[1])
      } else {
        name = cleanCertName(parts[0])
      }
    }
    // "Microsoft Certified: Security, Compliance, and Identity Fundamentals (SC-900)": the whole line is the name
    else if (item.includes(':') && /^(?:microsoft|google|aws|amazon|oracle|cisco|ibm|salesforce|red hat|comptia|isaca|pmi)[^:]{0,40}certified/i.test(item)) {
      name = cleanCertName(item.replace(/\s*:\s*/, ': '))
      organization = item.match(/^[A-Za-z ]+/)?.[0].trim().split(' ')[0] ?? ''
    }
    // "HackerRank: Software Engineer, ..." — an issuer before the colon, the certificate after it
    else if (item.includes(':') && KNOWN_CERT_ISSUERS.some((iss) => iss.toLowerCase() === item.split(':')[0].trim().toLowerCase())) {
      organization = cleanOrg(item.split(':')[0])
      name = cleanCertName(item.split(':').slice(1).join(':'))
    }
    // Pattern: "Name: Organization" (e.g. "Full stack development: I And T hubs .")
    else if (item.includes(':')) {
      const parts = item.split(':')
      name = cleanCertName(parts[0])
      organization = cleanOrg(parts.slice(1).join(':'))
    }
    // Pattern: "Name by Organization" or "Name from Organization"
    else if (/\s+(?:by|from|via)\s+/i.test(item)) {
      const parts = item.split(/\s+(?:by|from|via)\s+/i)
      name = cleanCertName(parts[0])
      organization = cleanOrg(parts.slice(1).join(' '))
    }
    // Pattern: "Name - Organization" (with spaces around dash)
    else if (/\s+[-–—]\s+/.test(item)) {
      const parts = item.split(/\s+[-–—]\s+/)
      if (parts.length === 2) {
        name = cleanCertName(parts[0])
        organization = cleanOrg(parts[1])
      } else if (parts.length > 2) {
        const lastPart = cleanOrg(parts[parts.length - 1])
        const isLastIssuer = KNOWN_CERT_ISSUERS.some((iss) => iss.toLowerCase() === lastPart.toLowerCase())
        if (isLastIssuer) {
          name = cleanCertName(parts.slice(0, -1).join(' - '))
          organization = lastPart
        } else {
          name = cleanCertName(parts[0])
          organization = cleanOrg(parts.slice(1).join(' - '))
        }
      }
    }
    // Pattern: "Name (Organization)" at end of string
    else if (/^(.+?)\s*\(([^)]+)\)$/.test(item)) {
      const parenMatch = item.match(/^(.+?)\s*\(([^)]+)\)$/)
      if (parenMatch) {
        // "Oracle Certified Professional (OCP)": a short acronym is part of the name, not an issuer
        if (/^[A-Z0-9-]{2,8}$/.test(parenMatch[2].trim())) {
          name = cleanCertName(item)
        } else {
          name = cleanCertName(parenMatch[1])
          organization = cleanOrg(parenMatch[2])
        }
      }
    }

    // Fallback if organization is still empty: scan for known issuer
    if (!organization) {
      if (!name) name = cleanCertName(item)
      const matchedIssuer = KNOWN_CERT_ISSUERS.find((iss) =>
        new RegExp(`\\b${iss.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(item),
      )
      if (matchedIssuer) {
        organization = matchedIssuer
      }
    }

    name = name.replace(/\s+/g, ' ').replace(/\s+([,.;:])/g, '$1').replace(/[.,:;]+$/, '').trim()
    organization = organization.replace(/[()[\]]/g, ' ').replace(/\s+/g, ' ').replace(/[.,:;]+$/, '').trim()

    if (name && name.length >= 2) {
      certs.push({
        id: crypto.randomUUID(),
        name: clip(name, 100),
        organization: clip(organization, 100),
        dateEarned,
        credentialId: clip(credId, 60),
      })
    }

    if (certs.length >= 12) break
  }

  return certs
}

const EDUCATION_SECTION_LABELS = [
  'educational qualifications?', 'academic qualifications?', 'academic background', 'academic details', 'education',
  'qualifications?',
]
const EDUCATION_SECTION_STOPS = [
  'work experience', 'professional experience', 'experience', 'employment', 'internships?', 'skills', 'technical skills',
  'projects', 'certifications?', 'achievements?', 'awards?', 'summary', 'professional summary', 'profile', 'objective',
  'career objective', 'contact', 'tools', 'languages?', 'interests', 'hobbies', 'personal details', 'declaration',
  'references',
]
const DEGREE_RE =
  /(?:^|[\s,(])(?:b\.?\s?tech|m\.?\s?tech|b\.\s?e\.?|m\.\s?e\.?|b\.?\s?sc|m\.?\s?sc|b\.?\s?com|m\.?\s?com|b\.\s?a\.?|m\.\s?a\.?|bba|mba|bca|mca|b\.?\s?des|m\.?\s?des|ph\.?\s?d|bachelor(?:'s)?|master(?:'s)?|diploma|doctorate|pgdm|pgdba|mbbs|b\.?\s?pharm|m\.?\s?pharm|llb|llm|b\.?\s?arch|m\.?\s?arch|class\s+(?:x|xii|10|12)(?:th)?|ssc|hsc|higher\s+secondary|senior\s+secondary)(?![a-z])/i
const INSTITUTION_RE =
  /\b(?:university|college|institute|school|academy|polytechnic|iit|iim|nit|iiit|bits|vidyalaya|vidyapeeth|campus)\b/i
const YEAR_RE = /\b(?:19|20)\d{2}\b/g
const MONTH_WORD = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?\\s*'
const YEAR_SPAN_RE = new RegExp(
  `(?:${MONTH_WORD})?\\b(?:19|20)\\d{2}\\b(?:\\s*(?:[-–—]|to)\\s*(?:${MONTH_WORD})?(?:(?:19|20)\\d{2}|present|current))?`,
  'gi',
)

/** "Jawaharlal Nehru Technological University, Hyderabad" -> drop the trailing city ("Hyderabad"). */
function stripInstitutionPlace(value: string): string {
  const parts = value.split(/\s*,\s*/).filter(Boolean)
  while (parts.length > 1) {
    const tail = parts[parts.length - 1]
    if (INSTITUTION_RE.test(tail) || tail.split(/\s+/).length > 3 || !/^[A-Z][A-Za-z.\s]*$/.test(tail)) break
    parts.pop()
  }
  return parts.join(', ')
}

/** One education line: "B.Tech, CSE - JNTU, Hyderabad, 2022 - 2026 (CGPA 8.4)". */
function parseEducationLine(line: string): EducationEntry {
  const years = line.match(YEAR_RE) || []
  const body = tidyFragment(
    line
      .replace(/\([^)]*\)/g, ' ')
      .replace(/\b(?:cgpa|gpa|percentage|score)\b\s*[:-]?\s*[\d.]+%?/gi, ' ')
      .replace(/\b\d{1,3}(?:\.\d+)?\s*%/g, ' ')
      .replace(YEAR_SPAN_RE, ' ')
      .replace(/\s*,\s*(?=,|$)/g, '')
      .replace(/\s{2,}/g, ' '),
  )
  let degree = body
  let institution = ''
  const dash = body.match(/^(.+?)\s+[-–—|]\s+(.+)$/) || body.match(/^(.+?)\s+(?:from|at)\s+(.+)$/i)
  if (dash) {
    degree = dash[1]
    institution = dash[2]
  } else {
    const parts = body.split(/\s*,\s*/)
    const idx = parts.findIndex((p, i) => i > 0 && INSTITUTION_RE.test(p))
    if (idx > 0) {
      degree = parts.slice(0, idx).join(', ')
      institution = parts.slice(idx).join(', ')
    } else if (INSTITUTION_RE.test(body) && !DEGREE_RE.test(body)) {
      degree = ''
      institution = body
    }
  }
  const entry: EducationEntry = {
    degree: clip(tidyFragment(degree), 120),
    institution: clip(tidyFragment(stripInstitutionPlace(tidyFragment(institution))), 120),
  }
  if (years.length >= 2) entry.startYear = years[0]
  if (years.length) entry.endYear = years[years.length - 1]
  return entry
}

/** Degrees under the Education heading, each with its institution and years (lines may be split across rows). */
export function pickEducation(text: string): EducationEntry[] {
  const body = sectionBody(text, EDUCATION_SECTION_LABELS, EDUCATION_SECTION_STOPS)
  if (!body) return []
  const out: EducationEntry[] = []
  let misses = 0
  for (const raw of body.split('\n').map((l) => l.replace(/^[•\-*]\s*/, '').trim()).filter(Boolean)) {
    const yearOnly = /^(?:19|20)\d{2}(?:\s*[-–—]\s*(?:(?:19|20)\d{2}|present))?$/i.test(raw)
    const last = out[out.length - 1]
    if (DEGREE_RE.test(raw) && raw.length <= 200) {
      out.push(parseEducationLine(raw))
      misses = 0
    } else if (last && yearOnly) {
      const years = raw.match(YEAR_RE) || []
      if (years.length >= 2) last.startYear = years[0]
      if (years.length) last.endYear = years[years.length - 1]
    } else if (last && !last.institution && INSTITUTION_RE.test(raw) && raw.length <= 120) {
      const parsed = parseEducationLine(raw)
      last.institution = parsed.institution || parsed.degree
      if (parsed.startYear) last.startYear = parsed.startYear
      if (parsed.endYear && !last.endYear) last.endYear = parsed.endYear
    } else if (out.length && ++misses >= 2) {
      break // past the education entries (a two-column PDF can run into the next column)
    }
    if (out.length >= 6) break
  }
  return out.filter((e) => e.degree || e.institution)
}

export function parseResumeText(raw: string): ResumeExtract {
  const text = normalizeResumeText(raw.split('\0').join(' '))
  const allLines = cleanLines(text)
  const fullName = pickName(allLines)
  const lines = stripPageNoise(allLines, fullName)
  const joined = lines.join('\n')

  const workExperiences = pickWorkExperiences(joined)
  const latestReal = latestJob(workExperiences, true)
  // The role is the latest job title exactly as written; with no job, the headline under the name if it is a title.
  const headline = lines.slice(1, 3).find((l) => l.length <= 90 && !/[@\d]/.test(l) && TITLE_LINE.test(l) && !isCompanyLike(l) && !/^(?:summary|objective|profile)/i.test(l))
  const latestAny = latestJob(workExperiences)
  const acceptRole = (value: string) => {
    const cleaned = cleanJobTitle(value)
    return cleaned && !isNotARole(cleaned) ? cleaned : ''
  }
  const currentRole =
    (latestReal?.jobTitle ? acceptRole(latestReal.jobTitle) : '') ||
    (headline ? acceptRole(headline.split(/\s*[|•·]\s*/)[0]) : '') ||
    (latestAny?.jobTitle ? acceptRole(latestAny.jobTitle) : '')
  const contactBlock = sectionBody(joined, ['contact details', 'contact information', 'contact', 'personal details'], [
    ...DEFAULT_SECTION_STOPS.filter((x) => x !== 'contact'),
    'tools',
    'languages?',
  ])
  const currentLocation =
    pickLocationFromHeader(lines, fullName) ||
    (contactBlock ? pickLocationFromHeader(contactBlock.split('\n').slice(0, 8), fullName) : '') ||
    pickLocation(lines.slice(0, 8).join('\n'))
  const skills = mergeSkills([...pickSkillsFromSection(joined), ...pickToolsSection(joined)], pickSkills(joined))

  // Only text the candidate wrote under a Summary / Profile heading. Header lines (contact details) are never a summary.
  const summary = sectionBody(joined, ['professional summary', 'summary', 'profile', 'about me'])

  const objective =
    sectionBody(joined, ['objective', 'career objective', 'career goal']) ||
    ''

  const strengthsBody =
    sectionBody(joined, ['strengths', 'core competencies', 'key skills']) ||
    skills.slice(0, 6).join(', ')

  const whoAreYou = clip(
    [
      fullName && currentRole
        ? `I'm ${fullName}, ${/^[aeiou]/i.test(currentRole) ? 'an' : 'a'} ${currentRole}`
        : fullName
          ? `I'm ${fullName}`
          : currentRole
            ? `I'm ${/^[aeiou]/i.test(currentRole) ? 'an' : 'a'} ${currentRole}`
            : '',
      summary || objective,
    ]
      .filter(Boolean)
      .join('. ')
      .replace(/\.\./g, '.'),
    300,
  )

  const whatDrivesYou = clip(objective, 300)

  const keyStrengths = clip(strengthsBody || skills.join(', '), 250)
  const experienceSummary = clip(summary || objective, 500)
  const achievements = pickAchievements(joined)
  const certifications = pickCertifications(joined)

  const extract: ResumeExtract = {}
  if (fullName) extract.fullName = fullName
  if (whoAreYou) extract.whoAreYou = whoAreYou
  if (whatDrivesYou) extract.whatDrivesYou = whatDrivesYou
  if (keyStrengths) extract.keyStrengths = keyStrengths
  if (currentRole && currentRole.length > 2) extract.currentRole = currentRole
  const experienceInfo = computeExperience(workExperiences, joined, pickExperienceSectionBody(joined))
  if (experienceInfo.label) extract.totalExperience = experienceInfo.label
  if (experienceInfo.months > 0) extract.experienceMonths = experienceInfo.months
  const education = pickEducation(joined)
  if (education.length) extract.education = education
  if (currentLocation) extract.currentLocation = currentLocation
  if (skills.length) extract.skills = skills
  if (experienceSummary) extract.experienceSummary = experienceSummary
  extract.workExperiences = workExperiences
  if (achievements.length) extract.achievements = achievements
  const metrics = pickMetrics(joined, workExperiences)
  extract.metrics = metrics
  if (certifications.length) extract.certifications = certifications
  extract.resumeText = clip(joined, 8000)

  return extract
}

export function cleanAndParseJson<T = Record<string, unknown>>(raw: string): T | null {
  if (!raw || typeof raw !== 'string') return null
  // 1. Remove markdown fences
  const cleaned = raw
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()

  // 2. Extract outermost JSON object { ... }
  const match = cleaned.match(/\{[\s\S]*\}/)
  if (!match) return null
  let jsonString = match[0]

  // Try direct parse
  try {
    return JSON.parse(jsonString) as T
  } catch {
    // Attempt common LLM JSON repairs:
    // A. Remove trailing commas before } or ]
    jsonString = jsonString.replace(/,\s*([}\]])/g, '$1')
    // B. Replace unescaped literal newlines / carriage returns inside strings
    jsonString = jsonString.replace(/"([^"\\]*(?:\\.[^"\\]*)*)"/g, (m) =>
      m.replace(/\r?\n/g, '\\n').replace(/\t/g, '\\t'),
    )
    try {
      return JSON.parse(jsonString) as T
    } catch (finalErr) {
      console.warn('[ResumeParser] JSON repair parse error:', finalErr)
      return null
    }
  }
}

export function normalizeExperience(val: string): string {
  if (!val) return '2 – 3 Years'
  const trimmed = val.trim()
  const matched = [
    'Fresher / 0 years',
    '0 – 1 Years',
    '1 – 2 Years',
    '2 – 3 Years',
    '3 – 5 Years',
    '5 – 8 Years',
    '8 – 12 Years',
    '12+ Years',
  ].find(
    (opt) =>
      opt.toLowerCase() === trimmed.toLowerCase() ||
      opt.replace(/[–-]/g, '-').toLowerCase() === trimmed.replace(/[–-]/g, '-').toLowerCase(),
  )
  if (matched) return matched

  // Numeric detection
  const range = trimmed.match(/(\d+(?:\.\d+)?)\s*(?:\+|to|–|-)\s*(\d+(?:\.\d+)?)\s*\+?\s*years?/i)
  const single = trimmed.match(/(\d+(?:\.\d+)?)\s*\+?\s*years?/i)
  const years = range
    ? (Number(range[1]) + Number(range[2])) / 2
    : single
      ? Number(single[1])
      : NaN

  if (Number.isNaN(years)) return trimmed
  if (years === 0) return 'Fresher / 0 years'
  return monthsToLabel(years * 12)
}

export function formatAiExtract(parsed: Record<string, unknown>, rawText: string): ResumeExtract {
  let experiences: WorkExperience[] = []
  if (Array.isArray(parsed.workExperiences)) {
    experiences = parsed.workExperiences
      .map((w: Record<string, unknown>) => {
        const rawCompany = String(w.company || '').trim()
        // "KMC Hospital, Mangaluru" -> company "KMC Hospital", location "Mangaluru".
        const place = placeTailOf(rawCompany)
        const company = tidyFragment(stripPlaceTail(rawCompany))
        const jobTitle = cleanJobTitle(String(w.jobTitle || '').trim())
        const title = jobTitle && !isNotARole(jobTitle) ? jobTitle : ''
        // Anti-hallucination filter: ignore generic or placeholder company names
        if (
          !company ||
          /^(company|tech solutions|acme|unknown|n\/a|none|placeholder|not specified)$/i.test(company)
        ) {
          return null
        }
        const resumeLower = rawText.toLowerCase()
        if (/^techcitta$/i.test(company) && !resumeLower.includes('techcitta')) {
          return null
        }
        const compCompact = company.toLowerCase().replace(/[^a-z0-9]/g, '')
        const resumeCompact = resumeLower.replace(/[^a-z0-9]/g, '')
        const compClean = company.toLowerCase().replace(/[^a-z0-9]/g, ' ')
        const compWords = compClean.split(/\s+/).filter((word) => word.length > 2)
        const isPresentInText =
          (compCompact.length >= 4 && resumeCompact.includes(compCompact)) ||
          (compWords.length > 0 && compWords.some((word) => resumeLower.includes(word)))
        if (!isPresentInText) {
          return null
        }
        return {
          id: crypto.randomUUID(),
          jobTitle: clip(title, 80),
          company: clip(company, 80),
          employmentType: 'Full-time' as const,
          startDate: String(w.startDate || ''),
          endDate: String(w.endDate || ''),
          currentlyWorking: Boolean(
            w.currentlyWorking ?? /present|current|ongoing/i.test(String(w.endDate || '')),
          ),
          location: String(w.location || '').trim() || place,
          responsibilities: clip(String(w.responsibilities || w.description || ''), 800),
        }
      })
      .filter(Boolean) as WorkExperience[]
  }
  if (!experiences.length) {
    experiences = pickWorkExperiences(rawText)
  }

  const squashed = (v: string) => v.toLowerCase().replace(/[^a-z0-9+#]/g, '')
  const resumeSquashed = squashed(rawText)
  const onResume = (v: string) => squashed(v).length > 0 && resumeSquashed.includes(squashed(v))
  // Only skills the resume actually contains: a model may add "related" skills that were never written.
  const aiSkills: string[] = Array.isArray(parsed.skills)
    ? parsed.skills.map(String).map((s: string) => s.trim()).filter((s) => s && onResume(s))
    : []
  const skills = aiSkills.length > 0 ? aiSkills : pickSkills(rawText)

  const aiAchievements: string[] = Array.isArray(parsed.achievements)
    ? parsed.achievements.map(String).map((a: string) => clip(a.trim(), 180)).filter(Boolean)
    : []
  const achievements = aiAchievements.length > 0 ? aiAchievements : pickAchievements(rawText)

  let certifications: Certification[] = []
  if (Array.isArray(parsed.certifications)) {
    certifications = parsed.certifications
      .map((c: Record<string, unknown>) => {
        const name = String(c.name || c.title || '').trim()
        const organization = String(c.organization || c.issuer || '').trim()
        if (!name || name.length < 2) return null
        const nameClean = name.toLowerCase().replace(/[^a-z0-9]/g, ' ')
        const nameWords = nameClean.split(/\s+/).filter((w) => w.length > 2)
        const isPresent = nameWords.some((w) => rawText.toLowerCase().includes(w))
        if (!isPresent) return null
        return {
          id: crypto.randomUUID(),
          name: clip(name, 100),
          organization: clip(organization, 100),
          dateEarned: parseDateToMonthYear(String(c.dateEarned || c.date || '')),
          credentialId: clip(String(c.credentialId || ''), 60),
        }
      })
      .filter(Boolean) as Certification[]
  }
  if (!certifications.length) {
    certifications = pickCertifications(rawText)
  }

  const rawName = String(parsed.fullName || '').trim()
  const isGeneric = !rawName || /^(candidate|name|full\s*name|resume|curriculum\s*vitae|not\s*specified)$/i.test(rawName)
  const fullName = !isGeneric ? rawName : (extractNameFromText(rawText) || undefined)

  const extract: ResumeExtract = {}
  if (fullName) extract.fullName = fullName
  const email = String(parsed.email || '').trim()
  if (email) extract.email = email
  const phone = String(parsed.phone || parsed.contactPhone || '').trim()
  if (phone) extract.phone = phone
  if (parsed.whoAreYou) extract.whoAreYou = clip(String(parsed.whoAreYou).trim(), 300)
  if (parsed.whatDrivesYou) extract.whatDrivesYou = clip(String(parsed.whatDrivesYou).trim(), 300)
  if (parsed.keyStrengths) extract.keyStrengths = clip(String(parsed.keyStrengths).trim(), 250)

  const rawRole = String(parsed.currentRole || '').trim()
  // The role is a title that is written on the resume; a model's re-worded title is ignored.
  // "India · Open to relocation" is the location line, never the job.
  extract.currentRole = rawRole && onResume(rawRole) && !isNotARole(rawRole) ? rawRole : undefined

  // Never trust a model's guess at total experience: it is worked out from the jobs actually on the page.
  const experienceInfo = computeExperience(experiences, rawText, pickExperienceSectionBody(rawText))
  extract.totalExperience = experienceInfo.label
  if (experienceInfo.months > 0) extract.experienceMonths = experienceInfo.months

  // Degrees: the model's list, kept only when the degree or institution is on the page; else read from the text.
  const yearOf = (v: unknown) => (String(v ?? '').match(/\b(?:19|20)\d{2}\b/) || [''])[0]
  const aiEducation: EducationEntry[] = Array.isArray(parsed.education)
    ? (parsed.education as Record<string, unknown>[])
        .map((e) => {
          const out: EducationEntry = {
            degree: clip(String(e?.degree || '').trim(), 120),
            institution: clip(String(e?.institution || e?.school || '').trim(), 120),
          }
          const start = yearOf(e?.startYear)
          const end = yearOf(e?.endYear || e?.year)
          if (start) out.startYear = start
          if (end) out.endYear = end
          return out
        })
        .filter((e) => (e.degree && onResume(e.degree)) || (e.institution && onResume(e.institution)))
    : []
  const education = aiEducation.length ? aiEducation : pickEducation(normalizeResumeText(rawText))
  if (education.length) extract.education = education

  const rawLoc = String(parsed.currentLocation || '').trim()
  // A location counts only when its city is written on the resume (a model may guess a typical city).
  const locOnResume = rawLoc && onResume(rawLoc.split(',')[0])
  extract.currentLocation = locOnResume
    ? LOCATION_OPTIONS.find((l) => l.toLowerCase() === rawLoc.toLowerCase()) ||
      LOCATION_OPTIONS.find((l) => l !== 'Other' && rawLoc.toLowerCase().includes(l.toLowerCase())) ||
      rawLoc
    : undefined

  if (skills.length) extract.skills = skills
  if (parsed.experienceSummary) {
    extract.experienceSummary = clip(String(parsed.experienceSummary).trim(), 500)
  }
  if (experiences.length) extract.workExperiences = experiences
  if (achievements.length) extract.achievements = achievements
  extract.metrics = mapAiMetrics(parsed, rawText, experiences)
  if (certifications.length) extract.certifications = certifications
  extract.resumeText = clip(rawText, 12000)

  return extract
}

function fieldText(value: unknown): string {
  return String(value ?? '').trim()
}

function serverParseSource(data: { source?: unknown; extract?: { source?: unknown } }): string {
  return (fieldText(data.source) || fieldText(data.extract?.source)).toLowerCase()
}

function serverFileHash(data: { fileHash?: unknown; extract?: { fileHash?: unknown } }): string {
  return fieldText(data.fileHash) || fieldText(data.extract?.fileHash)
}

/** Name, email, phone, and location only. A rules extract is not a model profile. */
function contactFromRulesExtract(parsed: Record<string, unknown>, rawText: string): ResumeExtract {
  const extract: ResumeExtract = { parseSource: 'rules', resumeText: clip(rawText, 12000) }
  const rawName = fieldText(parsed.fullName)
  const generic = !rawName || /^(candidate|name|full\s*name|resume|curriculum\s*vitae|not\s*specified)$/i.test(rawName)
  if (!generic) extract.fullName = normalizePersonName(rawName)
  const email = fieldText(parsed.email)
  if (email) extract.email = email
  const phone = fieldText(parsed.phone || parsed.contactPhone)
  if (phone) extract.phone = phone
  const location = fieldText(parsed.currentLocation || parsed.location)
  if (location) extract.currentLocation = location
  const role = fieldText(parsed.currentRole)
  if (role && !isNotARole(role) && TITLE_LINE.test(role)) extract.currentRole = role
  return extract
}

/** Keep the regex jobs and education. Overlay contact fields the rules extract actually returned. */
function mergeRulesContact(regexFallback: ResumeExtract, rules: ResumeExtract, text: string): ResumeExtract {
  const merged: ResumeExtract = { ...regexFallback }
  if (rules.fullName) merged.fullName = rules.fullName
  if (rules.email) merged.email = rules.email
  if (rules.phone) merged.phone = rules.phone
  if (rules.currentLocation) merged.currentLocation = rules.currentLocation
  const localRole = String(merged.currentRole || '').trim()
  if (rules.currentRole && !isNotARole(rules.currentRole) && (!localRole || isNotARole(localRole))) merged.currentRole = rules.currentRole
  if (rules.fileHash) merged.fileHash = rules.fileHash
  merged.resumeText = clip(text || regexFallback.resumeText || '', 12000)
  delete merged.parseSource
  return merged
}

/**
 * High-accuracy AI Resume Parser powered by Google Gemini
 */
/** `opts.background`: the caller shows its own progress, so the parse request never raises the loading veil. */
export async function parseResumeWithAI(
  text: string,
  opts: { background?: boolean; file?: File } = {},
): Promise<ResumeExtract | null> {
  const apiKey = clientLlmAllowed()
    ? import.meta.env.VITE_GEMINI_API_KEY || ''
    : ''
  const isBrowser = typeof window !== 'undefined'

  const prompt = `You are an expert HR AI Resume Parser for HireRight powered by Google Gemini. Extract structured profile information from this resume text into strictly valid JSON only.

STRICT ANTI-HALLUCINATION RULES:
1. ONLY extract information that is explicitly stated in the resume text below.
2. If the candidate is a fresher, student, or has NO prior formal work experience/employment in the resume, "workExperiences" MUST be an empty array [].
3. DO NOT convert academic/personal projects or university coursework into professional work experiences unless explicitly listed under a "Work Experience" / "Employment" section.
4. NEVER invent or hallucinate company names or job titles. NEVER output placeholder companies like "TechCitta", "Tech Solutions", "Company", "Acme", etc.
5. If you cannot find any formal company employment, return "workExperiences": [].
6. Under "certifications", extract technical certifications, licenses, or courses explicitly stated. If none are present, return "certifications": [].
7. Under "metrics", extract quantified impact ONLY when the resume explicitly states numbers, percentages, or measurable outcomes (e.g. bullet points with %, revenue, latency, users). Do NOT invent KPIs. If none exist, return "metrics": [].

JSON Schema:
{
  "fullName": "Full name of candidate",
  "currentRole": "The job title of the MOST RECENT job, copied exactly as written on the resume (no city/country, never re-worded or standardized). No job: the title in the headline under the name. None: empty string",
  "totalExperience": "Standardized range (e.g. '0-1 Years', '1-2 Years', '2-3 Years', '3-5 Years', '5-8 Years', '8-12 Years', '12+ Years')",
  "currentLocation": "City, Country or Remote (e.g. Bengaluru, Hyderabad, Pune, Mumbai, Remote)",
  "skills": ["Array", "of", "technical", "skills", "tools", "languages"],
  "whoAreYou": "A polished 2-3 sentence executive summary introducing the candidate and their engineering background",
  "whatDrivesYou": "A 1-2 sentence statement on what drives their engineering work and growth",
  "keyStrengths": "Top technical competencies and strengths",
  "experienceSummary": "Comprehensive summary of career accomplishments and engineering background",
  "workExperiences": [
    {
      "jobTitle": "Job Title",
      "company": "Company Name",
      "employmentType": "Full-time",
      "startDate": "YYYY-MM or Year",
      "endDate": "YYYY-MM or Present",
      "currentlyWorking": true,
      "location": "City, Country or Remote",
      "responsibilities": "Key impact and responsibilities formatted with bullet points"
    }
  ],
  "achievements": [
    "Key achievement 1 with metrics",
    "Key achievement 2"
  ],
  "metrics": [
    {
      "metric": "Short KPI or outcome label from the resume",
      "contribution": "What the candidate did",
      "impact": "Quantified result (e.g. 35%, $2M, 2x)",
      "timePeriod": "Date range if stated, else empty string"
    }
  ],
  "certifications": [
    {
      "name": "Certification or Course Name",
      "organization": "Issuing Organization or Platform",
      "dateEarned": "YYYY-MM or Year",
      "credentialId": "Credential ID if provided"
    }
  ]
}

Resume Text:
${text.slice(0, 12000)}`

  // 1. Node API (required in production — server holds LLM keys)
  if (isBrowser) {
    try {
      await ensureApiSession()
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 12_000)
      const file = opts.file
      const body: { text: string; fileData?: string; fileName?: string } = { text }
      if (file) {
        body.fileData = await fileBytesBase64(file)
        body.fileName = file.name
      }
      const res = await apiFetch('/api/resume/parse', {
        method: 'POST',
        body: JSON.stringify(body),
        signal: controller.signal,
        background: opts.background,
      })
      clearTimeout(timer)
      if (res.ok) {
        const data = await res.json()
        if (data.ok && data.extract && typeof data.extract === 'object') {
          const serverText = typeof data.extract.resumeText === 'string' ? data.extract.resumeText : ''
          const textUsed = textForExtract(text, serverText)
          const source = serverParseSource(data)
          const fileHash = serverFileHash(data)
          // A rules fallback is contact fields plus the local regex jobs and education, not a model profile.
          if (source === 'rules') {
            const contact = contactFromRulesExtract(data.extract, textUsed)
            if (fileHash) contact.fileHash = fileHash
            return contact
          }
          const formatted = formatAiExtract(data.extract, textUsed)
          if (fileHash) formatted.fileHash = fileHash
          if (source === 'llm' || source === 'cache') formatted.parseSource = source
          return formatted
        }
      }
    } catch (err) {
      console.warn('[ResumeParser] Backend /api/resume/parse error:', err)
    }
  }

  // 2. Direct call via /ai-proxy (local dev only)
  if (isBrowser && apiKey) {
    try {
      const res = await fetch('/ai-proxy/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          model: CLIENT_GEMINI_MODEL,
          messages: [
            {
              role: 'system',
              content:
                'You are a high-precision JSON-only resume extraction AI. Return ONLY valid JSON matching the requested schema with no markdown or explanation.',
            },
            { role: 'user', content: prompt },
          ],
          temperature: 0.1,
        }),
      })

      if (res.ok) {
        const data = await res.json()
        const content = data.choices?.[0]?.message?.content || ''
        const parsed = cleanAndParseJson<Record<string, unknown>>(content)
        if (parsed) {
          return formatAiExtract(parsed, text)
        }
      }
    } catch (err) {
      console.warn('[ResumeParser] Direct /ai-proxy Google Gemini error, trying backend route:', err)
    }
  }

  // 3. Direct fetch to Gemini URL (local dev only)
  if (apiKey) {
    try {
      const directUrl = (
        import.meta.env.VITE_GEMINI_BASE_URL ||
        'https://generativelanguage.googleapis.com/v1beta/openai'
      ).replace(/\/$/, '')
      const res = await fetch(`${directUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          model: CLIENT_GEMINI_MODEL,
          messages: [
            {
              role: 'system',
              content: 'You are a JSON-only resume parsing engine. Output ONLY valid JSON.',
            },
            { role: 'user', content: prompt },
          ],
          temperature: 0.1,
        }),
      })

      if (res.ok) {
        const data = await res.json()
        const content = data.choices?.[0]?.message?.content || ''
        const parsed = cleanAndParseJson<Record<string, unknown>>(content)
        if (parsed) {
          return formatAiExtract(parsed, text)
        }
      }
    } catch (err) {
      console.warn('[ResumeParser] Direct API fallback failed:', err)
    }
  }

  return null
}

const RESUME_AI_PARSE_MS = 12_000

/** Every word of the name is written somewhere on the resume (a two-column PDF can put it far down the text). */
function nameWrittenOnResume(name: string, text: string): boolean {
  const words = name.toLowerCase().split(/\s+/).map((w) => w.replace(/[^a-z']/g, '')).filter((w) => w.length >= 2)
  if (!words.length) return false
  const onPage = new Set(text.toLowerCase().split(/[^a-z']+/).filter(Boolean))
  return words.every((w) => onPage.has(w) || onPage.has(w.replace(/'/g, '')))
}

/**
 * Combine the deterministic parse with the AI parse.
 *
 * - Name: the AI's name when it looks like a person and is written on the resume; otherwise the regex name. (The
 *   regex reads the first lines, which on a two-column resume can be a tools list: "Adobe XD".)
 * - Role, location, work history, education: the AI's values when it returned them (formatAiExtract already drops
 *   anything that is not on the page); the regex fills the gaps.
 * - Experience is always recomputed from the chosen work history; never a model's guess.
 */
export function mergeAiWithRegex(text: string, aiExtract: ResumeExtract, regexFallback: ResumeExtract): ResumeExtract {
  const has = (v: unknown) => (typeof v === 'string' ? v.trim().length > 0 : Array.isArray(v) ? v.length > 0 : Boolean(v))

  const merged: ResumeExtract = { ...regexFallback, ...aiExtract }
  const aiName = String(aiExtract.fullName || '').trim()
  const fullName =
    aiName && looksLikePersonName(aiName) && nameWrittenOnResume(aiName, text)
      ? normalizePersonName(aiName)
      : regexFallback.fullName || ''
  if (fullName) merged.fullName = fullName
  else delete merged.fullName

  for (const key of ['currentRole', 'currentLocation'] as const) {
    const aiValue = has(aiExtract[key]) ? String(aiExtract[key]) : ''
    const localValue = has(regexFallback[key]) ? String(regexFallback[key]) : ''
    const aiOk = key !== 'currentRole' || !isNotARole(aiValue)
    const localOk = key !== 'currentRole' || !isNotARole(localValue)
    const value = (aiOk && aiValue) || (localOk && localValue) || ''
    if (has(value)) merged[key] = value
    else delete merged[key]
  }
  merged.skills = mergeSkills(regexFallback.skills || [], aiExtract.skills || [])
  const localJobs = regexFallback.workExperiences || []
  merged.workExperiences = (has(aiExtract.workExperiences) ? aiExtract.workExperiences : localJobs)?.map((job, index) => {
    // A place glued onto a title ("across India AI Associate Engineer") is removed. A title that is only a
    // place keeps that place as the location and takes the title the text parse already read.
    let title = cleanJobTitle(job.jobTitle || '')
    const placeTitle = !title || isNotARole(title)
    if (placeTitle) {
      const fallback = cleanJobTitle(localJobs[index]?.jobTitle || '')
      title = fallback && !isNotARole(fallback) ? fallback : ''
    }
    const location = job.location || (placeTitle ? job.jobTitle || '' : '') || localJobs[index]?.location || ''
    return { ...job, jobTitle: title, location }
  })
  if (!has(merged.currentRole)) {
    const latest = latestJob(merged.workExperiences || [], true) || latestJob(merged.workExperiences || [])
    const title = latest?.jobTitle ? cleanJobTitle(latest.jobTitle) : ''
    if (title && !isNotARole(title)) merged.currentRole = title
  }
  merged.education = has(aiExtract.education) ? aiExtract.education : regexFallback.education
  if (!has(merged.education)) delete merged.education
  const experience = computeExperience(merged.workExperiences || [], text, pickExperienceSectionBody(text))
  merged.totalExperience = experience.label
  if (experience.months > 0) merged.experienceMonths = experience.months
  else delete merged.experienceMonths
  merged.certifications = has(regexFallback.certifications) ? regexFallback.certifications : aiExtract.certifications
  merged.achievements = has(regexFallback.achievements) ? regexFallback.achievements : aiExtract.achievements
  merged.metrics = has(regexFallback.metrics) ? regexFallback.metrics : aiExtract.metrics
  for (const key of ['whoAreYou', 'whatDrivesYou', 'keyStrengths', 'experienceSummary'] as const) {
    const value = has(aiExtract[key]) ? aiExtract[key] : regexFallback[key]
    if (has(value)) merged[key] = value
  }
  merged.resumeText = clip(text, 12000)
  return merged
}

export async function parseResumeFile(file: File, opts: { background?: boolean } = {}): Promise<ResumeExtract> {
  const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')
  const sendFile =
    isPdf || file.name.toLowerCase().endsWith('.docx') || file.name.toLowerCase().endsWith('.doc')
  // The server re-reads a PDF in column order. The browser text is still sent so a short read is not dropped.
  const textPromise = extractResumeText(file).catch(() => '')
  const aiPromise = (async () => {
    const localText = await textPromise
    return parseResumeWithAI(localText, { ...opts, file: sendFile ? file : undefined })
  })()

  let text = ''
  let aiExtract: ResumeExtract | null = null
  try {
    ;[text, aiExtract] = await Promise.all([
      textPromise,
      Promise.race([
        aiPromise,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), RESUME_AI_PARSE_MS)),
      ]),
    ])
  } catch (err) {
    console.warn('[ResumeParser] AI parsing fallback to local regex:', err)
    text = await textPromise
  }

  // A scanned or compressed PDF often has little or no pdf.js text. The server still needs the bytes.
  if (!text.trim() && !isPdf && !aiExtract) {
    throw new Error('Could not read text from this file. Please ensure the file contains selectable text, or try a DOCX/TXT.')
  }

  const regexFallback = parseResumeText(text)
  if (!regexFallback.resumeText && text.trim()) regexFallback.resumeText = clip(text, 8000)

  if (aiExtract?.parseSource === 'rules') {
    return mergeRulesContact(regexFallback, aiExtract, textForExtract(text, aiExtract.resumeText || ''))
  }

  const modelExtract = aiExtract?.parseSource === 'llm' || aiExtract?.parseSource === 'cache'
  if (aiExtract && (modelExtract || aiExtract.fullName || (aiExtract.skills && aiExtract.skills.length > 0))) {
    const merged = mergeAiWithRegex(textForExtract(text, aiExtract.resumeText || ''), aiExtract, regexFallback)
    delete merged.parseSource
    return merged
  }

  return regexFallback
}

