import type { AnswerAnalysis, InterviewResult } from './store'

export function buildQaRowsFromInterview(result: InterviewResult) {
  return result.answers.map((a, i) => {
    const extended = a as AnswerAnalysis & {
      topic?: string
      performance?: string
    }
    const fb = a.score
    const stars = '★'.repeat(Math.max(1, Math.round(fb / 20))).padEnd(5, '☆')
    const topic =
      extended.topic ||
      result.categories[i % Math.max(result.categories.length, 1)]?.label ||
      'Interview'
    return {
      index: i + 1,
      topic,
      question: a.question,
      questionScore: fb,
      stars,
      feedback: a.feedback,
      performance: extended.performance,
    }
  })
}
