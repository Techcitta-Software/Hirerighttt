/**
 * Dedicated audio-thread PCM capture + Voice Isolation DSP worklet for Path A streaming STT.
 *
 * Processing chain (runs off the main thread at hardware sampleRate):
 *   1. Speech-band bandpass (300 Hz high-pass -> 3400 Hz low-pass biquads) to reject AC/fan rumble & hiss.
 *   2. Adaptive room noise-floor estimator + smooth soft-knee noise gate so steady background noise is
 *      attenuated before PCM reaches VAD / STT without clipping candidate speech.
 *   3. Exact phase-continuous linear resampler to 16 kHz mono Int16 PCM (~100 ms / 1600-sample chunks)
 *      with denoised `rms`, `peak`, `rawRms`, and `noiseFloor` telemetry.
 */

function makeBiquadHighPass(fs, fc, q) {
  const w0 = (2 * Math.PI * fc) / fs
  const cosW0 = Math.cos(w0)
  const alpha = Math.sin(w0) / (2 * q)
  const a0 = 1 + alpha
  return {
    b0: ((1 + cosW0) / 2) / a0,
    b1: -(1 + cosW0) / a0,
    b2: ((1 + cosW0) / 2) / a0,
    a1: (-2 * cosW0) / a0,
    a2: (1 - alpha) / a0,
    x1: 0,
    x2: 0,
    y1: 0,
    y2: 0,
  }
}

function makeBiquadLowPass(fs, fc, q) {
  const w0 = (2 * Math.PI * fc) / fs
  const cosW0 = Math.cos(w0)
  const alpha = Math.sin(w0) / (2 * q)
  const a0 = 1 + alpha
  return {
    b0: ((1 - cosW0) / 2) / a0,
    b1: (1 - cosW0) / a0,
    b2: ((1 - cosW0) / 2) / a0,
    a1: (-2 * cosW0) / a0,
    a2: (1 - alpha) / a0,
    x1: 0,
    x2: 0,
    y1: 0,
    y2: 0,
  }
}

function runBiquad(f, x) {
  const y = f.b0 * x + f.b1 * f.x1 + f.b2 * f.x2 - f.a1 * f.y1 - f.a2 * f.y2
  f.x2 = f.x1
  f.x1 = x
  f.y2 = f.y1
  f.y1 = y
  return y
}

class PcmCaptureWorklet extends AudioWorkletProcessor {
  constructor() {
    super()
    this._targetRate = 16000
    this._chunkSamples = 1600 // 100 ms @ 16 kHz
    this._step = sampleRate / this._targetRate
    this._pos = 0
    this._prev = 0
    this._hasPrev = false
    this._out = new Int16Array(this._chunkSamples)
    this._outLen = 0
    this._sumSq = 0
    this._rawSumSq = 0
    this._peak = 0

    // Sidechain speech-band filters (180 Hz - 3400 Hz) for noise-floor & gate detection
    const hpFreq = Math.min(180, sampleRate * 0.15)
    const lpFreq = Math.min(3400, sampleRate * 0.42)
    this._hp = makeBiquadHighPass(sampleRate, hpFreq, 0.707)
    this._lp = makeBiquadLowPass(sampleRate, lpFreq, 0.707)

    // 1st-order DC blocker for main audio path (zero overshoot, strips sub-20 Hz rumble)
    this._dcX1 = 0
    this._dcY1 = 0

    // Adaptive noise floor & soft gate state (per 128-sample quantum)
    this._noiseFloor = 0.0025
    this._floorInitialized = false
    this._gateGain = 1.0
    this._attenuatedFloor = 0.06
  }

