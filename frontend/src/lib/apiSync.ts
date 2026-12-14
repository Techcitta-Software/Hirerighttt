import { apiHealth, apiMe, apiSaveInterview, apiSaveProfile } from './api'
import type { InterviewResult, SavedProfile, User } from './store'
import {
  clearEmployerPortalCache,
  getProfile,
  getUser,
  persistLoggedInUser,
  profileKey,
} from './store'
import { ensureApiSession } from './apiSession'
import { requireApiForAuth } from './authConfig'
import { stripProctoringForCandidateView } from './candidateInterviewResult'

/** Pull server profile into localStorage when cloud copy is newer. */
export async function pullProfileFromApi(): Promise<SavedProfile | null> {
  const ok = await ensureApiSession()
  if (!ok) return getProfile()

  try {
    const data = await apiMe()
    const remote = data.profile as SavedProfile | null | undefined
    if (!remote) return getProfile()

    const user = getUser()
    if (!user?.email) return getProfile()

    const local = getProfile()
    const remoteTime = new Date(remote.updatedAt || 0).getTime()
    const localTime = new Date(local?.updatedAt || 0).getTime()

    if (!local || remoteTime >= localTime) {
      const merged: SavedProfile = {
        ...(local || {}),
        ...remote,
        updatedAt: remote.updatedAt || new Date().toISOString(),
        resumeName: remote.resumeName ?? local?.resumeName ?? null,
      }
      if (
        user.email?.toLowerCase() === 'demo@hireright.com' &&
        !String(merged.noticePeriod || '').trim()
      ) {
        merged.noticePeriod = 'Immediate'
      }
      localStorage.setItem(profileKey(user.email), JSON.stringify(merged))
      if (
        user.email?.toLowerCase() === 'demo@hireright.com' &&
        merged.noticePeriod === 'Immediate' &&
        !String(remote.noticePeriod || '').trim()
      ) {
        void apiHealth()
          .then((ok) => (ok ? apiSaveProfile(merged, { background: true }) : undefined))
          .catch(() => undefined)
      }
      return merged
    }
    return local
  } catch {
    return getProfile()
  }
}

/** Align local session with Neon user (role, id) — production SaaS source of truth. */
export async function syncSessionFromApi(): Promise<User | null> {
  const local = getUser()
  if (!local && !requireApiForAuth()) return null
  const ok = await ensureApiSession()
  if (!ok) return local
  try {
    const data = await apiMe()
    const u = data.user as {
      id?: string
      name?: string
      email?: string
      role?: string
      companyName?: string
      phone?: string
      primaryOrganizationId?: string
      isAdmin?: boolean
      mustChangePassword?: boolean
    }
    if (!u?.email) return local
    const role = u.role === 'employer' ? 'employer' : 'jobseeker'
    if (
      local?.role === 'employer' &&
      u.primaryOrganizationId &&
      local.primaryOrganizationId &&
      local.primaryOrganizationId !== u.primaryOrganizationId
    ) {
      clearEmployerPortalCache()
    }
    return persistLoggedInUser({
      id: u.id || u.email,
      name: u.name || local?.name || u.email.split('@')[0],
      email: u.email,
      role,
      companyName: u.companyName || local?.companyName,
      phone: u.phone || local?.phone,
      primaryOrganizationId: u.primaryOrganizationId || local?.primaryOrganizationId,
      isAdmin: typeof u.isAdmin === 'boolean' ? u.isAdmin : local?.isAdmin,
      mustChangePassword:
        typeof u.mustChangePassword === 'boolean' ? u.mustChangePassword : local?.mustChangePassword,
    })
  } catch {
    return local
  }
}

export async function syncInterviewResultToApi(result: InterviewResult): Promise<void> {
  const ok = await ensureApiSession()
  if (!ok) return
  try {
    await apiSaveInterview(result)
  } catch {
    // offline — local result still kept
  }
}

/** Merge latest interview report from Neon/API into localStorage (for apply + dashboard). */
export async function pullInterviewFromApi(): Promise<InterviewResult | null> {
  const ok = await ensureApiSession()
  if (!ok) {
    const { getInterviewResult } = await import('./store')
    return getInterviewResult()
  }
  try {
    const data = await apiMe()
    const remote = data.interview as InterviewResult | null | undefined
    const { clearInterviewResult, getInterviewResult, getUser, normalizeInterviewResult, saveInterviewResult } =
      await import('./store')
    const user = getUser()
    if (!user?.email) return getInterviewResult()
    if (!remote) {
      // The server is the source of truth: no interview there means none for this account. A browser copy is
      // stale (older session, replaced resume, earlier account data) and must not show on the dashboard/report.
      clearInterviewResult(user.email)
      return null
    }

    const local = getInterviewResult()
    const remoteTime = Date.parse(remote.date || '')
    const localTime = local?.date ? Date.parse(local.date) : 0
    if (!local || (Number.isFinite(remoteTime) && remoteTime >= localTime)) {
      const merged = stripProctoringForCandidateView(normalizeInterviewResult(remote))
      // Came from the server: store locally only, never echo it back (see saveInterviewResult).
      saveInterviewResult(merged, { sync: false })
      return merged
    }
    return local
  } catch {
    const { getInterviewResult } = await import('./store')
    return getInterviewResult()
  }
}
