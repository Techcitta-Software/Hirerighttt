import type { ReactNode } from 'react'
import { Navigate } from 'react-router-dom'
import { markCandidateOnboardingCompleteAfterInterview } from '../lib/completeOnboardingAfterInterview'
import {
  hasExistingUserLoginSession,
  hasInterviewStartedOrBooked,
  isOnboardingComplete,
  onboardingResumeStep,
} from '../lib/onboardingProgress'
import { getProfile, getUser } from '../lib/store'

/** Jobseeker app areas require onboarding after fresh signup unless interview/onboarding finished or existing user logged in. */
export function RequireCandidateOnboardingComplete({ children }: { children: ReactNode }) {
  const user = getUser()
  const profile = getProfile()
  if (user?.role === 'jobseeker') {
    if (isOnboardingComplete(profile)) return <>{children}</>
    if (hasInterviewStartedOrBooked(profile, user.email)) {
      void markCandidateOnboardingCompleteAfterInterview()
      return <>{children}</>
    }
    if (hasExistingUserLoginSession(user.email)) {
      return <>{children}</>
    }
    return (
      <Navigate
        to={`/onboarding?step=${onboardingResumeStep(profile)}`}
        replace
      />
    )
  }
  return <>{children}</>
}
