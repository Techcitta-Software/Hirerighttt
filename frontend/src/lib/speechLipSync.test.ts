import { afterEach, describe, expect, it, vi } from 'vitest'
import { computeFormantMetrics, neuralSpeechMetrics } from './neuralVoice'
import { cancelSpeech, classifyWordViseme, deviceSpeechMetrics, speakTextInstant } from './speech'

function sineWave(length: number, freqHz: number, sampleRate: number, amp = 0.25): Float32Array<ArrayBuffer> {
  const out = new Float32Array(length)
  for (let i = 0; i < length; i += 1) {
    out[i] = amp * Math.sin((2 * Math.PI * freqHz * i) / sampleRate)
  }
  return out
}

function toneSpectrum(bins: number, sampleRate: number, targetHz: number, value = 225, spread = 1): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(bins)
  const binHz = sampleRate / (bins * 2)
  const center = Math.round(targetHz / binHz)
  for (let offset = -spread; offset <= spread; offset += 1) {
    const idx = center + offset
    if (idx >= 0 && idx < bins) {
      out[idx] = offset === 0 ? value : Math.round(value * 0.65)
    }
  }
  return out
}

describe('computeFormantMetrics', () => {
  it('returns zero viseme metrics for silence', () => {
    const timeData = new Float32Array(512)
    const freqData = new Uint8Array(256)
    expect(computeFormantMetrics(timeData, freqData, 24_000)).toEqual({
      rms: 0,
      open: 0,
      wide: 0,
      round: 0,
    })
  })

  it('attenuates cleanly toward zero when rms is below 0.01', () => {
    const timeData = sineWave(512, 500, 24_000, 0.005)
    const freqData = toneSpectrum(256, 24_000, 500, 240)
    const loudTime = sineWave(512, 500, 24_000, 0.2)

    const quiet = computeFormantMetrics(timeData, freqData, 24_000)
    const loud = computeFormantMetrics(loudTime, freqData, 24_000)

    expect(quiet.rms).toBeLessThan(0.01)
    expect(quiet.open).toBeLessThan(0.1)
    expect(quiet.round).toBeLessThan(0.1)
    expect(quiet.open).toBeLessThan(loud.open * 0.2)

    const nearZero = computeFormantMetrics(sineWave(512, 500, 24_000, 0.001), freqData, 24_000)
    expect(nearZero.open).toBe(0)
    expect(nearZero.wide).toBe(0)
    expect(nearZero.round).toBe(0)
  })

  it('maps a 500 Hz vowel tone to high open and round while keeping wide low', () => {
    const sr = 24_000
    const timeData = sineWave(512, 500, sr, 0.25)
    const freqData = toneSpectrum(256, sr, 500, 230)

    const m = computeFormantMetrics(timeData, freqData, sr)
    expect(m.rms).toBeCloseTo(0.25 / Math.SQRT2, 2)
    expect(m.open).toBeGreaterThan(0.55)
    expect(m.round).toBeGreaterThan(0.55)
    expect(m.wide).toBeLessThan(0.1)
  })

  it('maps a 2000 Hz crisp F2 tone to high wide and suppresses wide when strongly rounded', () => {
    const sr = 24_000
    const timeData = sineWave(512, 2000, sr, 0.2)
    const wideFreq = toneSpectrum(256, sr, 2000, 230)

    const crisp = computeFormantMetrics(timeData, wideFreq, sr)
    expect(crisp.wide).toBeGreaterThan(0.5)
    expect(crisp.round).toBeLessThan(0.1)
    expect(crisp.wide).toBeGreaterThan(crisp.round)

    // Mix strong deep fundamental (300 Hz) with weak upper energy: round dominates and suppresses wide.
    const roundedFreq = toneSpectrum(256, sr, 300, 235)
    const f2Bin = Math.round(2000 / (sr / 512))
    roundedFreq[f2Bin] = 80
    const rounded = computeFormantMetrics(sineWave(512, 300, sr, 0.2), roundedFreq, sr)
    expect(rounded.round).toBeGreaterThan(0.5)
    expect(rounded.wide).toBeLessThan(0.15)
  })

  it('scales FFT frequency bins dynamically across 24 kHz, 44.1 kHz, and 48 kHz', () => {
    const timeData = sineWave(512, 2000, 48_000, 0.22)

    // Spike at bin 21 (~1969 Hz at 48 kHz, ~984 Hz at 24 kHz — outside 1100-2800 Hz at 24 kHz).
    const bin21 = new Uint8Array(256)
    bin21[21] = 240
    const at48k = computeFormantMetrics(timeData, bin21, 48_000)
    const at24kWrong = computeFormantMetrics(timeData, bin21, 24_000)
    expect(at48k.wide).toBeGreaterThan(0.5)
    expect(at24kWrong.wide).toBe(0)

    // 44.1 kHz bin ~23 (~1981 Hz).
    const spec44k = toneSpectrum(256, 44_100, 2000, 235)
    const at44k = computeFormantMetrics(sineWave(512, 2000, 44_100, 0.22), spec44k, 44_100)
    expect(at44k.wide).toBeGreaterThan(0.5)
  })

  it('handles missing, empty, or zero arrays and invalid sampleRate safely without NaN', () => {
    const emptyTime = new Float32Array(0)
    const emptyFreq = new Uint8Array(0)
    expect(computeFormantMetrics(emptyTime, emptyFreq, 24_000)).toEqual({
      rms: 0,
      open: 0,
      wide: 0,
      round: 0,
    })

    const loudTime = sineWave(512, 440, 24_000, 0.2)
    const noFreq = computeFormantMetrics(loudTime, emptyFreq, 24_000)
    expect(Number.isFinite(noFreq.rms)).toBe(true)
    expect(noFreq.open).toBe(0)
    expect(noFreq.wide).toBe(0)
    expect(noFreq.round).toBe(0)

    const zeroRate = computeFormantMetrics(loudTime, new Uint8Array(256), 0)
    expect(zeroRate).toEqual({ rms: noFreq.rms, open: 0, wide: 0, round: 0 })
  })
})

