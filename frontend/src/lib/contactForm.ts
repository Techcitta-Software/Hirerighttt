import { apiFetch } from './api'

export type ContactMode = 'demo' | 'support' | 'complaint'

export const CONTACT_SUPPORT_EMAIL = 'support@hirerighttt.com'
export const CONTACT_MAX_NAME = 120
export const CONTACT_MAX_EMAIL = 200
export const CONTACT_MAX_MESSAGE = 4000
export const CONTACT_MIN_MESSAGE = 5

export const DEMO_DEFAULT_MESSAGE = 'I would like to book a demo of HireRighttt for our organization.'

export const DEMO_PRESETS = new Set<string>([
  'I would like to book a demo of HireRighttt.',
  'I would like to book a demo of HireRighttt for our organization.',
])

export function nextMessageForModeSwitch(currentMessage: string, nextMode: ContactMode): string {
  const trimmed = currentMessage.trim()
  if (nextMode === 'demo') {
    if (!trimmed || trimmed === 'Questions about my AI interview / account:') {
      return DEMO_DEFAULT_MESSAGE
    }
    return currentMessage
  }
  if (DEMO_PRESETS.has(trimmed)) {
    return ''
  }
  return currentMessage
}

export type ContactFieldErrors = {
  name?: string
  email?: string
  message?: string
  consent?: string
}

export function validateContactForm(input: {
  name: string
  email: string
  message: string
  dataConsent: boolean
}): ContactFieldErrors {
  const errors: ContactFieldErrors = {}
  const trimmedName = input.name.trim()
  const trimmedEmail = input.email.trim()
  const trimmedMessage = input.message.trim()
  const atIdx = trimmedEmail.indexOf('@')
  const domain = atIdx > 0 ? trimmedEmail.slice(atIdx + 1) : ''

  if (!trimmedName) {
    errors.name = 'Please enter your full name.'
  }
  if (!trimmedEmail || atIdx <= 0 || !domain.includes('.') || domain.startsWith('.') || domain.endsWith('.')) {
    errors.email = 'Please enter a valid email address.'
  }
  if (trimmedMessage.length < CONTACT_MIN_MESSAGE) {
    errors.message = `Please write at least ${CONTACT_MIN_MESSAGE} characters so our team has enough context.`
  } else if (trimmedMessage.length > CONTACT_MAX_MESSAGE) {
    errors.message = `Please keep your message under ${CONTACT_MAX_MESSAGE.toLocaleString('en-IN')} characters.`
  }
  if (!input.dataConsent) {
    errors.consent = 'Please confirm consent so we can reply to your enquiry.'
  }

  return errors
}

export type ContactSubmissionPayload = {
  name: string
  email: string
  message: string
  type: ContactMode
}

export type ContactSubmissionResult =
  | { ok: true }
  | { ok: false; error: string; rateLimited: boolean }

export async function submitContactEnquiry(
  payload: ContactSubmissionPayload,
  fetcher: (path: string, options?: RequestInit) => Promise<Response> = apiFetch,
): Promise<ContactSubmissionResult> {
  try {
    const res = await fetcher('/api/contact', {
      method: 'POST',
      body: JSON.stringify({
        name: payload.name.trim().slice(0, CONTACT_MAX_NAME),
        email: payload.email.trim().toLowerCase().slice(0, CONTACT_MAX_EMAIL),
        message: payload.message.trim().slice(0, CONTACT_MAX_MESSAGE),
        type: payload.type,
      }),
    })

    if (res.status === 429) {
      return {
        ok: false,
        rateLimited: true,
        error: `Too many requests right now (5 per hour limit). Please try again later or email ${CONTACT_SUPPORT_EMAIL} directly.`,
      }
    }

    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      return {
        ok: false,
        rateLimited: false,
        error:
          data.error ||
          `Could not send your message right now. Please try again or email ${CONTACT_SUPPORT_EMAIL}.`,
      }
    }

    return { ok: true }
  } catch {
    return {
      ok: false,
      rateLimited: false,
      error: `Unable to reach the server right now. Please try again or email ${CONTACT_SUPPORT_EMAIL} directly.`,
    }
  }
}
