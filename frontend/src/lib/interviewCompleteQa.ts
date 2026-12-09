import type { InterviewFinishQaItem } from './interviewFinishJob'
import { UNANSWERED_ANSWER_LABEL } from './interviewFinish'
import type { AnswerAnalysis, InterviewResult } from './store'

export type QaCategoryTone = 'technical' | 'problem' | 'experience' | 'communication' | 'neutral'

export type CompleteQaRow = {
  index: number
  category: string
  categoryTone: QaCategoryTone
  question: string
  answer: string
  answered: boolean
}

const CATEGORY_ALIASES: Record<string, string> = {
  tech: 'Technical',
  technical: 'Technical',
  'problem solving': 'Problem Solving',
  problem_solving: 'Problem Solving',
  'problem-solving': 'Problem Solving',
  communication: 'Communication',
  comm: 'Communication',
  experience: 'Experience',
  behavioral: 'Behavioral',
  behavioural: 'Behavioral',
}

const PROFILE_TO_CATEGORY: Record<string, string> = {
  technical: 'Technical',
  project: 'Experience',
  experience: 'Experience',
  situational: 'Problem Solving',
  stakeholder: 'Problem Solving',
  opening_generic: 'Communication',
  opening: 'Communication',
  behavioral: 'Behavioral',
}

function capitalizeWord(value: string): string {
  const cleaned = value.trim()
  if (!cleaned) return ''
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1)
}

export function normalizeQuestionCategory(options: {
  category?: string | null
  scoreModelType?: 'technical' | 'other' | null
  scoringProfile?: string | null
  topic?: string | null
}): string {
  const rawCat = String(options.category ?? '').trim()
  if (rawCat) {
    return CATEGORY_ALIASES[rawCat.toLowerCase()] ?? capitalizeWord(rawCat)
  }
  if (options.scoreModelType === 'technical') {
    return 'Technical'
  }
  const profileKey = String(options.scoringProfile ?? '').trim().toLowerCase()
  if (profileKey && PROFILE_TO_CATEGORY[profileKey]) {
    return PROFILE_TO_CATEGORY[profileKey]
  }
  const rawTopic = String(options.topic ?? '').trim()
  if (rawTopic && rawTopic.toLowerCase() !== 'interview') {
    const low = rawTopic.toLowerCase()
    if (low.includes('about yourself') || low === 'closing') return 'Communication'
    if (low.includes('project') || low.includes('prior employer')) return 'Experience'
    return CATEGORY_ALIASES[low] ?? capitalizeWord(rawTopic)
  }
  return 'General'
}

export function formatQaAnswer(raw: string | null | undefined): { answer: string; answered: boolean } {
  const cleaned = String(raw ?? '').trim()
  if (!cleaned || cleaned.toLowerCase() === UNANSWERED_ANSWER_LABEL.toLowerCase()) {
    return { answer: 'No response provided', answered: false }
  }
  return { answer: cleaned, answered: true }
}

export function categoryBadgeTone(category: string): QaCategoryTone {
  const low = category.trim().toLowerCase()
  if (low === 'technical' || low === 'tech') return 'technical'
  if (low.includes('problem')) return 'problem'
  if (low === 'experience') return 'experience'
  if (low === 'communication' || low.startsWith('behav')) return 'communication'
  return 'neutral'
}

type ExtendedAnswer = AnswerAnalysis & {
  category?: string
  scoringProfile?: string
}

export function buildInterviewCompleteQaRows(
  result: InterviewResult | null,
  fallbackQa?: InterviewFinishQaItem[],
): CompleteQaRow[] {
  const fallbackList = fallbackQa ?? []
  if (result?.answers?.length) {
    const scoreRows = result.scoreModel?.rows ?? []
    const scorecardRows = result.scorecard?.qaRows ?? []
    const out: CompleteQaRow[] = []
    for (let i = 0; i < result.answers.length; i += 1) {
      const a = result.answers[i] as ExtendedAnswer
      const fb = fallbackList[i]
      const question = String(a?.question || fb?.question || scorecardRows[i]?.question || '').trim()
      if (!question) continue
      const scRow = scorecardRows[i] as { category?: string; topic?: string } | undefined
      const category = normalizeQuestionCategory({
        category: a.category || scRow?.category || fb?.category,
        scoreModelType: scoreRows[i]?.type ?? null,
        scoringProfile: a.scoringProfile ?? null,
        topic: a.topic || scRow?.topic || fb?.topic,
      })
      const { answer, answered } = formatQaAnswer(a.answer ?? fb?.answer)
      out.push({
        index: out.length + 1,
        category,
        categoryTone: categoryBadgeTone(category),
        question,
        answer,
        answered,
      })
    }
    return out
  }

  const out: CompleteQaRow[] = []
  for (const item of fallbackList) {
    const question = String(item?.question || '').trim()
    if (!question) continue
    const category = normalizeQuestionCategory({
      category: item.category,
      topic: item.topic,
    })
    const { answer, answered } = formatQaAnswer(item.answer)
    out.push({
      index: out.length + 1,
      category,
      categoryTone: categoryBadgeTone(category),
      question,
      answer,
      answered,
    })
  }
  return out
}
