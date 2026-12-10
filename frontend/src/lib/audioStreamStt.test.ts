import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAudioStreamSttController, resolveSttStreamUrl } from './audioStreamStt'

class FakePort {
  onmessage: ((ev: MessageEvent) => void) | null = null
}

class FakeWorkletNode {
  port = new FakePort()
  connect = vi.fn()
  disconnect = vi.fn()
}

class FakeWebSocket {
  static OPEN = 1
  static CONNECTING = 0
  static instances: FakeWebSocket[] = []
  readyState = FakeWebSocket.CONNECTING
  binaryType = 'blob'
  sent: Array<string | ArrayBuffer> = []
  private listeners = new Map<string, Set<(ev: unknown) => void>>()

  constructor(public url: string) {
    FakeWebSocket.instances.push(this)
  }

  addEventListener(type: string, fn: (ev: unknown) => void, opts?: { once?: boolean }) {
    let set = this.listeners.get(type)
    if (!set) {
      set = new Set()
      this.listeners.set(type, set)
    }
    const wrapped = opts?.once
      ? (ev: unknown) => {
          set?.delete(wrapped)
          fn(ev)
        }
      : fn
    set.add(wrapped)
  }

  removeEventListener(type: string, fn: (ev: unknown) => void) {
    this.listeners.get(type)?.delete(fn)
  }

  send(data: string | ArrayBuffer) {
    this.sent.push(data)
  }

  close() {
    this.readyState = 3
    this.emit('close', {})
  }

  emit(type: string, ev: unknown) {
    for (const fn of [...(this.listeners.get(type) || [])]) fn(ev)
  }

  openAndReady() {
    this.readyState = FakeWebSocket.OPEN
    this.emit('open', {})
    this.emit('message', { data: JSON.stringify({ type: 'ready', provider: 'gemini' }) })
  }
}

