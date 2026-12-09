import { isOnboardingComplete, ONBOARDING_STEP_COUNT } from './onboardingProgress'
import { hasExistingUserLoginSession } from './onboardingProgress'
import type { SavedProfile, User } from './store'

export const MIN_RESUME_TEXT_CHARS = 30

export type InterviewReadinessResult =
  | { ready: true; hasResume: true }
  | {
      ready: false
      reason: 'missing_resume' | 'incomplete_onboarding'
      message: string
      missingTasks: string[]
      redirectTo: string
    }

function hasFilledWorkHistory(
  profile?: Partial<Pick<SavedProfile, 'workExperiences' | 'noPriorWorkExperience' | 'totalExperience'>> | null,
): boolean {
  if (!profile) return false
  if (profile.noPriorWorkExperience === true) return true
  const exp = String(profile.totalExperience ?? '').trim().toLowerCase()
  if (exp.includes('fresher') || /\b0\s*(?:[-–]\s*1\b|years?\b)/.test(exp)) return true
  return (profile.workExperiences ?? []).some(
    (w) =>
      Boolean(w.jobTitle?.trim()) ||
      Boolean(w.company?.trim()) ||
      Boolean(w.responsibilities?.trim()),
  )
}

/**
 * Readable resume text is mandatory so Ava generates every question from the candidate's actual resume.
 */
export function hasValidResumeForInterview(
  profile?: Partial<Pick<SavedProfile, 'resumeText'>> | null,
  inviteResumeText?: string | null,
): boolean {
  const fromProfile = String(profile?.resumeText ?? '').trim().length
  const fromInvite = String(inviteResumeText ?? '').trim().length
  return Math.max(fromProfile, fromInvite) >= MIN_RESUME_TEXT_CHARS
}

/**
 * Core onboarding tasks required before the interview can begin.
 */
export function missingInterviewOnboardingTasks(
  profile?: Partial<
    Pick<
      SavedProfile,
      | 'resumeText'
      | 'currentRole'
      | 'totalExperience'
      | 'skills'
      | 'workExperiences'
      | 'noPriorWorkExperience'
    >
  > | null,
  inviteResumeText?: string | null,
): string[] {
  const missing: string[] = []
  if (!hasValidResumeForInterview(profile, inviteResumeText)) {
    missing.push('Upload your resume')
  }
  if (!String(profile?.currentRole ?? '').trim()) {
    missing.push('Target role')
  }
  if (!String(profile?.totalExperience ?? '').trim()) {
    missing.push('Years of experience')
  }
  const skillCount = (profile?.skills ?? []).filter((s) => String(s ?? '').trim()).length
  if (skillCount < 1) {
    missing.push('At least one core skill')
  }
  if (!hasFilledWorkHistory(profile)) {
    missing.push('Work history (or confirm no prior experience)')
  }
  return missing
}

function onboardingRedirectTarget(
  profile?: Partial<Pick<SavedProfile, 'completedSteps' | 'interviewNotes'>> | null,
  user?: Pick<User, 'email'> | null,
  hasResume = false,
): string {
  const completedSteps = profile?.completedSteps ?? 0
  if (
    isOnboardingComplete({ completedSteps, interviewNotes: profile?.interviewNotes ?? '' }) ||
    (hasExistingUserLoginSession(user?.email) && completedSteps >= ONBOARDING_STEP_COUNT)
  ) {
    return hasResume ? '/profile' : '/profile#resume'
  }
  return '/onboarding?step=1'
}

/**
 * Central gate across onboarding, dashboard, lobby, and direct /interview links:
 * without a readable resume AND completed Step 1 onboarding tasks, the interview cannot start.
 */
export function evaluateInterviewReadiness(input: {
  profile?: Partial<SavedProfile> | null
  user?: User | null
  inviteResumeText?: string | null
}): InterviewReadinessResult {
  const { profile, user, inviteResumeText } = input
  const hasResume = hasValidResumeForInterview(profile, inviteResumeText)

  if (!hasResume) {
    return {
      ready: false,
      reason: 'missing_resume',
      message: 'Upload your resume before starting the interview — Ava tailors your questions directly from your resume.',
      missingTasks: missingInterviewOnboardingTasks(profile, inviteResumeText),
      redirectTo: onboardingRedirectTarget(profile, user, false),
    }
  }

  const missingTasks = missingInterviewOnboardingTasks(profile, inviteResumeText)
  if (missingTasks.length > 0) {
    return {
      ready: false,
      reason: 'incomplete_onboarding',
      message: `Complete your onboarding details (${missingTasks.join(', ')}) before starting the interview.`,
      missingTasks,
      redirectTo: onboardingRedirectTarget(profile, user, true),
    }
  }

  return { ready: true, hasResume: true }
}
