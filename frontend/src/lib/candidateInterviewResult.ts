import type { InterviewResult } from './store'
import { isFreshReportPillarLabel, resolveReportDimensions } from './reportDimensions'

/** Remove recruiter-only proctoring evidence and internal scoring mechanics from copies shown to candidates. */
export function stripProctoringForCandidateView(result: InterviewResult): InterviewResult {
  const next: InterviewResult = { ...result }

  if (result.integrity) {
    const {
      proctoring: _p,
      flaggedSections: _f,
      logs: _l,
      ...rest
    } = result.integrity as typeof result.integrity & {
      proctoring?: unknown
      flaggedSections?: unknown
    }
    void _p
    void _f
    void _l
    next.integrity = Object.keys(rest).length ? { ...rest } : undefined
  }

  if (Array.isArray(result.answers)) {
    next.answers = result.answers.map((a) => {
      const { rubrics: _r, ...safe } = a as typeof a & { scoringProfile?: unknown; rubricSource?: unknown }
      delete safe.scoringProfile
      delete safe.rubricSource
      void _r
      return safe
    })
  }

  const ext = next as InterviewResult & {
    roleSkillsAnalysis?: unknown
  }
  if (ext.scoreModel && typeof ext.scoreModel === 'object') {
    const safeModel: Record<string, unknown> = {}
    if ('answeredQuestions' in ext.scoreModel) safeModel.answeredQuestions = ext.scoreModel.answeredQuestions
    if ('plannedQuestions' in ext.scoreModel) safeModel.plannedQuestions = ext.scoreModel.plannedQuestions
    ext.scoreModel = Object.keys(safeModel).length
      ? (safeModel as unknown as InterviewResult['scoreModel'])
      : undefined
  }
  delete ext.roleSkillsAnalysis

  const hasFresh =
    Array.isArray(next.categories) &&
    next.categories.length === 4 &&
    next.categories.every((c) => isFreshReportPillarLabel(c.label))
  if (!hasFresh) {
    next.categories = resolveReportDimensions(next).map((p) => ({ label: p.label, score: p.score }))
  }

  if (next.scorecard) {
    const rawCs = next.scorecard.careerScore
    const normalizedCareer =
      typeof rawCs === 'number' && rawCs > 100 ? Math.min(100, Math.round(rawCs / 10)) : rawCs
    next.scorecard = {
      ...next.scorecard,
      careerScore: normalizedCareer,
    }
  }

  return next
}
