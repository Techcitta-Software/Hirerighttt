import { apiFetch, markCookieSession, type ApiUser } from './api'

export type OtpPurpose = 'login' | 'signup'
export type OtpExpectedRole = 'employer' | 'jobseeker'

export interface SendEmailOtpResult {
  ok: boolean
  cooldownSeconds: number
  message?: string
  previewOnly?: boolean
}

export interface VerifyEmailOtpResult {
  ok: boolean
  user?: ApiUser
  error?: string
}

const DEFAULT_COOLDOWN_SECONDS = 60

export function otpCodeError(code: string): string | undefined {
  const cleaned = code.replace(/\D/g, '')
  if (!cleaned) return 'Enter the 6-digit verification code sent to your email.'
  if (cleaned.length < 6) return 'Enter all 6 digits of the verification code.'
  return undefined
}

export function formatOtpCountdown(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  const mins = Math.floor(s / 60)
  const secs = s % 60
  return `${mins}:${secs.toString().padStart(2, '0')}`
}

async function readErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const data = await res.json()
    if (typeof data?.detail === 'string' && data.detail.trim()) return data.detail.trim()
    if (typeof data?.error === 'string' && data.error.trim()) return data.error.trim()
    if (typeof data?.message === 'string' && data.message.trim()) return data.message.trim()
  } catch {
    // Non-JSON response
  }
  return fallback
}

export async function sendEmailOtp(email: string, purpose: OtpPurpose): Promise<SendEmailOtpResult> {
  const normalized = email.trim().toLowerCase()
  try {
    const res = await apiFetch('/api/auth/otp/send', {
      method: 'POST',
      body: JSON.stringify({ email: normalized, purpose }),
    })

    if (res.ok) {
      const data = await res.json().catch(() => ({}))
      const cooldown =
        typeof data?.cooldownSeconds === 'number' && data.cooldownSeconds > 0
          ? data.cooldownSeconds
          : DEFAULT_COOLDOWN_SECONDS
      return {
        ok: true,
        cooldownSeconds: cooldown,
        message: typeof data?.message === 'string' ? data.message : undefined,
      }
    }

    if (res.status === 404 || res.status === 405 || res.status === 501) {
      if (import.meta.env.DEV) {
        return {
          ok: true,
          cooldownSeconds: DEFAULT_COOLDOWN_SECONDS,
          previewOnly: true,
        }
      }
      return {
        ok: false,
        cooldownSeconds: 0,
        message: 'Email OTP is not enabled on this server yet.',
      }
    }

    return {
      ok: false,
      cooldownSeconds: 0,
      message: await readErrorMessage(res, 'Could not send verification code. Try again.'),
    }
  } catch {
    return {
      ok: false,
      cooldownSeconds: 0,
      message: 'Could not reach the server to send the verification code.',
    }
  }
}

export async function verifyEmailOtp(
  email: string,
  code: string,
  purpose: OtpPurpose,
  expectedRole?: OtpExpectedRole,
): Promise<VerifyEmailOtpResult> {
  const normalized = email.trim().toLowerCase()
  const cleanedCode = code.replace(/\D/g, '').slice(0, 6)
  try {
    const res = await apiFetch('/api/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify({
        email: normalized,
        code: cleanedCode,
        purpose,
        ...(expectedRole ? { expectedRole } : {}),
      }),
    })

    if (res.ok) {
      const data = await res.json().catch(() => ({}))
      if (purpose === 'login') {
        markCookieSession()
      }
      return { ok: true, user: data?.user }
    }

    if (res.status === 404 || res.status === 405 || res.status === 501) {
      return {
        ok: false,
        error: 'Email OTP verification endpoint (/api/auth/otp/verify) is not enabled on the backend yet.',
      }
    }

    return {
      ok: false,
      error: await readErrorMessage(res, 'Invalid or expired verification code.'),
    }
  } catch {
    return {
      ok: false,
      error: 'Could not reach the server to verify your code.',
    }
  }
}
