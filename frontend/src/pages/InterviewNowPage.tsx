import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { pullProfileFromApi } from '../lib/apiSync'
import { readInviteInterviewContext } from '../lib/interviewInviteGate'
import { evaluateInterviewReadiness, hasValidResumeForInterview } from '../lib/interviewReadiness'
import { beginImmediateInterview } from '../lib/interviewTestMode'
import { getProfile, getUser, isLoggedIn } from '../lib/store'

/**
 * Sets immediate-interview flag and opens the live studio when resume & onboarding tasks are ready;
 * otherwise redirects the candidate to complete onboarding / upload their resume first.
 */
export function InterviewNowPage() {
  const navigate = useNavigate()

  useEffect(() => {
    let cancelled = false

    async function routeImmediateInterview() {
      const inviteCtx = readInviteInterviewContext()
      const user = getUser()
      let profile = getProfile()

      if (
        isLoggedIn() &&
        user &&
        !hasValidResumeForInterview(profile, inviteCtx?.resumeText)
      ) {
        const synced = await pullProfileFromApi().catch(() => null)
        if (synced) profile = synced
      }

      if (cancelled) return

      const readiness = evaluateInterviewReadiness({
        profile,
        user,
        inviteResumeText: inviteCtx?.resumeText,
      })

      if (!readiness.ready) {
        navigate(readiness.redirectTo, {
          replace: true,
          state: { from: '/interview/now', reason: readiness.reason },
        })
        return
      }

      beginImmediateInterview(navigate, { returnToWizard: false, replace: true })
    }

    void routeImmediateInterview()
    return () => {
      cancelled = true
    }
  }, [navigate])

  return null
}
