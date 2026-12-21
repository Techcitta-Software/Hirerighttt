/**
 * Helpers for reading a job description cleanly: highlight bullets on cards, structured sections
 * (About / Job details / Qualification / Benefits) on the Job Detail view, and Similar Jobs ranking.
 */

export type JobDescriptionSection = {
  title: string
  paragraphs: string[]
  bullets: string[]
}

const SECTION_HEADINGS: { re: RegExp; label: string }[] = [
  {
    re: /^(about(\s+(us|the\s+(role|company|job|team)))?|(job|role|position|company)\s+overview|overview|summary|company(\s+overview)?|introduction)\s*:?$/i,
    label: 'About us',
  },
  {
    re: /^(job\s+details?|role\s+details?|(key\s+)?responsibilities|what\s+you.?ll\s+do|what\s+you\s+will\s+do|duties|the\s+role|your\s+impact)\s*:?$/i,
    label: 'Job details',
  },
  {
    re: /^((key\s+|required\s+|preferred\s+)?qualifications?|(required\s+|minimum\s+|preferred\s+)?requirements?|must\s+have|what\s+we.?re\s+looking\s+for|(required\s+|technical\s+|key\s+)?skills(\s+required)?|experience|who\s+you\s+are|eligibility)\s*:?$/i,
    label: 'Qualification',
  },
  {
    re: /^(benefits?|perks?|what\s+we\s+offer|compensation|why\s+join(\s+us)?)\s*:?$/i,
    label: 'Benefits',
  },
]

function matchSectionHeading(line: string): string | null {
  const clean = line.replace(/^[#*\s]+|[*:\s]+$/g, '').trim()
  if (!clean || clean.length > 60 || clean.split(/\s+/).length > 6) return null
  for (const h of SECTION_HEADINGS) {
    if (h.re.test(clean)) return h.label
  }
  return null
}

/**
 * Up to three highlight lines from a job description for compact cards. A line that only repeats the
 * "about" paragraph shown just above it is dropped.
 */
export function jobDescriptionBullets(jd: string, aboutText: string): string[] {
  const norm = (value: string) => value.replace(/\s+/g, ' ').trim().toLowerCase()
  const about = norm(aboutText)
  return jd
    .split(/\n/)
    .map((line) => line.replace(/^[\s•\-*]+/, '').trim())
    .filter((line) => line.length > 20)
    .filter((line) => {
      const n = norm(line)
      return !(about && (about === n || about.startsWith(n) || n.startsWith(about)))
    })
    .slice(0, 3)
}

/**
 * Parses raw JD text into clean sections for the dedicated Job Detail view.
 * When a JD has no explicit headings, splits the opening summary under "About the role"
 * and remaining paragraphs/bullets under "Job details".
 */
export function parseJobDescriptionSections(jd: string, fallbackAbout = ''): JobDescriptionSection[] {
  const source = String(jd || '').trim() || String(fallbackAbout || '').trim()
  if (!source) return []

  const lines = source.split(/\r?\n/)
  const sections: JobDescriptionSection[] = []
  let current: JobDescriptionSection = { title: 'About the role', paragraphs: [], bullets: [] }
  let seenExplicitHeading = false

  const pushCurrent = () => {
    if (current.paragraphs.length || current.bullets.length) {
      sections.push(current)
    }
  }

  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line) continue

    const heading = matchSectionHeading(line)
    if (heading) {
      pushCurrent()
      seenExplicitHeading = true
      current = { title: heading, paragraphs: [], bullets: [] }
      continue
    }

    const bulletMatch = line.match(/^(?:[•\-*▪◦]+|\d+[.)])\s+(.+)$/)
    if (bulletMatch) {
      const item = bulletMatch[1].trim()
      if (item) current.bullets.push(item)
      continue
    }

    if (!seenExplicitHeading && current.paragraphs.length >= 1 && current.title === 'About the role') {
      pushCurrent()
      current = { title: 'Job details', paragraphs: [line], bullets: [] }
      continue
    }

    current.paragraphs.push(line)
  }

  pushCurrent()
  return sections
}

export type SimilarJobItem = {
  id: string
  title: string
  skillTags: string[]
  location: string
}

export function pickSimilarJobs<TTarget extends SimilarJobItem, TPool extends SimilarJobItem>(
  target: TTarget,
  pool: TPool[],
  limit = 4,
): TPool[] {
  const targetSkills = new Set(target.skillTags.map((s) => s.toLowerCase()))
  const targetWords = new Set(
    target.title
      .toLowerCase()
      .split(/\W+/)
      .filter((w) => w.length >= 3),
  )

  return pool
    .filter((j) => j.id !== target.id)
    .map((j, idx) => {
      let score = 0
      for (const s of j.skillTags) {
        if (targetSkills.has(s.toLowerCase())) score += 3
      }
      for (const w of j.title.toLowerCase().split(/\W+/)) {
        if (w.length >= 3 && targetWords.has(w)) score += 2
      }
      if (target.location && j.location && j.location.toLowerCase() === target.location.toLowerCase()) {
        score += 1
      }
      return { job: j, score, idx }
    })
    .sort((a, b) => b.score - a.score || a.idx - b.idx)
    .slice(0, limit)
    .map((x) => x.job)
}
