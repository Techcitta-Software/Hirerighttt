import { getUser } from './store'

/**
 * Interview recordings are visible to platform admins only (never candidates or recruiters).
 * Admin emails: the built-in admin account plus any listed in VITE_ADMIN_EMAILS (comma separated).
 * NOTE: this is a UI gate — the API must also refuse recording access to non-admins.
 */
const BUILTIN_ADMIN_EMAILS = import.meta.env.DEV ? ['admin@hirerighttt.com', 'admin@hireright.com'] : []

function adminEmails(): string[] {
  const extra = String(import.meta.env.VITE_ADMIN_EMAILS ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
  return [...BUILTIN_ADMIN_EMAILS, ...extra]
}

export function isAdminUser(): boolean {
  const user = getUser()
  if (!user?.email) return false
  return user.role === 'employer' && (Boolean(user.isAdmin) || adminEmails().includes(user.email.trim().toLowerCase()))
}

/**
 * Interview video is shown to recruiters (employer accounts) and platform admins, never to candidates.
 * The server enforces the real boundary: a recruiter can only fetch the video of a candidate who applied to,
 * was invited by, or interviewed for their own organization (see assert_vendor_may_view_candidate_documents).
 */
export function canViewInterviewVideo(): boolean {
  return getUser()?.role === 'employer'
}
