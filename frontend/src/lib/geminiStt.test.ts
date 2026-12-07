import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  chooseGeminiSttPath,
  encodeFloat32WavBytes,
  GeminiSttUnavailableError,
  geminiSttPath,
  isGeminiSttEnabled,
  resetGeminiSttState,
  transcribeWithGemini,
} from './geminiStt'

describe('geminiStt', () => {
  beforeEach(() => {
    resetGeminiSttState()
    const root = globalThis as typeof globalThis & { window?: Window & typeof globalThis }
    if (!root.window) root.window = root as unknown as Window & typeof globalThis
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('encodes 16 kHz mono Float32 PCM into a valid RIFF WAV header', () => {
    const samples = new Float32Array([0, 0.5, -0.5, 1.5, -1.5])
    const wav = encodeFloat32WavBytes(samples, 16_000)
    expect(wav.length).toBe(44 + samples.length * 2)
    expect(String.fromCharCode(...wav.slice(0, 4))).toBe('RIFF')
    expect(String.fromCharCode(...wav.slice(8, 12))).toBe('WAVE')
    const view = new DataView(wav.buffer)
    expect(view.getUint16(22, true)).toBe(1) // mono
    expect(view.getUint32(24, true)).toBe(16_000) // sample rate
    expect(view.getInt16(44 + 3 * 2, true)).toBe(0x7fff) // clipped +1.5
    expect(view.getInt16(44 + 4 * 2, true)).toBe(-0x8000) // clipped -1.5
  })

  it('probes /api/interview/stt/status and posts multipart WAV with context', async () => {
    let seenUrl = ''
    let seenForm: FormData | null = null
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        seenUrl = String(input)
        if (seenUrl.includes('/api/interview/stt/status')) {
          return new Response(JSON.stringify({ enabled: true, provider: 'gemini' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        }
        seenForm = init?.body as FormData
        return new Response(
          JSON.stringify({ text: 'Built PostgreSQL read replicas.', provider: 'gemini', latencyMs: 140 }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }),
    )

    expect(await chooseGeminiSttPath()).toBe('gemini')
    expect(geminiSttPath()).toBe('gemini')
    expect(isGeminiSttEnabled()).toBe(true)

    const audio = new Float32Array(8000).fill(0.1)
    const out = await transcribeWithGemini(audio, {
      role: 'Backend Engineer',
      question: 'How did you scale PostgreSQL?',
      skills: ['PostgreSQL', 'Redis'],
    })

    expect(out.text).toBe('Built PostgreSQL read replicas.')
    expect(out.provider).toBe('gemini')
    expect(seenForm).not.toBeNull()
    expect(seenForm!.get('role')).toBe('Backend Engineer')
    expect(seenForm!.get('question')).toBe('How did you scale PostgreSQL?')
    expect(seenForm!.get('skills')).toBe('["PostgreSQL","Redis"]')
    expect(seenForm!.get('audio')).toBeInstanceOf(Blob)
  })

  it('marks cooldown and throws GeminiSttUnavailableError on 503', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ error: 'down' }), { status: 503 })),
    )

    await expect(transcribeWithGemini(new Float32Array(8000).fill(0.1))).rejects.toBeInstanceOf(
      GeminiSttUnavailableError,
    )
    expect(isGeminiSttEnabled()).toBe(false)
  })

  it('falls back to /api/health features.geminiStt when /api/interview/stt/status answers 401 before session sync', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('/api/interview/stt/status')) {
          return new Response(JSON.stringify({ detail: 'Unauthorized' }), { status: 401 })
        }
        if (url.includes('/api/health')) {
          return new Response(JSON.stringify({ ok: true, features: { geminiStt: true } }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        }
        return new Response('{}', { status: 404 })
      }),
    )

    expect(await chooseGeminiSttPath()).toBe('gemini')
    expect(geminiSttPath()).toBe('gemini')
  })

  it('enters cooldown and raises GeminiSttUnavailableError on 429 rate limit', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ error: 'rate limited' }), { status: 429 })),
    )

    await expect(transcribeWithGemini(new Float32Array(8000).fill(0.1))).rejects.toBeInstanceOf(
      GeminiSttUnavailableError,
    )
    expect(isGeminiSttEnabled()).toBe(false)
  })
})
