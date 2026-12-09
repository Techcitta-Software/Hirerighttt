/**
 * Dedicated audio-thread PCM capture worklet for Path A streaming STT.
 * Downsamples hardware sampleRate (48 kHz / 44.1 kHz / 16 kHz / etc.) to 16 kHz mono Int16
 * with exact phase continuity across 128-sample WebAudio render quantums and posts ~100 ms
 * (1600 sample) buffers along with frame RMS & peak energy.
 */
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
    this._peak = 0
  }

  _pushSample(s) {
    const clamped = s < -1 ? -1 : s > 1 ? 1 : s
    const abs = clamped < 0 ? -clamped : clamped
    if (abs > this._peak) this._peak = abs
    this._sumSq += clamped * clamped
    this._out[this._outLen++] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff

    if (this._outLen >= this._chunkSamples) {
      const rms = Math.sqrt(this._sumSq / this._outLen)
      const pcm = this._out
      this.port.postMessage(
        { type: 'chunk', pcm: pcm.buffer, rms, peak: this._peak },
        [pcm.buffer],
      )
      this._out = new Int16Array(this._chunkSamples)
      this._outLen = 0
      this._sumSq = 0
      this._peak = 0
    }
  }

  process(inputs) {
    const channel = inputs && inputs[0] && inputs[0][0]
    if (!channel || channel.length === 0) return true

    if (Math.abs(sampleRate - this._targetRate) < 1) {
      for (let i = 0; i < channel.length; i += 1) {
        this._pushSample(channel[i])
      }
      return true
    }

    while (this._pos < channel.length) {
      const idx = Math.floor(this._pos)
      const frac = this._pos - idx
      let sample
      if (idx < 0) {
        const a = this._hasPrev ? this._prev : channel[0]
        sample = a + (channel[0] - a) * frac
      } else if (idx + 1 < channel.length) {
        const a = channel[idx]
        sample = a + (channel[idx + 1] - a) * frac
      } else if (frac === 0) {
        sample = channel[idx]
      } else {
        // Fractional step straddling block end: finish cleanly at start of next quantum.
        break
      }
      this._pushSample(sample)
      this._pos += this._step
    }
    this._pos -= channel.length
    this._prev = channel[channel.length - 1]
    this._hasPrev = true
    return true
  }
}

registerProcessor('pcm-capture-worklet', PcmCaptureWorklet)
