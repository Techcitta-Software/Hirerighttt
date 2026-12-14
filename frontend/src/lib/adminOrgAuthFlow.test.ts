import { describe, expect, it, vi } from 'vitest'
import { resolveAuthenticatedDestination } from './authSession'
import { submitContactEnquiry, validateContactForm } from './contactForm'
import { passwordRuleError } from './passwordRules'

describe('Admin / Org / Contact / Change Password frontend flow', () => {
  it('forces users with mustChangePassword to /change-password regardless of role or forcedPath', () => {
    const employerUser = {
      id: 'org-1',
      name: 'Acme Hiring',
      email: 'hr@acme.com',
      role: 'employer' as const,
      mustChangePassword: true,
      createdAt: '2026-01-01T00:00:00.000Z',
    }
    expect(resolveAuthenticatedDestination(employerUser, '/employer/dashboard')).toBe('/change-password')

    const updatedUser = { ...employerUser, mustChangePassword: false }
    expect(resolveAuthenticatedDestination(updatedUser, '/change-password')).toBe('/employer/dashboard')
  })

  it('validates minimum password strength on new passwords', () => {
    expect(passwordRuleError('short')).toMatch(/at least 8 characters/i)
    expect(passwordRuleError('StrongPass1!')).toBeNull()
  })

  it('validates and submits contact form with demo, support, and complaint types', async () => {
    const invalid = validateContactForm({
      name: '',
      email: 'bad-email',
      message: 'hi',
      dataConsent: false,
    })
    expect(invalid.name).toBeTruthy()
    expect(invalid.email).toBeTruthy()
    expect(invalid.message).toBeTruthy()
    expect(invalid.consent).toBeTruthy()

    const fetcher = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }))
    for (const type of ['demo', 'support', 'complaint'] as const) {
      const res = await submitContactEnquiry(
        {
          name: 'Priya Sharma',
          email: 'Priya@Example.com',
          message: 'Testing contact submission flow.',
          type,
        },
        fetcher,
      )
      expect(res).toEqual({ ok: true })
    }
    expect(fetcher).toHaveBeenCalledTimes(3)
    const lastCall = fetcher.mock.calls[2]
    expect(lastCall[0]).toBe('/api/contact')
    expect(JSON.parse(String(lastCall[1]?.body))).toEqual({
      name: 'Priya Sharma',
      email: 'priya@example.com',
      message: 'Testing contact submission flow.',
      type: 'complaint',
    })
  })
})
