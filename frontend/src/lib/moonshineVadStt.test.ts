/**
 * The VAD controller's echo gate across a mic pause: a segment cut off by stop() (the mic closes between questions)
 * must not leak into the next segment's "was this only Ava's voice?" decision.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

type VadOptions = {
  audioContext?: AudioContext
  submitUserSpeechOnPause?: boolean
  onFrameProcessed: (probs: { isSpeech: number }, frame: Float32Array) => void
  onSpeechStart?: () => void
  onSpeechEnd: (audio: Float32Array) => void
}

const captured = vi.hoisted(() => ({ options: null as VadOptions | null, pauseCalls: 0 }))
const { transcribeAudio, transcribeWithGemini, isGeminiSttEnabled, GeminiSttUnavailableError } = vi.hoisted(() => {
  class GeminiSttUnavailableError extends Error {}
  return {
    transcribeAudio: vi.fn(async () => ({ text: 'echo words' })),
    transcribeWithGemini: vi.fn(async () => ({ text: 'gemini words', latencyMs: 50, provider: 'gemini' as const })),
    isGeminiSttEnabled: vi.fn(() => true),
    GeminiSttUnavailableError,
  }
})

vi.mock('@ricky0123/vad-web', () => ({
  MicVAD: {
    new: async (options: VadOptions) => {
      captured.options = options
      return {
        start: async () => undefined,
        pause: async () => {
          captured.pauseCalls += 1
        },
        destroy: async () => undefined,
        setOptions: () => undefined,
      }
    },
  },
}))
vi.mock('./moonshineStt', () => ({
  moonshineStt: { transcribeAudio, getState: () => ({ status: 'ready' }) },
}))
vi.mock('./geminiStt', () => ({
  transcribeWithGemini,
  isGeminiSttEnabled,
  GeminiSttUnavailableError,
}))

import { createMoonshineVadSttController, hasAudibleSpeech, trimSilentEdges } from './moonshineVadStt'

describe('moonshineVadStt echo gate across stop()', () => {
  beforeEach(() => {
    captured.options = null
    captured.pauseCalls = 0
    transcribeAudio.mockClear()
    transcribeWithGemini.mockClear()
    isGeminiSttEnabled.mockReturnValue(true)
  })

  it('a segment cut off by the mic pause does not make the next echo-only segment count as the candidate', async () => {
    let aiSpeaking = false
    const onEchoDropped = vi.fn()
    const ctl = await createMoonshineVadSttController({
      getStream: () => null,
      isAiSpeaking: () => aiSpeaking,
      onSegmentText: () => undefined,
      onEchoDropped,
    })
    expect(ctl).not.toBeNull()
    const opts = captured.options!
    const quiet = new Float32Array(1536).fill(0.005)
    // The candidate starts talking, then the mic is paused mid-segment (no speech-end ever fires for it).
    opts.onFrameProcessed({ isSpeech: 0.9 }, quiet)
    await ctl!.stop()
    // Next question: Ava speaks, and only her (quiet) echo reaches the mic.
    aiSpeaking = true
    for (let i = 0; i < 5; i += 1) opts.onFrameProcessed({ isSpeech: 0.95 }, quiet)
    opts.onSpeechEnd(new Float32Array(8000))
    expect(onEchoDropped).toHaveBeenCalledTimes(1)
    expect(transcribeAudio).not.toHaveBeenCalled()
  })

  it('uses Gemini STT when preferred and falls back to Moonshine on the same audio if Gemini is unavailable', async () => {
    const segments: string[] = []
    const resume = vi.fn(async () => undefined)
    const fakeCtx = { state: 'suspended', resume } as unknown as AudioContext
    const ctl = await createMoonshineVadSttController({
      getStream: () => null,
      getAudioContext: () => fakeCtx,
      isAiSpeaking: () => false,
      preferGeminiStt: () => true,
      allowLocalSttFallback: () => true,
      getTranscriptionContext: () => ({ role: 'Full Stack Engineer', question: 'Explain React hooks.' }),
      onSegmentText: (text) => segments.push(text),
    })
    expect(ctl).not.toBeNull()
    expect(captured.options?.audioContext).toBe(fakeCtx)
    await ctl!.start()
    expect(resume).toHaveBeenCalledTimes(1)

    captured.options!.onSpeechEnd(new Float32Array(8000).fill(0.2))
    await ctl!.joinTranscript(1000)
    expect(segments).toEqual(['gemini words'])
    expect(transcribeAudio).not.toHaveBeenCalled()

    transcribeWithGemini.mockRejectedValueOnce(new GeminiSttUnavailableError('503'))
    captured.options!.onSpeechEnd(new Float32Array(8000).fill(0.2))
    await ctl!.joinTranscript(1000)
    expect(segments).toEqual(['gemini words', 'echo words'])
  })

  it('skips flat silence clips without calling Gemini and flushes active speech via pause()', async () => {
    const starts: number[] = []
    const paired: Array<{ text: string; startedAt?: number }> = []
    const ctl = await createMoonshineVadSttController({
      getStream: () => null,
      isAiSpeaking: () => false,
      preferGeminiStt: () => true,
      onSpeechStart: (s) => {
        if (typeof s === 'number') starts.push(s)
      },
      onSegmentText: (text, _endedAt, startedAt) => paired.push({ text, startedAt }),
    })
    expect(captured.options?.submitUserSpeechOnPause).toBe(true)
    expect(hasAudibleSpeech(new Float32Array(8000))).toBe(false)
    expect(hasAudibleSpeech(new Float32Array(8000).fill(0.05))).toBe(true)

    captured.options!.onSpeechEnd(new Float32Array(8000))
    await ctl!.joinTranscript(500)
    expect(transcribeWithGemini).not.toHaveBeenCalled()

    await ctl!.start()
    captured.options!.onSpeechStart?.()
    expect(ctl!.isSpeaking()).toBe(true)
    await ctl!.flush()
    expect(captured.pauseCalls).toBe(1)

    captured.options!.onSpeechEnd(new Float32Array(8000).fill(0.1))
    await ctl!.joinTranscript(500)
    expect(paired).toHaveLength(1)
    expect(paired[0].startedAt).toBe(starts[0])
  })

  it('rejects low room hum and short spikes, and trims leading/trailing silence before transcription', async () => {
    // Low-energy hum (0.0035) and isolated click spike (peak 0.15 with near-zero RMS) must not call Gemini
    expect(hasAudibleSpeech(new Float32Array(8000).fill(0.0035))).toBe(false)
    const click = new Float32Array(8000)
    click[1000] = 0.15
    expect(hasAudibleSpeech(click)).toBe(false)

    // Quiet speech (0.03) with silent padding trims edges down cleanly
    const padded = new Float32Array(24_000)
    padded.fill(0.04, 8000, 14_000)
    expect(hasAudibleSpeech(padded)).toBe(true)
    const trimmed = trimSilentEdges(padded)
    expect(trimmed.length).toBeLessThan(padded.length)
    expect(trimmed.length).toBeGreaterThanOrEqual(6000)
  })
})