describe('neuralSpeechMetrics with AudioContext analyser', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    vi.resetModules()
  })

  async function setupMockAudioContext(options: { withByteFreq: boolean }) {
    vi.resetModules()
    const timeSample = sineWave(512, 2000, 24_000, 0.2)
    const freqSample = toneSpectrum(256, 24_000, 2000, 230)
    const analyser: Record<string, unknown> = {
      fftSize: 512,
      smoothingTimeConstant: 0,
      frequencyBinCount: options.withByteFreq ? 256 : 0,
      getFloatTimeDomainData: (buf: Float32Array) => {
        buf.set(timeSample.subarray(0, buf.length))
      },
    }
    if (options.withByteFreq) {
      analyser.getByteFrequencyData = (buf: Uint8Array) => {
        buf.set(freqSample.subarray(0, buf.length))
      }
    }
    class MockAudioContext {
      sampleRate = 24_000
      currentTime = 0
      state = 'running'
      destination = {}
      createGain() {
        return { gain: { value: 1 }, connect: vi.fn() }
      }
      createAnalyser() {
        return analyser
      }
      createBuffer(_ch: number, len: number, sr: number) {
        return { duration: len / sr, copyToChannel: vi.fn() }
      }
      createBufferSource() {
        return { buffer: null, onended: null as (() => void) | null, connect: vi.fn(), start: vi.fn(), stop: vi.fn() }
      }
      resume() {
        return Promise.resolve()
      }
    }
    vi.stubGlobal('window', {
      AudioContext: MockAudioContext,
      setTimeout,
      clearTimeout,
    })

    // Stream ~0.3s of PCM16 audio (>= PREROLL_SECONDS = 0.25s) so playback starts immediately.
    const pcmBytes = new Uint8Array(24_000 * 0.3 * 2)
    for (let i = 0; i < pcmBytes.length; i += 2) {
      pcmBytes[i] = 0x00
      pcmBytes[i + 1] = 0x20
    }
    let readDone = false
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        body: {
          getReader: () => ({
            read: async () => {
              if (readDone) return { done: true, value: undefined }
              readDone = true
              return { done: false, value: pcmBytes }
            },
          }),
        },
      })),
    )
    return import('./neuralVoice')
  }

  it('returns null when idle and live formant metrics while playing', async () => {
    expect(neuralSpeechMetrics()).toBeNull()
    const mod = await setupMockAudioContext({ withByteFreq: true })

    const started = await mod.speakNeural('Hello there')
    expect(started).toBe(true)

    const metrics = mod.neuralSpeechMetrics()
    expect(metrics).not.toBeNull()
    expect(metrics!.wide).toBeGreaterThan(0.5)
    expect(mod.neuralSpeechLevel()).toBeCloseTo(metrics!.rms, 5)
    mod.cancelNeuralSpeech()
    mod.resetNeuralVoiceState()
  })

  it('gracefully falls back to rms-only metrics when AnalyserNode lacks getByteFrequencyData', async () => {
    const mod = await setupMockAudioContext({ withByteFreq: false })

    const started = await mod.speakNeural('Fallback check')
    expect(started).toBe(true)

    const metrics = mod.neuralSpeechMetrics()
    expect(metrics).not.toBeNull()
    expect(metrics!.rms).toBeGreaterThan(0.1)
    expect(metrics!.open).toBeGreaterThan(0.5)
    expect(metrics!.wide).toBe(0.25)
    expect(metrics!.round).toBe(0.15)
    mod.cancelNeuralSpeech()
    mod.resetNeuralVoiceState()
  })
})

