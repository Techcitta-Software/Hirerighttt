/**
 * Fully local resume interview agent — no network / API / LLM.
 * Reads profile + resume text and builds questions + scores answers in-browser.
 */

import { scoreInterview, type Question } from './interviewEngine'
import { classifyQuestionScoringProfile, scoreAnswerRubrics } from './interviewRubrics'
import { computeRoleSkillsFit } from './roleSkillsFitScoring'
import { getSkillsForRole } from './roleSkillStore'
import { resolveExactInterviewRole } from './interviewQuestionPlan'
import { computeWeightedScore, isFresherProfile } from './interviewWeighting'
import { analyzeReportDimensions } from './reportDimensions'
import type { InterviewResult, SavedProfile } from './store'
import { candidateFullName, getUser, resolveCandidateName } from './store'
import type { IntegritySnapshot } from './interviewAgentClient'

const STOP = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'have', 'been', 'were',
  'been', 'your', 'into', 'over', 'under', 'about', 'using', 'used', 'work',
  'working', 'experience', 'skilled', 'skills', 'responsible', 'team', 'project',
  'projects', 'company', 'role', 'years', 'year', 'month', 'months',
])

function unique(items: string[]) {
  return [...new Set(items.map((s) => s.trim()).filter(Boolean))]
}

/** Pull likely tech / tool tokens from resume body. */
function extractTokensFromResume(resumeText: string, knownSkills: string[]): string[] {
  const text = resumeText || ''
  const lower = text.toLowerCase()
  const fromKnown = knownSkills.filter((s) => lower.includes(s.toLowerCase()))

  const techHits =
    text.match(
      /\b(?:React(?:\.js)?|Next\.js|Node(?:\.js)?|TypeScript|JavaScript|Python|Java|Kotlin|Swift|Go|Golang|Rust|C\+\+|C#|\.NET|SQL|PostgreSQL|MySQL|MongoDB|Redis|AWS|Azure|GCP|Docker|Kubernetes|Kafka|GraphQL|REST|Django|Flask|Spring|Angular|Vue(?:\.js)?|Tailwind|Figma|Excel|Power BI|TensorFlow|PyTorch|Spark|Hadoop|Linux|Git|CI\/CD|Selenium|Jest|Cypress)\b/gi,
    ) || []

  return unique([...fromKnown, ...techHits]).slice(0, 12)
}

function extractCompanies(profile: SavedProfile | null, resumeText: string): string[] {
  const fromJobs = (profile?.workExperiences || [])
    .map((w) => w.company)
    .filter(Boolean) as string[]
  const fromResume =
    resumeText.match(
      /(?:at|@|,\s*)([A-Z][A-Za-z0-9&.\- ]{2,40}(?:Pvt\.?\s*Ltd\.?|Inc\.?|LLC|Ltd\.?|Technologies|Solutions|Systems|Labs)?)/g,
    ) || []
  const cleaned = fromResume
    .map((m) => m.replace(/^at\s+|^@\s+|,\s*/i, '').trim())
    .filter((c) => c.length > 2 && !STOP.has(c.toLowerCase()))
  return unique([...fromJobs, ...cleaned]).slice(0, 6)
}

function extractProjectLines(resumeText: string): string[] {
  const lines = resumeText
    .split(/\n|[•●▪‣]/)
    .map((l) => l.trim())
    .filter((l) => l.length > 28 && l.length < 220)
  const projectish = lines.filter((l) =>
    /\b(built|developed|designed|implemented|created|led|improved|reduced|increased|migrated|deployed|launched)\b/i.test(
      l,
    ),
  )
  return unique(projectish).slice(0, 5)
}

function seededHash(seed: string, salt: string): number {
  const input = `${seed}|${salt}`
  let h = 2166136261
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

function pickVariant<T>(items: T[], seed: string, salt: string): T {
  return items[seededHash(seed, salt) % items.length]
}

function rotateWithSeed<T>(items: T[], seed: string, salt: string): T[] {
  if (items.length <= 1) return [...items]
  const offset = seededHash(seed, salt) % items.length
  return [...items.slice(offset), ...items.slice(0, offset)]
}

export function buildResumeInterviewQuestions(
  role: string,
  level: string,
  profile: SavedProfile | null,
  jobDescription?: string,
  seed?: string,
): Question[] {
  const varietySeed = seed || `${Date.now()}-${Math.random().toString(36).slice(2)}`
  const fullName = (profile ? resolveCandidateName(profile, getUser()) : candidateFullName()).trim().replace(/\s+/g, ' ')
  const name = fullName && fullName !== 'Candidate' ? fullName : 'there'
  const resumeText = profile?.resumeText || ''
  const skills = rotateWithSeed(extractTokensFromResume(resumeText, profile?.skills || []), varietySeed, 'skills')
  const companies = rotateWithSeed(extractCompanies(profile, resumeText), varietySeed, 'companies')
  const projects = rotateWithSeed(extractProjectLines(resumeText), varietySeed, 'projects')
  const achievements = rotateWithSeed((profile?.achievements || []).filter(Boolean), varietySeed, 'achievements')
  const workList = rotateWithSeed(
    (profile?.workExperiences || []).filter((w) => w.jobTitle || w.company),
    varietySeed,
    'work',
  )
  const job = workList[0]
  const targetRole = profile?.currentRole || role

  const jdSnippet = (jobDescription || '').trim()
  const jdKeywords = jdSnippet
    ? rotateWithSeed(
        unique(
          jdSnippet
            .split(/\W+/)
            .filter((w) => w.length > 3 && !STOP.has(w.toLowerCase())),
        ).slice(0, 8),
        varietySeed,
        'jd',
      )
    : []

  const questions: Question[] = []

  if (jdSnippet) {
    questions.push({
      text: pickVariant(
        [
          `${name}, considering the Job Description requirement for ${targetRole} (${level}), summarize your background in 90 seconds — how does your experience align with what this role needs?`,
          `${name}, looking at your resume alongside this ${targetRole} role, what thread in your background best prepares you for the responsibilities here?`,
          `Take me through your journey into ${targetRole}, ${name} — which part of your recent work connects most directly to what this team is hiring for?`,
        ],
        varietySeed,
        'jd-open',
      ),
      category: 'Communication',
      keywords: unique([
        'experience',
        'project',
        'skill',
        'role',
        targetRole.toLowerCase(),
        ...jdKeywords.slice(0, 4).map((k) => k.toLowerCase()),
      ]),
      hint: 'Connect your strongest skills directly to the key requirements of this JD.',
    })

    questions.push({
      text: pickVariant(
        [
          `The Job Description highlights specific technical competencies in ${jdKeywords.slice(0, 3).join(', ') || targetRole}. Describe a real project where you used these skills or similar tools to deliver a production system.`,
          `In a role centered on ${jdKeywords.slice(0, 2).join(' and ') || targetRole}, what architecture or implementation trade-offs have you navigated on a real project?`,
          `Looking at ${jdKeywords[0] || targetRole} from this Job Description, walk me through how you applied it in practice and what pitfalls you had to avoid.`,
        ],
        varietySeed,
        'jd-tech',
      ),
      category: 'Technical',
      keywords: unique([
        targetRole.toLowerCase(),
        ...jdKeywords.map((k) => k.toLowerCase()),
        ...skills.map((s) => s.toLowerCase()),
      ]),
      hint: 'Name the tool/skill from the JD, the project context, and your technical solution.',
    })

    if (projects[0]) {
      questions.push({
        text: pickVariant(
          [
            `Looking at your resume project: “${projects[0].slice(0, 140)}” — how did you solve technical challenges in that project that prepare you for the responsibilities in this JD?`,
            `On your resume you mention: “${projects[0].slice(0, 140)}”. What was the trickiest bottleneck or design decision there, and how does it carry over to this role?`,
          ],
          varietySeed,
          'jd-proj',
        ),
        category: 'Problem Solving',
        keywords: unique([
          'challenge',
          'solution',
          'impact',
          'built',
          ...skills.slice(0, 3).map((s) => s.toLowerCase()),
        ]),
        hint: 'Walk through situation → task → action → outcome.',
      })
    } else if (job) {
      questions.push({
        text: `In your role as ${job.jobTitle || 'Engineer'} at ${job.company || 'your previous team'}, what was a major problem you solved that demonstrates the expertise required for this JD?`,
        category: 'Problem Solving',
        keywords: ['problem', 'solution', 'result', 'impact', 'delivered'],
        hint: 'Highlight problem solving and measurable business impact.',
      })
    } else {
      questions.push({
        text: `Describe a complex technical challenge related to ${targetRole} that you solved end-to-end. How does your solution match the standards of this Job Description?`,
        category: 'Problem Solving',
        keywords: ['challenge', 'solution', 'approach', 'built', 'result'],
        hint: 'Use the STAR format: Situation, Task, Action, Result.',
      })
    }

    if (achievements[0]) {
      questions.push({
        text: `You achieved: “${achievements[0].slice(0, 140)}”. How did you personally drive this outcome, and how will you replicate that success in this ${targetRole} position?`,
        category: 'Experience',
        keywords: ['result', 'driven', 'outcome', 'impact', 'delivered'],
        hint: 'Quantify your contribution and connect it to the new role.',
      })
    } else {
      questions.push({
        text: `What is the most technical or high-impact project you have delivered, and how does it demonstrate your readiness for this ${level} ${targetRole} JD?`,
        category: 'Experience',
        keywords: ['impact', 'delivered', 'project', 'result', 'scale'],
        hint: 'Focus on scale, technical depth, and tangible outcomes.',
      })
    }

    questions.push({
      text: pickVariant(
        [
          `Based on this Job Description and your profile, what key area do you plan to master in your first 90 days as a ${targetRole}?`,
          `If you step into this ${targetRole} role next week, what is the first technical area or workflow you would inspect and improve in your first 90 days?`,
        ],
        varietySeed,
        'jd-90',
      ),
      category: 'Communication',
      keywords: ['grow', 'learn', 'first 90 days', 'impact', 'plan'],
      hint: 'Show initiative, fast onboarding, and clear learning goals.',
    })

    return questions
  }

  questions.push({
    text: resumeText
      ? pickVariant(
          [
            `${name}, I read your resume for ${targetRole}. Summarize your background in about a minute — what should a hiring manager remember?`,
            `${name}, looking over your background for ${targetRole}, what experiences or projects have shaped how you work today?`,
            `Walk me through your journey into ${targetRole}, ${name} — what part of your recent work are you proudest of?`,
          ],
          varietySeed,
          'open',
        )
      : `${name}, introduce yourself for the ${targetRole} track (${level}). What stands out from your experience?`,
    category: 'Communication',
    keywords: unique([
      'experience',
      'project',
      'skill',
      'built',
      targetRole.toLowerCase(),
      ...skills.slice(0, 4).map((s) => s.toLowerCase()),
    ]),
    hint: 'Background → top skills → one concrete win from your resume.',
  })

  if (skills[0]) {
    questions.push({
      text: pickVariant(
        [
          `Your resume highlights ${skills.slice(0, 3).join(', ')}. Walk me through a real project where you used ${skills[0]} — what you built, your role, and the result.`,
          `I see ${skills[0]} on your resume. Tell me about a non-trivial technical decision or trade-off you made using ${skills[0]} in production.`,
          `Focusing on ${skills[0]} from your resume, how did you debug a hard issue or scale it in one of your projects?`,
        ],
        varietySeed,
        'skill-0',
      ),
      category: 'Technical',
      keywords: unique([
        skills[0].toLowerCase(),
        ...(skills[1] ? [skills[1].toLowerCase()] : []),
        'project',
        'built',
        'result',
        'impact',
      ]),
      hint: 'Name the skill, the project, your actions, and a metric.',
    })
  } else {
    questions.push({
      text: `What is your strongest technical skill for a ${role} role, and how have you applied it in a real project?`,
      category: 'Technical',
      keywords: ['skill', 'project', 'built', 'result', role.toLowerCase()],
      hint: 'Pick one skill and give a production example.',
    })
  }

  if (projects[0]) {
    questions.push({
      text: pickVariant(
        [
          `On your resume you mention: “${projects[0].slice(0, 150)}”. What was the hardest part, and how did you solve it?`,
          `Looking at your work on “${projects[0].slice(0, 140)}”, how did you test, validate, and ship your changes reliably?`,
          `In “${projects[0].slice(0, 140)}”, what architectural or implementation change would you make if you rebuilt it today?`,
        ],
        varietySeed,
        'proj-0',
      ),
      category: 'Problem Solving',
      keywords: unique([
        'problem',
        'solution',
        'approach',
        'result',
        'challenge',
        ...projects[0]
          .toLowerCase()
          .split(/\W+/)
          .filter((w) => w.length > 4 && !STOP.has(w))
          .slice(0, 5),
      ]),
      hint: 'STAR: situation → task → action → result.',
    })
  } else if (job) {
    questions.push({
      text: `At ${job.company || 'your last role'} as ${job.jobTitle || 'a contributor'}, what was the toughest problem you owned end-to-end?`,
      category: 'Problem Solving',
      keywords: unique([
        'problem',
        'solution',
        'approach',
        'result',
        ...(job.company ? [job.company.toLowerCase()] : []),
      ]),
      hint: 'Be specific about your ownership and the outcome.',
    })
  } else {
    questions.push({
      text: 'Describe a challenging problem from your experience and how you solved it step by step.',
      category: 'Problem Solving',
      keywords: ['problem', 'solution', 'approach', 'result', 'impact'],
      hint: 'Use STAR and include a measurable result.',
    })
  }

  if (achievements[0]) {
    questions.push({
      text: `You listed this achievement: “${achievements[0].slice(0, 140)}”. How did you personally drive that result?`,
      category: 'Experience',
      keywords: ['result', 'impact', 'led', 'improved', 'metric'],
      hint: 'Your contribution vs the team, plus a metric.',
    })
  } else if (companies[0] && skills[1]) {
    questions.push({
      text: pickVariant(
        [
          `How did you use ${skills[1]} while working${companies[0] ? ` at ${companies[0]}` : ''}? Give one concrete example.`,
          `At ${companies[0]}, what problem forced you to go deep on ${skills[1]}, and what outcome did it produce?`,
        ],
        varietySeed,
        'exp-skill',
      ),
      category: 'Experience',
      keywords: unique([
        skills[1].toLowerCase(),
        companies[0].toLowerCase(),
        'example',
        'project',
        'result',
      ]),
      hint: 'Tie the skill to a workplace example.',
    })
  } else if (skills[1]) {
    questions.push({
      text: pickVariant(
        [
          `Compare your depth in ${skills[0]} versus ${skills[1]}. Give an example that proves the difference.`,
          `Tell me about a project where you combined ${skills[1]} with the rest of your stack — what worked well and what broke?`,
        ],
        varietySeed,
        'skill-1',
      ),
      category: 'Experience',
      keywords: unique([
        skills[0].toLowerCase(),
        skills[1].toLowerCase(),
        'example',
        'depth',
        'project',
      ]),
      hint: 'Contrast two resume skills with proof.',
    })
  } else {
    questions.push({
      text: 'Tell me about a time you delivered under a tight deadline. What did you prioritize and what shipped?',
      category: 'Experience',
      keywords: ['deadline', 'priority', 'deliver', 'shipped', 'plan'],
      hint: 'Priorities, trade-offs, and the outcome.',
    })
  }

  questions.push({
    text: skills[0]
      ? pickVariant(
          [
            `Based on your resume, how would you apply ${skills[0]} in the first 90 days as a ${role}, and what would you learn next?`,
            `Looking at your background with ${skills[0]}, what impact would you aim to deliver in your first 90 days as a ${role}?`,
          ],
          varietySeed,
          'growth',
        )
      : `Where do you want to grow as a ${role} over the next two years, based on your experience so far?`,
    category: 'Communication',
    keywords: unique([
      'grow',
      'learn',
      'goal',
      'plan',
      ...(skills[0] ? [skills[0].toLowerCase()] : []),
    ]),
    hint: 'Tie growth to skills already on your resume.',
  })

  // Optional 6th deep-dive if resume has another project line
  if (projects[1] && questions.length < 6) {
    questions.push({
      text: pickVariant(
        [
          `Another line from your resume: “${projects[1].slice(0, 140)}”. What was your exact contribution?`,
          `You also worked on “${projects[1].slice(0, 140)}”. How did you measure whether it succeeded?`,
        ],
        varietySeed,
        'proj-1',
      ),
      category: 'Technical',
      keywords: unique([
        'contribution',
        'built',
        'designed',
        'result',
        ...projects[1]
          .toLowerCase()
          .split(/\W+/)
          .filter((w) => w.length > 4 && !STOP.has(w))
          .slice(0, 4),
      ]),
      hint: 'Be precise about what YOU did.',
    })
  }

  return questions.slice(0, 6)
}

function resumeFitScore(
  answers: string[],
  profile: SavedProfile | null,
): number {
  const resumeText = (profile?.resumeText || '').toLowerCase()
  const skills = extractTokensFromResume(resumeText, profile?.skills || [])
  const joined = answers.join(' ').toLowerCase()
  if (!skills.length && !resumeText) return 50
  const hits = skills.filter((s) => joined.includes(s.toLowerCase())).length
  const companyHits = extractCompanies(profile, profile?.resumeText || '').filter((c) =>
    joined.includes(c.toLowerCase()),
  ).length
  return Math.min(
    100,
    Math.round((hits / Math.max(Math.min(skills.length, 5), 1)) * 70 + companyHits * 8 + 10),
  )
}

export function runLocalInterviewScore(options: {
  role: string
  level: string
  questions: Question[]
  answers: string[]
  profile: SavedProfile | null
  integrity: IntegritySnapshot
}): InterviewResult {
  const skills = options.profile?.skills ?? []
  const exactRole = resolveExactInterviewRole(options.profile, options.role)
  const requiredRoleSkills = getSkillsForRole(exactRole)
  const ctx = {
    skills,
    resumeSnippet: options.profile?.resumeText?.slice(0, 4000) ?? '',
  }
  const rubricAnswers = options.questions.map((q, i) => {
    const extended = q as Question & { scoringProfile?: string; focus?: string; topic?: string }
    const { rubrics, score, scoringProfile } = scoreAnswerRubrics(
      extended,
      options.answers[i] ?? '',
      skills,
      { ctx, requiredRoleSkills },
    )
    return {
      question: q.text,
      answer: options.answers[i] ?? '',
      score,
      wordCount: (options.answers[i] ?? '').split(/\s+/).filter(Boolean).length,
      keywordsHit: q.keywords.filter((k) =>
        (options.answers[i] ?? '').toLowerCase().includes(k.toLowerCase()),
      ),
      feedback:
        score >= 75
          ? 'Strong answer for this question type.'
          : score >= 55
            ? 'Solid — add one concrete example or tool name to score higher.'
            : 'Expand and stay on the exact question asked.',
      topic: extended.topic ?? q.category,
      scoringProfile: scoringProfile ?? classifyQuestionScoringProfile(extended),
      rubrics,
      performance: score >= 80 ? 'Strong' : score >= 65 ? 'Good' : score >= 45 ? 'Fair' : 'Needs work',
    }
  })

  // Same rule as the API (offline fallback only): resume evidence + skills demonstrated in well-scored answers.
  const roleSkillsAnalysis = computeRoleSkillsFit(
    ctx,
    requiredRoleSkills,
    options.questions as { text?: string; topic?: string }[],
    options.answers,
    rubricAnswers.map((a) => a.score),
  )
  const fit0 = requiredRoleSkills.length ? roleSkillsAnalysis.fitScore : resumeFitScore(options.answers, options.profile)
  // Each question carries a fixed share of the score (technical 15%, others 10%); the rest is role fit.
  const weighted = computeWeightedScore({
    questions: options.questions,
    analyses: rubricAnswers,
    fresher: isFresherProfile(options.profile),
    roleFitScore: fit0,
  })
  const overall = weighted.overall
  const pillars = analyzeReportDimensions({
    questions: options.questions as (Question & { focus?: string })[],
    analyses: rubricAnswers,
    overall,
    resumeFitScore: fit0,
    fresher: isFresherProfile(options.profile),
  })
  const categories = pillars.map((p) => ({ label: p.label, score: p.score }))

  const scored = scoreInterview(
    options.role,
    options.level,
    options.questions,
    options.answers,
    {
      skills,
      profileRole: options.profile?.currentRole,
      experienceLabel: options.profile?.totalExperience,
    },
  )

  const fit = requiredRoleSkills.length ? roleSkillsAnalysis.fitScore : resumeFitScore(options.answers, options.profile)
  const strengths = [...scored.strengths]
  const improvements = [...scored.improvements]
  if (fit >= 70) strengths.unshift('Answers align well with skills/projects on your resume.')
  else improvements.unshift('Reference more tools and projects that appear on your resume.')

  const poiseAvg = categories.find((c) => c.label === 'Narrative Poise')?.score ?? 0
  if (poiseAvg >= 75) strengths.unshift('Responses are clear, structured, and easy to follow.')

  return {
    ...scored,
    overall,
    scoreModel: weighted.model,
    categories,
    answers: rubricAnswers,
    resumeFitScore: fit,
    roleSkillsAnalysis,
    strengths: strengths.slice(0, 6),
    improvements: improvements.slice(0, 6),
    integrity: options.integrity,
    agent: 'local-resume-agent',
    scoring: {
      mode: 'heuristic',
      reliable: false,
      notice:
        'Provisional score: the AI evaluator could not be reached, so this result uses basic on-device checks and should be reviewed by a person.',
    },
  }
}