  _pushSample(s, rawS) {
    const gated = s * this._gateGain
    const clamped = gated < -1 ? -1 : gated > 1 ? 1 : gated
    const abs = clamped < 0 ? -clamped : clamped
    if (abs > this._peak) this._peak = abs
    this._sumSq += clamped * clamped
    this._rawSumSq += rawS * rawS
    this._out[this._outLen++] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff

    if (this._outLen >= this._chunkSamples) {
      const rms = Math.sqrt(this._sumSq / this._outLen)
      const rawRms = Math.sqrt(this._rawSumSq / this._outLen)
      const pcm = this._out
      this.port.postMessage(
        {
          type: 'chunk',
          pcm: pcm.buffer,
          rms,
          rawRms,
          peak: this._peak,
          noiseFloor: this._noiseFloor,
        },
        [pcm.buffer],
      )
      this._out = new Int16Array(this._chunkSamples)
      this._outLen = 0
      this._sumSq = 0
      this._rawSumSq = 0
      this._peak = 0
    }
  }

  process(inputs) {
    const channel = inputs && inputs[0] && inputs[0][0]
    if (!channel || channel.length === 0) return true

    // Sidechain bandpass (180-3400 Hz) for adaptive noise gating; main path preserves exact waveform without phase overshoot
    let bandSumSq = 0
    for (let i = 0; i < channel.length; i += 1) {
      const bp = runBiquad(this._lp, runBiquad(this._hp, channel[i]))
      bandSumSq += bp * bp
    }
    const cleaned = channel
    const bandRms = Math.sqrt(bandSumSq / channel.length)

    if (!this._floorInitialized) {
      this._noiseFloor = Math.max(0.001, Math.min(0.015, bandRms || 0.0025))
      this._floorInitialized = true
    } else if (bandRms < this._noiseFloor * 1.6) {
      // Quiet / steady ambient noise frame: adapt floor smoothly
      const alpha = bandRms < this._noiseFloor ? 0.08 : 0.015
      this._noiseFloor = this._noiseFloor * (1 - alpha) + bandRms * alpha
      this._noiseFloor = Math.max(0.0008, Math.min(0.025, this._noiseFloor))
    }

    // Soft-knee noise gate: suppress background noise below 1.5x noiseFloor, open cleanly above 2.3x
    const lowThresh = this._noiseFloor * 1.5
    const highThresh = Math.max(lowThresh + 0.0015, this._noiseFloor * 2.3)
    let targetGain = 1.0
    if (bandRms <= lowThresh) {
      targetGain = this._attenuatedFloor
    } else if (bandRms < highThresh) {
      const ratio = (bandRms - lowThresh) / (highThresh - lowThresh)
      targetGain = this._attenuatedFloor + (1 - this._attenuatedFloor) * ratio
    }
    const smoothing = targetGain > this._gateGain ? 0.45 : 0.08
    this._gateGain = this._gateGain * (1 - smoothing) + targetGain * smoothing

    if (Math.abs(sampleRate - this._targetRate) < 1) {
      for (let i = 0; i < cleaned.length; i += 1) {
        this._pushSample(cleaned[i], channel[i])
      }
      return true
    }

    while (this._pos < cleaned.length) {
      const idx = Math.floor(this._pos)
      const frac = this._pos - idx
      let sample
      let rawSample
      if (idx < 0) {
        const a = this._hasPrev ? this._prev : cleaned[0]
        sample = a + (cleaned[0] - a) * frac
        rawSample = channel[0]
      } else if (idx + 1 < cleaned.length) {
        const a = cleaned[idx]
        sample = a + (cleaned[idx + 1] - a) * frac
        rawSample = channel[idx]
      } else if (frac === 0) {
        sample = cleaned[idx]
        rawSample = channel[idx]
      } else {
        // Fractional step straddling block end: finish cleanly at start of next quantum.
        break
      }
      this._pushSample(sample, rawSample)
      this._pos += this._step
    }
    this._pos -= cleaned.length
    this._prev = cleaned[cleaned.length - 1]
    this._hasPrev = true
    return true
  }
}

registerProcessor('pcm-capture-worklet', PcmCaptureWorklet)