describe('classifyWordViseme', () => {
  it('extracts high wide for spread vowels like "see"', () => {
    const v = classifyWordViseme('see')
    expect(v.wide).toBeGreaterThan(0.8)
    expect(v.round).toBe(0)
  })

  it('extracts high round for back/rounded vowels like "go" and "you"', () => {
    const go = classifyWordViseme('go')
    expect(go.round).toBeGreaterThan(0.8)
    expect(go.wide).toBe(0)

    const you = classifyWordViseme('you')
    expect(you.round).toBeGreaterThan(0.65)
    expect(you.wide).toBeLessThan(0.15)
  })

  it('returns neutral/open (low wide and round) for "mama" and empty strings', () => {
    const mama = classifyWordViseme('mama')
    expect(mama.wide).toBe(0)
    expect(mama.round).toBe(0)

    expect(classifyWordViseme('')).toEqual({ wide: 0, round: 0 })
    expect(classifyWordViseme('...')).toEqual({ wide: 0, round: 0 })
  })
})

describe('deviceSpeechMetrics and utterance.onboundary', () => {
  afterEach(() => {
    cancelSpeech()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  function installMockSpeechSynthesis() {
    const utterances: Array<{
      text: string
      onstart: (() => void) | null
      onboundary: ((ev: { name?: string; charIndex: number; charLength?: number }) => void) | null
      onend: (() => void) | null
      onerror: (() => void) | null
    }> = []
    class MockUtterance {
      text: string
      voice: unknown = null
      lang = ''
      rate = 1
      pitch = 1
      volume = 1
      onstart: (() => void) | null = null
      onboundary: ((ev: { name?: string; charIndex: number; charLength?: number }) => void) | null = null
      onend: (() => void) | null = null
      onerror: (() => void) | null = null
      constructor(t: string) {
        this.text = t
      }
    }
    const synth = {
      getVoices: () => [{ name: 'Microsoft Aria Online (Natural)', lang: 'en-US', localService: false }],
      cancel: vi.fn(),
      speak: (u: MockUtterance) => {
        utterances.push(u)
      },
      speaking: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }
    vi.stubGlobal('window', { speechSynthesis: synth, setTimeout, clearTimeout })
    vi.stubGlobal('SpeechSynthesisUtterance', MockUtterance)
    return { utterances }
  }

  it('returns null before speech and before any onboundary event arrives', () => {
    expect(deviceSpeechMetrics()).toBeNull()
    installMockSpeechSynthesis()
    speakTextInstant('see you mama')
    expect(deviceSpeechMetrics()).toBeNull()
  })

  it('tracks word boundary vowel profiles, decays cleanly over 450ms, becomes stale after >700ms post-word, and resets on cancelSpeech/onend', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-09T05:00:00Z'))

    const { utterances } = installMockSpeechSynthesis()
    speakTextInstant('see you mama')
    expect(utterances).toHaveLength(1)
    const u = utterances[0]
    u.onstart?.()

    // Word 1: "see" (with explicit charLength) -> wide pulse.
    const tSee = Date.now()
    u.onboundary?.({ name: 'word', charIndex: 0, charLength: 3 })
    const mSee = deviceSpeechMetrics(tSee + 30)
    expect(mSee).not.toBeNull()
    expect(mSee!.wide).toBeGreaterThan(0.8)
    expect(mSee!.round).toBe(0)
    expect(mSee!.rms).toBeGreaterThan(0.1)

    // Decays smoothly within <= 450ms.
    const mSeeLater = deviceSpeechMetrics(tSee + 300)
    expect(mSeeLater).not.toBeNull()
    expect(mSeeLater!.wide).toBeLessThan(mSee!.wide)
    expect(mSeeLater!.wide).toBeGreaterThan(0.1)

    // Brief inter-word pause (450 < elapsed <= 1150) returns quiet zero metrics rather than null.
    const mPause = deviceSpeechMetrics(tSee + 600)
    expect(mPause).toEqual({ rms: 0, open: 0, wide: 0, round: 0 })

    // Stale > 700ms after the 450ms word ended returns null for simulator fallback.
    expect(deviceSpeechMetrics(tSee + 1200)).toBeNull()

    // Word 2: "you" (without charLength) -> round pulse.
    vi.advanceTimersByTime(100)
    const tYou = Date.now()
    u.onboundary?.({ charIndex: 4 })
    const mYou = deviceSpeechMetrics(tYou + 20)
    expect(mYou).not.toBeNull()
    expect(mYou!.round).toBeGreaterThan(0.65)
    expect(mYou!.wide).toBeLessThan(0.15)

    // Word 3: "mama" -> high open, low wide/round.
    u.onboundary?.({ name: 'word', charIndex: 8, charLength: 4 })
    const mMama = deviceSpeechMetrics(Date.now() + 20)
    expect(mMama).not.toBeNull()
    expect(mMama!.open).toBeGreaterThan(0.85)
    expect(mMama!.wide).toBe(0)
    expect(mMama!.round).toBe(0)

    // cancelSpeech() clears boundary state immediately.
    cancelSpeech()
    expect(deviceSpeechMetrics()).toBeNull()

    // Settling via onend / onerror also clears boundary state cleanly.
    speakTextInstant('go')
    const u2 = utterances[1]
    u2.onboundary?.({ name: 'word', charIndex: 0 })
    expect(deviceSpeechMetrics(Date.now() + 10)).not.toBeNull()
    u2.onend?.()
    expect(deviceSpeechMetrics()).toBeNull()
  })
})
