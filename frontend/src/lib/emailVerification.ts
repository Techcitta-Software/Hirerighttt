import { apiFetch } from './api'

export type EmailVerificationStatus = { required: boolean; verified: boolean; email?: string }

async function readError(res: Response, fallback: string): Promise<string> {
  const data = (await res.json().catch(() => ({}))) as { detail?: string; error?: string }
  return data.detail || data.error || fallback
}

/** Whether this account still has to confirm its email (only enforced when the server can send email). */
export async function fetchEmailVerificationStatus(): Promise<EmailVerificationStatus | null> {
  try {
    const res = await apiFetch('/api/email/verification', { background: true })
    if (!res.ok) return null
    return (await res.json()) as EmailVerificationStatus
  } catch {
    return null
  }
}

/** Email a confirmation link to the signed-in address. */
export async function sendEmailVerification(): Promise<{ alreadyVerified?: boolean }> {
  const res = await apiFetch('/api/email/verification/send', { method: 'POST', body: '{}' })
  if (!res.ok) throw new Error(await readError(res, 'We could not send the email. Please try again.'))
  return (await res.json().catch(() => ({}))) as { alreadyVerified?: boolean }
}

const inflightVerifications = new Map<string, Promise<void>>()

/** Confirm the email with the token from the link (deduplicated across StrictMode double-mounts). */
export function confirmEmailVerification(token: string): Promise<void> {
  const existing = inflightVerifications.get(token)
  if (existing) return existing
  const pending = (async () => {
    const res = await apiFetch('/api/email/verification/confirm', {
      method: 'POST',
      body: JSON.stringify({ token }),
    })
    if (!res.ok) throw new Error(await readError(res, 'This link is invalid or has expired.'))
  })().finally(() => {
    inflightVerifications.delete(token)
  })
  inflightVerifications.set(token, pending)
  return pending
}
