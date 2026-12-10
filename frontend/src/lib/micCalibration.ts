/**
 * Pre-flight microphone room-noise calibration utilities.
 * Measures ambient RMS over a short window so streaming STT can seed its adaptive
 * speech gate without waiting for background noise adaptation.
 */

export type NoiseFloorStatus = 'quiet' | 'moderate' | 'noisy'

export type NoiseFloorClassification = {
  status: NoiseFloorStatus
  label: string
}

export type MicCalibrationResult = {
  noiseFloor: number
  status: NoiseFloorStatus
  label: string
}

const QUIET_MAX_RMS = 0.006
const MODERATE_MAX_RMS = 0.018
const SAMPLE_INTERVAL_MS = 50
const ANALYSER_FFT_SIZE = 1024

/** Compute root-mean-square energy of a time-domain float PCM buffer. */
export function computePcmRms(samples: Float32Array): number {
  if (samples.length === 0) return 0
  let sumSq = 0
  for (let i = 0; i < samples.length; i += 1) {
    const s = samples[i]
    sumSq += s * s
  }
  return Math.sqrt(sumSq / samples.length)
}

/**
 * Summarize frame-level RMS measurements into a robust ambient noise floor
 * using the median so brief transient clicks do not skew calibration.
 */
export function summarizeNoiseFloorSamples(samples: readonly number[]): number {
  const valid = samples.filter((v) => Number.isFinite(v) && v >= 0).sort((a, b) => a - b)
  if (valid.length === 0) return 0
  const mid = Math.floor(valid.length / 2)
  if (valid.length % 2 === 1) return valid[mid]
  return (valid[mid - 1] + valid[mid]) / 2
}

/** Classify an ambient RMS level into a user-facing room-noise status and label. */
export function classifyNoiseFloor(rms: number): NoiseFloorClassification {
  const safeRms = Number.isFinite(rms) && rms > 0 ? rms : 0
  if (safeRms < QUIET_MAX_RMS) {
    return {
      status: 'quiet',
      label: 'Quiet room — great for voice capture',
    }
  }
  if (safeRms < MODERATE_MAX_RMS) {
    return {
      status: 'moderate',
      label: 'Moderate background noise — speak clearly',
    }
  }
  return {
    status: 'noisy',
    label: 'Noisy environment — consider a quieter spot or headset',
  }
}

function getAudioContextCtor(): (new () => AudioContext) | null {
  if (typeof window === 'undefined') return null
  const win = window as unknown as {
    AudioContext?: new () => AudioContext
    webkitAudioContext?: new () => AudioContext
  }
  return win.AudioContext ?? win.webkitAudioContext ?? null
}

/**
 * Measure ambient room noise RMS from a live MediaStream over `durationMs`.
 * Safely falls back to `{ noiseFloor: 0, status: 'quiet', ... }` when WebAudio
 * is unavailable (e.g. SSR or unit-test environments) or the stream is inactive.
 */
export async function measureRoomNoiseFloor(
  stream: MediaStream,
  durationMs = 1500,
): Promise<MicCalibrationResult> {
  const fallback = (): MicCalibrationResult => ({
    noiseFloor: 0,
    ...classifyNoiseFloor(0),
  })

  if (
    !stream ||
    typeof stream.getAudioTracks !== 'function' ||
    !stream.getAudioTracks().some((track) => track.readyState === 'live')
  ) {
    return fallback()
  }

  const Ctor = getAudioContextCtor()
  if (!Ctor) return fallback()

  let ctx: AudioContext | null = null
  let source: MediaStreamAudioSourceNode | null = null
  let analyser: AnalyserNode | null = null
  let sampleTimer: ReturnType<typeof setInterval> | undefined

  try {
    ctx = new Ctor()
    if (ctx.state === 'suspended') {
      await ctx.resume().catch(() => undefined)
    }

    source = ctx.createMediaStreamSource(stream)
    analyser = ctx.createAnalyser()
    analyser.fftSize = ANALYSER_FFT_SIZE
    source.connect(analyser)

    const frameBuffer = new Float32Array(analyser.fftSize)
    const samples: number[] = []
    const captureFrame = () => {
      if (!analyser) return
      analyser.getFloatTimeDomainData(frameBuffer)
      samples.push(computePcmRms(frameBuffer))
    }

    const effectiveDuration = Math.max(SAMPLE_INTERVAL_MS, durationMs)
    captureFrame()

    await new Promise<void>((resolve) => {
      sampleTimer = setInterval(captureFrame, SAMPLE_INTERVAL_MS)
      setTimeout(() => {
        if (sampleTimer !== undefined) {
          clearInterval(sampleTimer)
          sampleTimer = undefined
        }
        captureFrame()
        resolve()
      }, effectiveDuration)
    })

    const noiseFloor = summarizeNoiseFloorSamples(samples)
    return {
      noiseFloor,
      ...classifyNoiseFloor(noiseFloor),
    }
  } catch {
    return fallback()
  } finally {
    if (sampleTimer !== undefined) {
      clearInterval(sampleTimer)
    }
    try {
      source?.disconnect()
      analyser?.disconnect()
    } catch {
      // ignore disconnect errors
    }
    if (ctx && ctx.state !== 'closed') {
      void ctx.close().catch(() => undefined)
    }
  }
}
