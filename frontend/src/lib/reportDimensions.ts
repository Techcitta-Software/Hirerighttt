import type { Question } from './interviewEngine'
import type { AnswerAnalysis, InterviewResult } from './store'

export type ReportPillarId =
  | 'domain_command'
  | 'analytical_thinking'
  | 'applied_execution'
  | 'narrative_poise'

export type ReportPillar = {
  id: ReportPillarId
  label: string
  caption: string
  score: number
}

export const REPORT_PILLARS: readonly { id: ReportPillarId; label: string; caption: string }[] = [
  {
    id: 'domain_command',
    label: 'Domain Command',
    caption: 'Fluency across core domain workflows, concepts, and role context.',
  },
  {
    id: 'analytical_thinking',
    label: 'Analytical Thinking',
    caption: 'Structured problem framing, reasoning rigor, and trade-off awareness.',
  },
  {
    id: 'applied_execution',
    label: 'Applied Execution',
    caption: 'Concrete ownership, real deliverables, tools, and measurable outcomes.',
  },
  {
    id: 'narrative_poise',
    label: 'Narrative Poise',
    caption: 'Focused delivery, cohesive structure, and concise storytelling.',
  },
] as const

const REASONING_RE =
  /\b(because|therefore|trade[\s-]?off|instead|whereas|bottleneck|latency|scale|root cause|profile|compare|approach|option|decision|first|then|finally|as a result)\b/gi
const ACTION_IMPACT_RE =
  /\b(built|designed|implemented|led|reduced|increased|improved|migrated|deployed|automated|resolved|delivered|saved|launched|owned|created)\b/gi
const METRIC_RE = /\b\d+(?:\.\d+)?\s*(?:%|ms|s|x|k|m|hours?|hrs?|days?|users?|requests?)\b/gi
const VAGUE_FILLER_RE =
  /\b(somehow|basically|kind of|sort of|things|stuff|team player|hard worker|synergy|passionate)\b/gi

const INTERNAL_RUBRIC_LABEL_RE =
  /\b(answer correctness|correctness|depth|communication|role skills fit|situation fit|ownership\s*&\s*result)\b/i

function clamp100(n: number): number {
  return Math.max(0, Math.min(100, Math.round(Number.isFinite(n) ? n : 0)))
}

function rubricScore(rubrics: AnswerAnalysis['rubrics'], id: string): number | null {
  const hit = rubrics?.find((r) => r.id === id)
  return typeof hit?.score === 'number' && Number.isFinite(hit.score) ? hit.score : null
}

function answerSignalAdjustments(text: string): [number, number, number] {
  const trimmed = text.trim()
  if (!trimmed) return [0, 0, 0]
  const wc = trimmed.split(/\s+/).filter(Boolean).length
  const reasoningHits = (trimmed.match(REASONING_RE) || []).length
  const actionHits = (trimmed.match(ACTION_IMPACT_RE) || []).length
  const metricHits = (trimmed.match(METRIC_RE) || []).length
  const vagueHits = (trimmed.match(VAGUE_FILLER_RE) || []).length

  const reasoningAdj = Math.min(7, reasoningHits * 2.2) - (wc < 18 ? 3 : 0) - Math.min(5, vagueHits * 2.5)
  const executionAdj = Math.min(8, actionHits * 2.0 + metricHits * 2.5) - Math.min(5, vagueHits * 2.5)
  const poiseAdj = (wc >= 35 && wc <= 185 ? 5 : wc >= 20 && wc < 35 ? 1.5 : -3.5) - Math.min(6, vagueHits * 2)
  return [reasoningAdj, executionAdj, poiseAdj]
}

export function isFreshReportPillarLabel(label: string): boolean {
  const norm = String(label || '').trim().toLowerCase()
  return REPORT_PILLARS.some((p) => p.label.toLowerCase() === norm)
}

export function isLegacyInternalRubricLabel(label: string): boolean {
  return INTERNAL_RUBRIC_LABEL_RE.test(String(label || '').trim())
}

/**
 * Freshly compute the four executive report pillars from the interview session.
 * Never outputs internal grading rubric names ("Answer Correctness", "Depth", "Communication", "Role Skills Fit").
 */
