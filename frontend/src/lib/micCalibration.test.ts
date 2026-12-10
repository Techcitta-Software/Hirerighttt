import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  classifyNoiseFloor,
  computePcmRms,
  measureRoomNoiseFloor,
  summarizeNoiseFloorSamples,
} from './micCalibration'

describe('micCalibration', () => {
  const origWindow = globalThis.window

  afterEach(() => {
    if (origWindow === undefined) {
      // @ts-expect-error restoring undefined window in node test environment
      delete globalThis.window
    } else {
      globalThis.window = origWindow
    }
    vi.useRealTimers()
  })

  it('classifies room noise RMS into quiet, moderate, and noisy statuses', () => {
    expect(classifyNoiseFloor(0).status).toBe('quiet')
    expect(classifyNoiseFloor(0.003).status).toBe('quiet')
    expect(classifyNoiseFloor(-0.01).status).toBe('quiet')
    expect(classifyNoiseFloor(Number.NaN).status).toBe('quiet')

    expect(classifyNoiseFloor(0.006).status).toBe('moderate')
    expect(classifyNoiseFloor(0.012).status).toBe('moderate')

    expect(classifyNoiseFloor(0.018).status).toBe('noisy')
    expect(classifyNoiseFloor(0.05).status).toBe('noisy')
  })

  it('computes PCM RMS and summarizes median noise floor robustly', () => {
    expect(computePcmRms(new Float32Array(0))).toBe(0)
    const constant = new Float32Array(100).fill(0.02)
    expect(computePcmRms(constant)).toBeCloseTo(0.02, 5)

    expect(summarizeNoiseFloorSamples([])).toBe(0)
    // Single transient click (0.25) should not skew median of quiet frames
    expect(summarizeNoiseFloorSamples([0.002, 0.003, 0.25, 0.0025, Number.NaN, -1])).toBeCloseTo(
      0.00275,
      6,
    )
  })

  it('falls back safely when AudioContext is unavailable or stream has no live tracks', async () => {
    const liveStream = {
      getAudioTracks: () => [{ readyState: 'live' }],
    } as unknown as MediaStream
    const res = await measureRoomNoiseFloor(liveStream, 200)
    expect(res.noiseFloor).toBe(0)
    expect(res.status).toBe('quiet')

    const endedStream = {
      getAudioTracks: () => [{ readyState: 'ended' }],
    } as unknown as MediaStream
    const resEnded = await measureRoomNoiseFloor(endedStream, 200)
    expect(resEnded.noiseFloor).toBe(0)
    expect(resEnded.status).toBe('quiet')
  })

  it('measures ambient RMS via AudioContext AnalyserNode and closes context cleanly', async () => {
    vi.useFakeTimers()
    const disconnectSource = vi.fn()
    const disconnectAnalyser = vi.fn()
    const closeCtx = vi.fn(async () => undefined)

    class FakeAudioContext {
      state = 'running'
      createMediaStreamSource = vi.fn(() => ({
        connect: vi.fn(),
        disconnect: disconnectSource,
      }))
      createAnalyser = vi.fn(() => ({
        fftSize: 1024,
        disconnect: disconnectAnalyser,
        getFloatTimeDomainData: (buf: Float32Array) => {
          buf.fill(0.012)
        },
      }))
      close = closeCtx
    }

    ;(globalThis as unknown as { window: { AudioContext: typeof FakeAudioContext } }).window = {
      AudioContext: FakeAudioContext,
    }

    const liveStream = {
      getAudioTracks: () => [{ readyState: 'live' }],
    } as unknown as MediaStream

    const pending = measureRoomNoiseFloor(liveStream, 250)
    await vi.advanceTimersByTimeAsync(300)
    const result = await pending

    expect(result.noiseFloor).toBeCloseTo(0.012, 5)
    expect(result.status).toBe('moderate')
    expect(disconnectSource).toHaveBeenCalledTimes(1)
    expect(disconnectAnalyser).toHaveBeenCalledTimes(1)
    expect(closeCtx).toHaveBeenCalledTimes(1)
  })
})
