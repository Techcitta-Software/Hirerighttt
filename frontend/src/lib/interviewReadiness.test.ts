import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { initialFormData, createEmptyExperience } from '../data/wizard'
import type { SavedProfile, User } from './store'
import {
  MIN_RESUME_TEXT_CHARS,
  evaluateInterviewReadiness,
  hasValidResumeForInterview,
  missingInterviewOnboardingTasks,
} from './interviewReadiness'
import {
  clearCrossAccountSessionFlags,
  markExistingUserLoginSession,
  markNewSignupSession,
} from './onboardingProgress'

function memoryStorage() {
  const map = new Map<string, string>()
  return {
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => void map.set(k, String(v)),
    removeItem: (k: string) => void map.delete(k),
    clear: () => map.clear(),
    key: () => null,
    get length() {
      return map.size
    },
  }
}

function makeProfile(overrides: Partial<SavedProfile> = {}): SavedProfile {
  return {
    ...initialFormData,
    resumeName: null,
    updatedAt: '2026-10-16T00:00:00.000Z',
    completedSteps: 0,
    ...overrides,
  }
}

const VALID_RESUME = 'Senior React and Python engineer building cloud APIs and microservices over 4 years.'

const CANDIDATE_USER: User = {
  id: 'u-1',
  name: 'Asha Rao',
  email: 'asha@example.com',
  role: 'jobseeker',
  createdAt: '2026-10-16T00:00:00.000Z',
}

describe('interviewReadiness: resume & onboarding gate', () => {
  beforeEach(() => {
    vi.stubGlobal('sessionStorage', memoryStorage())
    vi.stubGlobal('localStorage', memoryStorage())
    clearCrossAccountSessionFlags()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('requires at least MIN_RESUME_TEXT_CHARS (30) chars of resume text', () => {
    expect(MIN_RESUME_TEXT_CHARS).toBe(30)
    expect(hasValidResumeForInterview(null)).toBe(false)
    expect(hasValidResumeForInterview(makeProfile({ resumeText: '   '.repeat(15) }))).toBe(false)
    expect(hasValidResumeForInterview(makeProfile({ resumeText: 'a'.repeat(29) }))).toBe(false)
    expect(hasValidResumeForInterview(makeProfile({ resumeText: 'a'.repeat(30) }))).toBe(true)
    expect(hasValidResumeForInterview(null, VALID_RESUME)).toBe(true)
  })

  it('lists all incomplete onboarding tasks when profile is blank', () => {
    expect(missingInterviewOnboardingTasks(null)).toEqual([
      'Upload your resume',
      'Target role',
      'Years of experience',
      'At least one core skill',
      'Work history (or confirm no prior experience)',
    ])
  })

  it('accepts noPriorWorkExperience or Fresher band for work history', () => {
    const fresher = makeProfile({
      resumeText: VALID_RESUME,
      currentRole: 'Frontend Developer',
      totalExperience: 'Fresher / 0 years',
      skills: ['React.js'],
      noPriorWorkExperience: false,
      workExperiences: [],
    })
    expect(missingInterviewOnboardingTasks(fresher)).toEqual([])

    const experienced = makeProfile({
      resumeText: VALID_RESUME,
      currentRole: 'Backend Developer',
      totalExperience: '3 – 5 Years',
      skills: ['Python'],
      workExperiences: [
        {
          ...createEmptyExperience(),
          jobTitle: 'Backend Engineer',
          company: 'Acme Cloud',
        },
      ],
    })
    expect(missingInterviewOnboardingTasks(experienced)).toEqual([])
  })

  it('blocks interview and directs new signup to onboarding when resume is missing', () => {
    markNewSignupSession(CANDIDATE_USER.email)
    const profile = makeProfile({
      completedSteps: 0,
      currentRole: 'Software Engineer',
      skills: ['Python'],
    })

    const res = evaluateInterviewReadiness({ profile, user: CANDIDATE_USER })
    expect(res.ready).toBe(false)
    if (!res.ready) {
      expect(res.reason).toBe('missing_resume')
      expect(res.redirectTo).toBe('/onboarding?step=1')
      expect(res.missingTasks).toContain('Upload your resume')
    }
  })

  it('blocks existing user on dashboard who lacks a resume and sends them to /profile#resume', () => {
    markExistingUserLoginSession(CANDIDATE_USER.email)
    const profile = makeProfile({
      completedSteps: 5,
      currentRole: 'Software Engineer',
      skills: ['Python'],
      noPriorWorkExperience: true,
    })

    const res = evaluateInterviewReadiness({ profile, user: CANDIDATE_USER })
    expect(res.ready).toBe(false)
    if (!res.ready) {
      expect(res.reason).toBe('missing_resume')
      expect(res.redirectTo).toBe('/profile#resume')
    }
  })

  it('blocks interview when resume exists but core onboarding tasks are missing', () => {
    markNewSignupSession(CANDIDATE_USER.email)
    const profile = makeProfile({
      completedSteps: 0,
      resumeText: VALID_RESUME,
      currentRole: '',
      totalExperience: '3 – 5 Years',
      skills: [],
      workExperiences: [],
      noPriorWorkExperience: false,
    })

    const res = evaluateInterviewReadiness({ profile, user: CANDIDATE_USER })
    expect(res.ready).toBe(false)
    if (!res.ready) {
      expect(res.reason).toBe('incomplete_onboarding')
      expect(res.missingTasks).toEqual([
        'Target role',
        'At least one core skill',
        'Work history (or confirm no prior experience)',
      ])
      expect(res.redirectTo).toBe('/onboarding?step=1')
    }
  })

  it('marks candidate ready only once resume and onboarding tasks are complete', () => {
    const profile = makeProfile({
      completedSteps: 3,
      resumeText: VALID_RESUME,
      currentRole: 'Full Stack Developer',
      totalExperience: '3 – 5 Years',
      skills: ['React.js', 'Python'],
      workExperiences: [
        {
          ...createEmptyExperience(),
          jobTitle: 'Full Stack Engineer',
          company: 'Cloud Co',
        },
      ],
    })

    const res = evaluateInterviewReadiness({ profile, user: CANDIDATE_USER })
    expect(res).toEqual({ ready: true, hasResume: true })
  })
})