export function analyzeReportDimensions(input: {
  questions?: (Question & { focus?: string })[]
  analyses?: AnswerAnalysis[]
  overall: number
  resumeFitScore?: number | null
  fresher?: boolean
}): ReportPillar[] {
  const qs = input.questions ?? []
  const ans = input.analyses ?? []
  const planned = input.fresher ? 6 : 7

  let domainPts = 0
  let reasoningPts = 0
  let executionPts = 0
  let poisePts = 0
  let activeTurns = 0

  for (let i = 0; i < ans.length; i++) {
    const a = ans[i]!
    const q = qs[i]
    const focus = String(q?.focus || '').toLowerCase()
    if (focus === 'structured-closing' || focus === 'pending-closing') continue

    const answerText = String(a.answer || '').trim()
    const base = Number(a.score || 0)
    const rPrimary = rubricScore(a.rubrics, 'correctness') ?? base
    const rSubstance = rubricScore(a.rubrics, 'depth') ?? base
    const rFlow = rubricScore(a.rubrics, 'communication') ?? base
    const rFit = rubricScore(a.rubrics, 'roleSkillsFit') ?? input.resumeFitScore ?? base

    const cat = String(q?.category || a.category || '').toLowerCase()
    const isTech = cat.includes('tech') || focus.includes('theory') || focus.includes('skill') || focus.includes('jd')
    const isProj = cat.includes('exp') || focus.includes('proj') || cat.includes('problem')

    const [rAdj, eAdj, pAdj] = answerSignalAdjustments(answerText)
    let domainTurn = isTech
      ? 0.45 * rPrimary + 0.3 * rFit + 0.25 * base
      : 0.35 * rPrimary + 0.35 * rFit + 0.3 * base
    let reasoningTurn =
      isTech || isProj
        ? 0.42 * rPrimary + 0.36 * rSubstance + 0.22 * base + rAdj
        : 0.38 * rPrimary + 0.32 * rSubstance + 0.3 * rFlow + rAdj
    let executionTurn = isProj
      ? 0.48 * rSubstance + 0.28 * rFit + 0.24 * base + eAdj
      : 0.42 * rSubstance + 0.33 * rPrimary + 0.25 * base + eAdj
    let poiseTurn = 0.52 * rFlow + 0.28 * base + 0.2 * rSubstance + pAdj

    if (!answerText) {
      domainTurn = 0
      reasoningTurn = 0
      executionTurn = 0
      poiseTurn = 0
    }

    activeTurns += 1
    domainPts += Math.max(0, Math.min(100, domainTurn))
    reasoningPts += Math.max(0, Math.min(100, reasoningTurn))
    executionPts += Math.max(0, Math.min(100, executionTurn))
    poisePts += Math.max(0, Math.min(100, poiseTurn))
  }

  if (activeTurns === 0) {
    const baseOverall = clamp100(input.overall)
    return REPORT_PILLARS.map((p) => ({ ...p, score: baseOverall }))
  }

  const coverage = Math.min(1, activeTurns / Math.max(planned, 1))
  const coverageFactor = activeTurns < planned ? 0.35 + 0.65 * coverage : 1
  const fitAnchor = input.resumeFitScore ?? input.overall
  const overallAnchor = input.overall

  const scores: Record<ReportPillarId, number> = {
    domain_command: clamp100((domainPts / activeTurns) * coverageFactor * 0.85 + fitAnchor * 0.15 * coverage),
    analytical_thinking: clamp100((reasoningPts / activeTurns) * coverageFactor * 0.88 + overallAnchor * 0.12),
    applied_execution: clamp100((executionPts / activeTurns) * coverageFactor * 0.86 + fitAnchor * 0.14 * coverage),
    narrative_poise: clamp100((poisePts / activeTurns) * coverageFactor * 0.9 + overallAnchor * 0.1),
  }

  return REPORT_PILLARS.map((p) => ({ ...p, score: scores[p.id] }))
}

/**
 * Ensures any InterviewResult (fresh or legacy stored in localStorage/DB) always yields
 * the four fresh report pillars and never leaks legacy internal rubric titles into reports.
 */
export function resolveReportDimensions(result: InterviewResult | null | undefined): ReportPillar[] {
  if (!result) {
    return REPORT_PILLARS.map((p) => ({ ...p, score: 0 }))
  }

  const existingFresh = (result.categories || []).filter((c) => isFreshReportPillarLabel(c.label))
  if (existingFresh.length === REPORT_PILLARS.length) {
    return REPORT_PILLARS.map((p) => {
      const hit = existingFresh.find((c) => c.label.toLowerCase() === p.label.toLowerCase())
      return { ...p, score: clamp100(hit?.score ?? result.overall) }
    })
  }

  if (Array.isArray(result.answers) && result.answers.length > 0) {
    return analyzeReportDimensions({
      analyses: result.answers,
      overall: result.overall,
      resumeFitScore: result.resumeFitScore ?? null,
    })
  }

  // Legacy summary-only results without per-answer detail: derive four cohesive pillar estimates from overall & categories.
  const validCats = (result.categories || []).filter((c) => Number.isFinite(c.score))
  const legacyAvg =
    validCats.length > 0
      ? validCats.reduce((sum, c) => sum + Number(c.score), 0) / validCats.length
      : result.overall
  const anchor = clamp100(0.65 * (result.overall ?? 0) + 0.35 * legacyAvg)
  const fit = clamp100(result.resumeFitScore ?? anchor)

  return [
    { ...REPORT_PILLARS[0], score: clamp100(anchor * 0.72 + fit * 0.28) },
    { ...REPORT_PILLARS[1], score: clamp100(anchor) },
    { ...REPORT_PILLARS[2], score: clamp100(anchor * 0.85 + fit * 0.15) },
    { ...REPORT_PILLARS[3], score: clamp100(anchor * 0.92 + (validCats[validCats.length - 1]?.score ?? anchor) * 0.08) },
  ]
}
