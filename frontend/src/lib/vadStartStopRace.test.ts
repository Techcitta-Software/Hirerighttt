/**
 * Regression: the microphone went silently deaf after a failed save, Retry, or a failed next-question load.
 * vad-web's pause() sets listening=false, awaits, and only then switches the frame processor off; a start() that ran
 * in between was undone, leaving "listening" with no frames, and every later start() returned early.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type VadOptions = { onFrameProcessed: (probs: { isSpeech: number }, frame: Float32Array) => void }

const fake = vi.hoisted(() => ({
  listening: false,
  active: false,
  starts: 0,
  pauses: 0,
  options: null as VadOptions | null,
}))

vi.mock('@ricky0123/vad-web', () => ({
  MicVAD: {
    new: async (options: VadOptions) => {
      fake.options = options
      return {
        // Same shape as vad-web 0.0.31: start is a no-op while "listening"; pause switches the processor off late.
        start: async () => {
          fake.starts += 1
          if (fake.listening) return
          fake.listening = true
          fake.active = true
        },
        pause: async () => {
          fake.pauses += 1
          fake.listening = false
          await new Promise((r) => setTimeout(r, 5))
          fake.active = false
        },
        destroy: async () => undefined,
        setOptions: () => undefined,
      }
    },
  },
}))
vi.mock('./moonshineStt', () => ({ moonshineStt: { transcribeAudio: vi.fn(async () => ({ text: '' })) } }))

import { VAD_FRAME_WATCHDOG_MS, createMoonshineVadSttController } from './moonshineVadStt'

async function controller() {
  const ctl = await createMoonshineVadSttController({
    getStream: () => null,
    isAiSpeaking: () => false,
    onSegmentText: () => undefined,
  })
  expect(ctl).not.toBeNull()
  return ctl!
}

describe('VAD start/stop are serialised', () => {
  beforeEach(() => {
    Object.assign(fake, { listening: false, active: false, starts: 0, pauses: 0, options: null })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('stop() immediately followed by start() leaves the microphone working', async () => {
    const ctl = await controller()
    await ctl.start()
    expect(fake.active).toBe(true)
    // The page does exactly this: stopListening() (not awaited) then startListening().
    void ctl.stop()
    await ctl.start()
    expect(fake.listening).toBe(true)
    expect(fake.active).toBe(true)
  })

  it('the watchdog re-arms a VAD that is "listening" but receives no frames', async () => {
    vi.useFakeTimers()
    const ctl = await controller()
    const started = ctl.start()
    await vi.advanceTimersByTimeAsync(1)
    await started
    // Simulate the broken state: listening, but the processor is off and no frames arrive.
    fake.active = false
    await vi.advanceTimersByTimeAsync(VAD_FRAME_WATCHDOG_MS + 50)
    expect(fake.pauses).toBeGreaterThanOrEqual(1)
    expect(fake.active).toBe(true)
  })

  it('no re-arm while frames are arriving', async () => {
    vi.useFakeTimers()
    const ctl = await controller()
    const started = ctl.start()
    await vi.advanceTimersByTimeAsync(1)
    await started
    fake.options!.onFrameProcessed({ isSpeech: 0 }, new Float32Array(16))
    await vi.advanceTimersByTimeAsync(VAD_FRAME_WATCHDOG_MS + 50)
    expect(fake.pauses).toBe(0)
  })
})
