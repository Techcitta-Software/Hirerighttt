/**
 * The VAD controller's echo gate across a mic pause: a segment cut off by stop() (the mic closes between questions)
 * must not leak into the next segment's "was this only Ava's voice?" decision.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

type VadOptions = {
  onFrameProcessed: (probs: { isSpeech: number }, frame: Float32Array) => void
  onSpeechEnd: (audio: Float32Array) => void
}

const captured = vi.hoisted(() => ({ options: null as VadOptions | null }))
const { transcribeAudio } = vi.hoisted(() => ({ transcribeAudio: vi.fn(async () => ({ text: 'echo words' })) }))

vi.mock('@ricky0123/vad-web', () => ({
  MicVAD: {
    new: async (options: VadOptions) => {
      captured.options = options
      return { start: async () => undefined, pause: async () => undefined, destroy: async () => undefined, setOptions: () => undefined }
    },
  },
}))
vi.mock('./moonshineStt', () => ({ moonshineStt: { transcribeAudio } }))

import { createMoonshineVadSttController } from './moonshineVadStt'

describe('moonshineVadStt echo gate across stop()', () => {
  beforeEach(() => {
    captured.options = null
    transcribeAudio.mockClear()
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
})