describe('audioStreamStt (Path A)', () => {
  const createdNodes: FakeWorkletNode[] = []
  const origWebSocket = globalThis.WebSocket
  const origWorklet = globalThis.AudioWorkletNode

  beforeEach(() => {
    FakeWebSocket.instances = []
    createdNodes.length = 0
    ;(globalThis as unknown as { WebSocket: typeof FakeWebSocket }).WebSocket = FakeWebSocket
    ;(globalThis as unknown as { AudioWorkletNode: unknown }).AudioWorkletNode = function () {
      const node = new FakeWorkletNode()
      createdNodes.push(node)
      return node
    }
  })

  afterEach(() => {
    globalThis.WebSocket = origWebSocket
    globalThis.AudioWorkletNode = origWorklet
    vi.useRealTimers()
  })

  it('resolves wss:// URLs cleanly across Vite proxy, direct VITE_API_URL, and Render wsUrl', () => {
    expect(
      resolveSttStreamUrl({
        wsUrl: 'wss://api.example.com/api/interview/stt/stream',
        token: 'tok1',
        context: { role: 'Backend Dev', skills: ['Python', 'FastAPI'] },
      }),
    ).toBe(
      'wss://api.example.com/api/interview/stt/stream?token=tok1&role=Backend+Dev&skills=%5B%22Python%22%2C%22FastAPI%22%5D',
    )

    expect(
      resolveSttStreamUrl({
        streamPath: '/api/interview/stt/stream',
        token: 'tok2',
        locationLike: { protocol: 'https:', host: 'app.example.com' },
        apiBase: '',
      }),
    ).toBe('wss://app.example.com/api/interview/stt/stream?token=tok2')

    expect(
      resolveSttStreamUrl({
        streamPath: '/api/interview/stt/stream',
        token: 'tok3',
        apiBase: 'http://127.0.0.1:8787',
      }),
    ).toBe('ws://127.0.0.1:8787/api/interview/stt/stream?token=tok3')
  })

  it('streams pre-roll + speech PCM16 over WebSocket, ignores hum/echo, and flushes on pause', async () => {
    const segments: string[] = []
    const interims: string[] = []
    const bargeIns: string[] = []
    const echoDropped = vi.fn()
    let aiSpeaking = false

    const fakeStream = {
      getAudioTracks: () => [{ readyState: 'live' }],
    } as unknown as MediaStream
    const fakeCtx = {
      state: 'running',
      audioWorklet: { addModule: vi.fn(async () => undefined) },
      createMediaStreamSource: () => ({ connect: vi.fn(), disconnect: vi.fn() }),
      createGain: () => ({ gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() }),
      destination: {},
    } as unknown as AudioContext

    const pendingCtrl = createAudioStreamSttController({
      getStream: () => fakeStream,
      getAudioContext: () => fakeCtx,
      isAiSpeaking: () => aiSpeaking,
      getTranscriptionContext: () => ({ role: 'Full Stack', skills: ['React', 'FastAPI'] }),
      fetchWsConfig: async () => ({
        enabled: true,
        provider: 'gemini',
        streamPath: '/api/interview/stt/stream',
        token: 'signed-tok',
      }),
      createWebSocket: (url) => new FakeWebSocket(url) as unknown as WebSocket,
      onInterimText: (t) => interims.push(t),
      onSegmentText: (t) => segments.push(t),
      onBargeIn: (a) => bargeIns.push(a),
      onEchoDropped: echoDropped,
    })

    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1))
    const ws = FakeWebSocket.instances[0]
    ws.openAndReady()
    const ctrl = await pendingCtrl
    expect(ctrl).not.toBeNull()

    await ctrl!.start()
    const worklet = createdNodes[0]
    expect(worklet).toBeDefined()

    const quietBuf = new Int16Array(1600).buffer
    const speechBuf = new Int16Array(1600).fill(3000).buffer

    // Quiet hum chunks should NOT be sent over WS (only kept in preRoll)
    worklet.port.onmessage?.({ data: { type: 'chunk', pcm: quietBuf, rms: 0.002, peak: 0.005 } } as MessageEvent)
    worklet.port.onmessage?.({ data: { type: 'chunk', pcm: quietBuf, rms: 0.003, peak: 0.007 } } as MessageEvent)
    expect(ws.sent.filter((s) => s instanceof ArrayBuffer)).toHaveLength(0)

    // While Ava speaks, low echo must not stream
    aiSpeaking = true
    worklet.port.onmessage?.({ data: { type: 'chunk', pcm: quietBuf, rms: 0.008, peak: 0.02 } } as MessageEvent)
    expect(ws.sent.filter((s) => s instanceof ArrayBuffer)).toHaveLength(0)

    // Silence after Ava stops: first chunk during 350ms post-TTS guard is held back, chunk after guard enters preRoll
    aiSpeaking = false
    const nowSpy = vi.spyOn(Date, 'now')
    const baseTime = 1_700_000_000_000
    nowSpy.mockReturnValue(baseTime)
    worklet.port.onmessage?.({ data: { type: 'chunk', pcm: quietBuf, rms: 0.001, peak: 0.002 } } as MessageEvent)
    nowSpy.mockReturnValue(baseTime + 400)
    worklet.port.onmessage?.({ data: { type: 'chunk', pcm: quietBuf, rms: 0.001, peak: 0.002 } } as MessageEvent)
    nowSpy.mockReturnValue(baseTime + 500)
    worklet.port.onmessage?.({ data: { type: 'chunk', pcm: speechBuf, rms: 0.08, peak: 0.2 } } as MessageEvent)
    expect(ctrl!.isSpeaking()).toBe(true)
    expect(ws.sent.filter((s) => s instanceof ArrayBuffer)).toHaveLength(2)

    // Hangover silence (9 frames * 100ms = 900ms) auto-flushes and sets transcribing
    for (let i = 1; i <= 9; i += 1) {
      nowSpy.mockReturnValue(baseTime + 500 + i * 100)
      worklet.port.onmessage?.({ data: { type: 'chunk', pcm: quietBuf, rms: 0.001, peak: 0.002 } } as MessageEvent)
    }
    expect(ctrl!.isSpeaking()).toBe(false)
    expect(ctrl!.transcribeInFlight()).toBe(true)

    ws.emit('message', {
      data: JSON.stringify({ type: 'interim', text: 'I built FastAPI', provider: 'gemini' }),
    })
    expect(interims).toEqual(['I built FastAPI'])

    const joined = ctrl!.joinTranscript(1000)

    ws.emit('message', {
      data: JSON.stringify({ type: 'final', text: 'I built FastAPI WebSockets.', provider: 'gemini' }),
    })
    ws.emit('message', {
      data: JSON.stringify({ type: 'turn_complete', provider: 'gemini' }),
    })
    await joined

    expect(segments).toEqual(['I built FastAPI WebSockets.'])
    expect(ctrl!.transcribeInFlight()).toBe(false)
    expect(bargeIns).toEqual([])
    nowSpy.mockRestore()
    await ctrl!.dispose()
  })

  it('reconnects transparently if idle WS closes before new speech arrives', async () => {
    const fakeStream = { getAudioTracks: () => [{ readyState: 'live' }] } as unknown as MediaStream
    const fakeCtx = {
      state: 'running',
      audioWorklet: { addModule: vi.fn(async () => undefined) },
      createMediaStreamSource: () => ({ connect: vi.fn(), disconnect: vi.fn() }),
      createGain: () => ({ gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() }),
      destination: {},
    } as unknown as AudioContext
    const segments: string[] = []
    const pendingCtrl = createAudioStreamSttController({
      getStream: () => fakeStream,
      getAudioContext: () => fakeCtx,
      isAiSpeaking: () => false,
      fetchWsConfig: async () => ({
        enabled: true,
        provider: 'gemini',
        streamPath: '/api/interview/stt/stream',
        token: 'tok-reconn',
      }),
      createWebSocket: (url) => new FakeWebSocket(url) as unknown as WebSocket,
      onSegmentText: (t) => segments.push(t),
    })

    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1))
    const ws1 = FakeWebSocket.instances[0]
    ws1.openAndReady()
    const ctrl = await pendingCtrl
    await ctrl!.start()

    ws1.close()
    const worklet = createdNodes[0]
    const speechBuf = new Int16Array(1600).fill(3000).buffer
    worklet.port.onmessage?.({ data: { type: 'chunk', pcm: speechBuf, rms: 0.08, peak: 0.2 } } as MessageEvent)

    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(2))
    const ws2 = FakeWebSocket.instances[1]
    ws2.openAndReady()
    await vi.waitFor(() => expect(ws2.sent.filter((s) => s instanceof ArrayBuffer)).toHaveLength(1))

    ws2.emit('message', {
      data: JSON.stringify({ type: 'final', text: 'Reconnected seamlessly.', provider: 'gemini' }),
    })
    ws2.emit('message', {
      data: JSON.stringify({ type: 'turn_complete', provider: 'gemini' }),
    })
    expect(segments).toEqual(['Reconnected seamlessly.'])
    await ctrl!.dispose()
  })

  it('returns null on unavailable streaming config so caller falls back cleanly', async () => {
    const ctrl = await createAudioStreamSttController({
      getStream: () => null,
      isAiSpeaking: () => false,
      onSegmentText: () => undefined,
      fetchWsConfig: async () => ({
        enabled: false,
        provider: 'gemini',
        streamPath: '/api/interview/stt/stream',
        token: null,
      }),
      createWebSocket: (url) => new FakeWebSocket(url) as unknown as WebSocket,
    })
    expect(ctrl).toBeNull()
    expect(FakeWebSocket.instances).toHaveLength(0)
  })

  it('resamples 48 kHz and 44.1 kHz WebAudio quantums continuously into 16 kHz Int16 chunks', async () => {
    const fs = await import('node:fs')
    const path = await import('node:path')
    const workletPath = path.resolve(__dirname, '../../public/pcm-capture-worklet.js')
    const code = fs.readFileSync(workletPath, 'utf8')

    for (const hwRate of [16000, 44100, 48000]) {
      const posted: Array<{ pcm: ArrayBuffer; rms: number; peak: number }> = []
      type MockProcCtor = new () => {
        port: { postMessage: (msg: unknown) => void }
        process: (inputs: Float32Array[][]) => boolean
      }
      let registeredCtor: MockProcCtor | null = null
      class MockAudioWorkletProcessor {
        port = { postMessage: (msg: unknown) => posted.push(msg as { pcm: ArrayBuffer; rms: number; peak: number }) }
      }
      const fn = new Function('AudioWorkletProcessor', 'sampleRate', 'registerProcessor', code)
      fn(MockAudioWorkletProcessor, hwRate, (_name: string, ctor: MockProcCtor) => {
        registeredCtor = ctor
      })
      expect(registeredCtor).not.toBeNull()
      const proc = new registeredCtor!()

      const totalHwSamples = Math.round(hwRate * 0.25)
      let cursor = 0
      while (cursor < totalHwSamples) {
        const len = Math.min(128, totalHwSamples - cursor)
        const block = new Float32Array(len)
        for (let i = 0; i < len; i += 1) {
          block[i] = 0.5 * Math.sin((2 * Math.PI * 440 * (cursor + i)) / hwRate)
        }
        expect(proc.process([[block]])).toBe(true)
        cursor += len
      }

      expect(posted.length).toBe(2)
      for (const chunk of posted) {
        expect(chunk.pcm.byteLength).toBe(3200)
        expect(chunk.peak).toBeGreaterThan(0.45)
        expect(chunk.peak).toBeLessThanOrEqual(0.501)
        expect(chunk.rms).toBeGreaterThan(0.32)
        expect(chunk.rms).toBeLessThan(0.38)
      }
    }
  })

  it('preserves multi-word barge-in across micro-pauses while aiSpeaking is true and commits final on hangover', async () => {
    const segments: string[] = []
    const echoDropped = vi.fn()
    const fakeStream = { getAudioTracks: () => [{ readyState: 'live' }] } as unknown as MediaStream
    const fakeCtx = {
      state: 'running',
      audioWorklet: { addModule: vi.fn(async () => undefined) },
      createMediaStreamSource: () => ({ connect: vi.fn(), disconnect: vi.fn() }),
      createGain: () => ({ gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() }),
      destination: {},
    } as unknown as AudioContext

    const pendingCtrl = createAudioStreamSttController({
      getStream: () => fakeStream,
      getAudioContext: () => fakeCtx,
      isAiSpeaking: () => true,
      fetchWsConfig: async () => ({
        enabled: true,
        provider: 'gemini',
        streamPath: '/api/interview/stt/stream',
        token: 'tok-barge',
      }),
      createWebSocket: (url) => new FakeWebSocket(url) as unknown as WebSocket,
      onSegmentText: (t) => segments.push(t),
      onEchoDropped: echoDropped,
    })

    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1))
    const ws = FakeWebSocket.instances[0]
    ws.openAndReady()
    const ctrl = await pendingCtrl
    await ctrl!.start()

    const worklet = createdNodes[0]
    const loudBuf = new Int16Array(1600).fill(5000).buffer
    const quietBuf = new Int16Array(1600).buffer

    // Loud candidate barge-in while Ava is speaking starts active utterance
    worklet.port.onmessage?.({ data: { type: 'chunk', pcm: loudBuf, rms: 0.08, peak: 0.25 } } as MessageEvent)
    expect(ctrl!.isSpeaking()).toBe(true)

    // Brief 100 ms gap between words while aiSpeaking stays true must NOT drop as echo
    worklet.port.onmessage?.({ data: { type: 'chunk', pcm: quietBuf, rms: 0.002, peak: 0.008 } } as MessageEvent)
    expect(echoDropped).not.toHaveBeenCalled()
    expect(ctrl!.isSpeaking()).toBe(true)

    // Finish remaining hangover (8 more quiet frames -> total 900 ms): sends flush rather than dropping echo
    for (let i = 0; i < 8; i += 1) {
      worklet.port.onmessage?.({ data: { type: 'chunk', pcm: quietBuf, rms: 0.002, peak: 0.008 } } as MessageEvent)
    }
    expect(echoDropped).not.toHaveBeenCalled()
    expect(ws.sent.some((s) => typeof s === 'string' && s.includes('"flush"'))).toBe(true)

    ws.emit('message', {
      data: JSON.stringify({ type: 'interim', text: 'I built microservices with FastAPI', provider: 'gemini' }),
    })
    ws.emit('message', {
      data: JSON.stringify({ type: 'turn_complete', provider: 'gemini' }),
    })
    expect(segments).toEqual(['I built microservices with FastAPI'])
    expect(ctrl!.transcribeInFlight()).toBe(false)
    await ctrl!.dispose()
  })

  it('unlocks awaitingFinalCount on flush timeout and commits interim hypothesis', async () => {
    vi.useFakeTimers()
    const segments: string[] = []
    const fakeStream = { getAudioTracks: () => [{ readyState: 'live' }] } as unknown as MediaStream
    const fakeCtx = {
      state: 'running',
      audioWorklet: { addModule: vi.fn(async () => undefined) },
      createMediaStreamSource: () => ({ connect: vi.fn(), disconnect: vi.fn() }),
      createGain: () => ({ gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() }),
      destination: {},
    } as unknown as AudioContext

    const pendingCtrl = createAudioStreamSttController({
      getStream: () => fakeStream,
      getAudioContext: () => fakeCtx,
      isAiSpeaking: () => false,
      fetchWsConfig: async () => ({
        enabled: true,
        provider: 'gemini',
        streamPath: '/api/interview/stt/stream',
        token: 'tok-timeout',
      }),
      createWebSocket: (url) => new FakeWebSocket(url) as unknown as WebSocket,
      onSegmentText: (t) => segments.push(t),
    })

    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1))
    const ws = FakeWebSocket.instances[0]
    ws.openAndReady()
    const ctrl = await pendingCtrl
    await ctrl!.start()

    const worklet = createdNodes[0]
    const speechBuf = new Int16Array(1600).fill(3000).buffer
    worklet.port.onmessage?.({ data: { type: 'chunk', pcm: speechBuf, rms: 0.05, peak: 0.15 } } as MessageEvent)
    ws.emit('message', {
      data: JSON.stringify({ type: 'interim', text: 'Deployed Docker containers on Render.', provider: 'gemini' }),
    })
    await ctrl!.flush()
    expect(ctrl!.transcribeInFlight()).toBe(true)

    // Upstream stalls and never emits turn_complete; safety timer unlocks UI & saves interim text
    await vi.advanceTimersByTimeAsync(4_500)
    expect(ctrl!.transcribeInFlight()).toBe(false)
    expect(segments).toEqual(['Deployed Docker containers on Render.'])
    await ctrl!.dispose()
  })

  it('reuses the live AudioWorklet graph across multi-question flush/stop/start transitions without dropping Q2+', async () => {
    let roleIdx = 0
    const roles = ['Q1: Intro', 'Q2: Architecture', 'Q3: Scaling']
    const segments: string[] = []
    const fakeStream = { getAudioTracks: () => [{ readyState: 'live' }] } as unknown as MediaStream
    const fakeCtx = {
      state: 'running',
      audioWorklet: { addModule: vi.fn(async () => undefined) },
      createMediaStreamSource: vi.fn(() => ({ connect: vi.fn(), disconnect: vi.fn() })),
      createGain: () => ({ gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() }),
      destination: {},
    } as unknown as AudioContext

    const pendingCtrl = createAudioStreamSttController({
      getStream: () => fakeStream,
      getAudioContext: () => fakeCtx,
      isAiSpeaking: () => false,
      getTranscriptionContext: () => ({ role: roles[roleIdx], skills: ['FastAPI'] }),
      fetchWsConfig: async () => ({
        enabled: true,
        provider: 'gemini',
        streamPath: '/api/interview/stt/stream',
        token: 'tok-multi-q',
      }),
      createWebSocket: (url) => new FakeWebSocket(url) as unknown as WebSocket,
      onSegmentText: (t) => segments.push(t),
    })

    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1))
    const ws = FakeWebSocket.instances[0]
    ws.openAndReady()
    const ctrl = await pendingCtrl
    const speechBuf = new Int16Array(1600).fill(3500).buffer

    for (let q = 0; q < 3; q += 1) {
      roleIdx = q
      await ctrl!.start()
      const worklet = createdNodes[0]
      expect(createdNodes).toHaveLength(1)
      worklet.port.onmessage?.({ data: { type: 'chunk', pcm: speechBuf, rms: 0.06, peak: 0.2 } } as MessageEvent)
      await ctrl!.flush()
      ws.emit('message', {
        data: JSON.stringify({ type: 'final', text: `Answer for Q${q + 1}`, provider: 'gemini' }),
      })
      ws.emit('message', {
        data: JSON.stringify({ type: 'turn_complete', provider: 'gemini' }),
      })
      await ctrl!.stop()
    }

    expect(segments).toEqual(['Answer for Q1', 'Answer for Q2', 'Answer for Q3'])
    const contextMsgs = ws.sent
      .filter((s): s is string => typeof s === 'string' && s.includes('"context"'))
      .map((s) => JSON.parse(s).role)
    expect(contextMsgs).toEqual(['Q1: Intro', 'Q2: Architecture', 'Q3: Scaling'])
    await ctrl!.dispose()
  })

  it('clears transcribeInFlight 350 ms after final arrives even if turn_complete never arrives', async () => {
    vi.useFakeTimers()
    const segments: string[] = []
    const fakeStream = { getAudioTracks: () => [{ readyState: 'live' }] } as unknown as MediaStream
    const fakeCtx = {
      state: 'running',
      audioWorklet: { addModule: vi.fn(async () => undefined) },
      createMediaStreamSource: vi.fn(() => ({ connect: vi.fn(), disconnect: vi.fn() })),
      createGain: () => ({ gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() }),
      destination: {},
    } as unknown as AudioContext

    const pendingCtrl = createAudioStreamSttController({
      getStream: () => fakeStream,
      getAudioContext: () => fakeCtx,
      isAiSpeaking: () => false,
      fetchWsConfig: async () => ({
        enabled: true,
        provider: 'gemini',
        streamPath: '/api/interview/stt/stream',
        token: 'tok-settle',
      }),
      createWebSocket: (url) => new FakeWebSocket(url) as unknown as WebSocket,
      onSegmentText: (t) => segments.push(t),
    })

    await vi.advanceTimersByTimeAsync(0)
    const ws = FakeWebSocket.instances[0]
    ws.openAndReady()
    await vi.advanceTimersByTimeAsync(0)
    const ctrl = await pendingCtrl
    await ctrl!.start()

    const worklet = createdNodes[0]
    const speechBuf = new Int16Array(1600).fill(3500).buffer
    worklet.port.onmessage?.({ data: { type: 'chunk', pcm: speechBuf, rms: 0.06, peak: 0.2 } } as MessageEvent)
    const flushing = ctrl!.flush()
    await vi.advanceTimersByTimeAsync(0)
    expect(ctrl!.transcribeInFlight()).toBe(true)

    // Emit final without turn_complete: POST_FINAL_SETTLE_MS (350ms) should clear awaitingFinalCount cleanly.
    ws.emit('message', {
      data: JSON.stringify({ type: 'final', text: 'I built event pipelines.', provider: 'gemini' }),
    })
    await flushing
    expect(segments).toEqual(['I built event pipelines.'])
    expect(ctrl!.transcribeInFlight()).toBe(true)

    await vi.advanceTimersByTimeAsync(360)
    expect(ctrl!.transcribeInFlight()).toBe(false)
    await ctrl!.dispose()
  })

  it('propagates deepgram provider accurately when final events come from Deepgram Nova-3', async () => {
    const providers: string[] = []
    const segments: string[] = []
    const fakeStream = { getAudioTracks: () => [{ readyState: 'live' }] } as unknown as MediaStream
    const fakeCtx = {
      state: 'running',
      audioWorklet: { addModule: vi.fn(async () => undefined) },
      createMediaStreamSource: () => ({ connect: vi.fn(), disconnect: vi.fn() }),
      createGain: () => ({ gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() }),
      destination: {},
    } as unknown as AudioContext

    const pendingCtrl = createAudioStreamSttController({
      getStream: () => fakeStream,
      getAudioContext: () => fakeCtx,
      isAiSpeaking: () => false,
      fetchWsConfig: async () => ({
        enabled: true,
        provider: 'deepgram',
        streamPath: '/api/interview/stt/stream',
        token: 'tok-dg',
      }),
      createWebSocket: (url) => new FakeWebSocket(url) as unknown as WebSocket,
      onSegmentText: (t) => segments.push(t),
      onTranscriptionProvider: (p) => providers.push(p),
    })

    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1))
    const ws = FakeWebSocket.instances[0]
    ws.readyState = FakeWebSocket.OPEN
    ws.emit('open', {})
    ws.emit('message', { data: JSON.stringify({ type: 'ready', provider: 'deepgram' }) })
    const ctrl = await pendingCtrl
    await ctrl!.start()

    const worklet = createdNodes[0]
    const speechBuf = new Int16Array(1600).fill(3500).buffer
    worklet.port.onmessage?.({ data: { type: 'chunk', pcm: speechBuf, rms: 0.06, peak: 0.2 } } as MessageEvent)
    await ctrl!.flush()

    ws.emit('message', {
      data: JSON.stringify({ type: 'final', text: 'Built Kafka pipelines in Python.', provider: 'deepgram' }),
    })
    ws.emit('message', {
      data: JSON.stringify({ type: 'turn_complete', provider: 'deepgram' }),
    })

    expect(segments).toEqual(['Built Kafka pipelines in Python.'])
    expect(providers).toEqual(['deepgram'])
    await ctrl!.dispose()
  })

  it('triggers onFallbackNeeded on 2nd consecutive streaming error without stalling', async () => {
    const errors: string[] = []
    const fallbacks: string[] = []
    const fakeStream = { getAudioTracks: () => [{ readyState: 'live' }] } as unknown as MediaStream
    const fakeCtx = {
      state: 'running',
      audioWorklet: { addModule: vi.fn(async () => undefined) },
      createMediaStreamSource: () => ({ connect: vi.fn(), disconnect: vi.fn() }),
      createGain: () => ({ gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() }),
      destination: {},
    } as unknown as AudioContext

    const pendingCtrl = createAudioStreamSttController({
      getStream: () => fakeStream,
      getAudioContext: () => fakeCtx,
      isAiSpeaking: () => false,
      fetchWsConfig: async () => ({
        enabled: true,
        provider: 'deepgram',
        streamPath: '/api/interview/stt/stream',
        token: 'tok-err',
      }),
      createWebSocket: (url) => new FakeWebSocket(url) as unknown as WebSocket,
      onSegmentText: () => undefined,
      onError: (m) => errors.push(m),
      onFallbackNeeded: (r) => fallbacks.push(r),
    })

    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1))
    const ws = FakeWebSocket.instances[0]
    ws.readyState = FakeWebSocket.OPEN
    ws.emit('open', {})
    ws.emit('message', { data: JSON.stringify({ type: 'ready', provider: 'deepgram' }) })
    const ctrl = await pendingCtrl
    await ctrl!.start()

    ws.emit('message', { data: JSON.stringify({ type: 'error', detail: 'transient failure', provider: 'deepgram' }) })
    expect(errors).toHaveLength(1)
    expect(fallbacks).toHaveLength(0)

    ws.emit('message', { data: JSON.stringify({ type: 'error', detail: 'persistent failure', provider: 'deepgram' }) })
    expect(errors).toHaveLength(2)
    expect(fallbacks).toEqual(['persistent failure'])
    await ctrl!.dispose()
  })

  it('finalizes an active speech turn briskly on activity_end and ignores idle activity_end', async () => {
    const segments: string[] = []
    const fakeStream = { getAudioTracks: () => [{ readyState: 'live' }] } as unknown as MediaStream
    const fakeCtx = {
      state: 'running',
      audioWorklet: { addModule: vi.fn(async () => undefined) },
      createMediaStreamSource: () => ({ connect: vi.fn(), disconnect: vi.fn() }),
      createGain: () => ({ gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() }),
      destination: {},
    } as unknown as AudioContext

    const pendingCtrl = createAudioStreamSttController({
      getStream: () => fakeStream,
      getAudioContext: () => fakeCtx,
      isAiSpeaking: () => false,
      fetchWsConfig: async () => ({
        enabled: true,
        provider: 'deepgram',
        streamPath: '/api/interview/stt/stream',
        token: 'tok-act-end',
      }),
      createWebSocket: (url) => new FakeWebSocket(url) as unknown as WebSocket,
      onSegmentText: (t) => segments.push(t),
    })

    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1))
    const ws = FakeWebSocket.instances[0]
    ws.readyState = FakeWebSocket.OPEN
    ws.emit('open', {})
    ws.emit('message', { data: JSON.stringify({ type: 'ready', provider: 'deepgram' }) })
    const ctrl = await pendingCtrl
    await ctrl!.start()

    // Idle activity_end when not speaking must NOT trigger a flush
    ws.emit('message', { data: JSON.stringify({ type: 'activity_end', provider: 'deepgram' }) })
    expect(ws.sent.filter((s) => typeof s === 'string' && s.includes('"flush"'))).toHaveLength(0)
    expect(ctrl!.transcribeInFlight()).toBe(false)

    // Start speaking (one speech chunk), then receive Deepgram activity_end before hangoverMs expires
    const worklet = createdNodes[0]
    const speechBuf = new Int16Array(1600).fill(3500).buffer
    worklet.port.onmessage?.({ data: { type: 'chunk', pcm: speechBuf, rms: 0.06, peak: 0.2 } } as MessageEvent)
    expect(ctrl!.isSpeaking()).toBe(true)

    ws.emit('message', { data: JSON.stringify({ type: 'activity_end', provider: 'deepgram' }) })
    expect(ctrl!.isSpeaking()).toBe(false)
    expect(ctrl!.transcribeInFlight()).toBe(true)
    expect(ws.sent.filter((s) => typeof s === 'string' && s.includes('"flush"'))).toHaveLength(1)

    ws.emit('message', {
      data: JSON.stringify({ type: 'final', text: 'Finished on UtteranceEnd.', provider: 'deepgram' }),
    })
    ws.emit('message', {
      data: JSON.stringify({ type: 'turn_complete', provider: 'deepgram' }),
    })
    expect(segments).toEqual(['Finished on UtteranceEnd.'])
    expect(ctrl!.transcribeInFlight()).toBe(false)
    await ctrl!.dispose()
  })

  it('respects calibratedNoiseFloor when gating candidate speech in onWorkletChunk', async () => {
    const fakeStream = { getAudioTracks: () => [{ readyState: 'live' }] } as unknown as MediaStream
    const fakeCtx = {
      state: 'running',
      audioWorklet: { addModule: vi.fn(async () => undefined) },
      createMediaStreamSource: () => ({ connect: vi.fn(), disconnect: vi.fn() }),
      createGain: () => ({ gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() }),
      destination: {},
    } as unknown as AudioContext

    const pendingCtrl = createAudioStreamSttController({
      getStream: () => fakeStream,
      getAudioContext: () => fakeCtx,
      isAiSpeaking: () => false,
      calibratedNoiseFloor: 0.01,
      fetchWsConfig: async () => ({
        enabled: true,
        provider: 'deepgram',
        streamPath: '/api/interview/stt/stream',
        token: 'tok-cal',
      }),
      createWebSocket: (url) => new FakeWebSocket(url) as unknown as WebSocket,
      onSegmentText: () => undefined,
    })

    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1))
    const ws = FakeWebSocket.instances[0]
    ws.openAndReady()
    const ctrl = await pendingCtrl
    await ctrl!.start()

    const worklet = createdNodes[0]
    const ambientBuf = new Int16Array(1600).fill(500).buffer
    const speechBuf = new Int16Array(1600).fill(3500).buffer

    // rms=0.015 > MIN_SPEECH_RMS (0.0035), but < calibratedNoiseFloor * 2.4 (0.024) -> stays idle
    worklet.port.onmessage?.({
      data: { type: 'chunk', pcm: ambientBuf, rms: 0.015, peak: 0.04, noiseFloor: 0.002 },
    } as MessageEvent)
    expect(ctrl!.isSpeaking()).toBe(false)
    expect(ws.sent.filter((s) => s instanceof ArrayBuffer)).toHaveLength(0)

    // rms=0.05 >= 0.024 -> starts speaking
    worklet.port.onmessage?.({
      data: { type: 'chunk', pcm: speechBuf, rms: 0.05, peak: 0.15, noiseFloor: 0.002 },
    } as MessageEvent)
    expect(ctrl!.isSpeaking()).toBe(true)
    await ctrl!.dispose()
  })
})
