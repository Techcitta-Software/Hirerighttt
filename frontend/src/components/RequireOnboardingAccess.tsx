import type { ReactNode } from 'react'
import { Navigate } from 'react-router-dom'
import { hasInterviewStartedOrBooked, isOnboardingComplete } from '../lib/onboardingProgress'
import { markCandidateOnboardingCompleteAfterInterview } from '../lib/completeOnboardingAfterInterview'
import { resolveAuthenticatedDestination } from '../lib/authSession'
import { getProfile, getUser } from '../lib/store'

/**
 * Onboarding wizard is for candidates who have not started/booked an interview yet.
 * Candidates who completed onboarding, started an interview, or booked a slot go straight to /dashboard.
 */
export function RequireOnboardingAccess({ children }: { children: ReactNode }) {
  const user = getUser()
  const profile = getProfile()

  if (user && (isOnboardingComplete(profile) || hasInterviewStartedOrBooked(profile, user.email))) {
    if (!isOnboardingComplete(profile)) {
      void markCandidateOnboardingCompleteAfterInterview()
    }
    const dest = resolveAuthenticatedDestination(user)
    return <Navigate to={dest === '/onboarding' || dest.startsWith('/onboarding?') ? '/dashboard' : dest} replace />
  }

  return <>{children}</>
}
