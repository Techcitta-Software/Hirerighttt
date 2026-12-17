/**
 * Path A Real-Time Streaming STT:
 *   Browser AudioWorklet (16 kHz mono Int16 PCM + local pre-roll & barge-in energy gate)
 *   -> FastAPI WebSocket (`wss://.../api/interview/stt/stream`)
 *   -> Configured streaming STT provider (Deepgram Nova-3 or Gemini Live when STT_LIVE_MODEL is set)
 *
 * Implements the exact `MoonshineVadSttController` interface so `InterviewPage` can use
 * streaming STT as primary while keeping Silero VAD + REST STT / Moonshine WASM as fallback.
 */

import {
  createBargeInGate,
  createSegmentEchoTracker,
  type BargeInAction,
} from './bargeInGate'
import { fetchSttWsConfig, type GeminiSttContext, type SttWsConfig } from './geminiStt'
import type { MoonshineVadSttController, MoonshineVadSttHandlers } from './moonshineVadStt'

const WORKLET_NAME = 'pcm-capture-worklet'
const WORKLET_URL = '/pcm-capture-worklet.js'
const WORKLET_FRAME_MS = 100
/** Number of quiet 100 ms pre-roll frames kept so first syllables are never clipped (~400 ms). */
const PRE_ROLL_FRAMES = 4
/** Keep streaming quiet tail audio briefly after speech fades so final words commit cleanly. */
const SPEECH_HANGOVER_MS = 750
/** Minimum RMS & peak energy to treat an AudioWorklet frame as candidate speech (friendly to quiet laptop mics). */
const MIN_SPEECH_RMS = 0.0035
const MIN_SPEECH_PEAK = 0.012
/** Maximum time to wait for a final/turn_complete after sending flush before unlocking UI/submit. */
const FINAL_FLUSH_TIMEOUT_MS = 3_200
/** Short grace after receiving `final` in case a second final chunk or `turn_complete` is right behind it. */
const POST_FINAL_SETTLE_MS = 350
/** Absorb laptop speaker reverb right after TTS stops before opening candidate capture. */
const POST_TTS_ECHO_GUARD_MS = 350
const WS_OPEN_TIMEOUT_MS = 6_000
const WS_KEEPALIVE_MS = 20_000
const CANDIDATE_SPEECH_PROB = 0.85
const QUIET_FRAME_PROB = 0.1

export type AudioStreamSttHandlers = MoonshineVadSttHandlers & {
  onInterimText?: (text: string) => void
  onFallbackNeeded?: (reason: string) => void
  fetchWsConfig?: () => Promise<SttWsConfig | null>
  createWebSocket?: (url: string) => WebSocket
  calibratedNoiseFloor?: number
  getCalibratedNoiseFloor?: () => number
}

type PendingUtteranceMeta = {
  startedAt: number
  endedAt: number
}

const loadedWorkletContexts = new WeakSet<AudioContext>()

/** Pure helper: derive full WebSocket URL (`ws://` or `wss://`) for FastAPI streaming STT. */
export function resolveSttStreamUrl(params: {
  wsUrl?: string | null
  streamPath?: string
  token?: string | null
  context?: GeminiSttContext
  apiBase?: string
  locationLike?: Pick<Location, 'protocol' | 'host'> | null
}): string {
  const path = params.streamPath || '/api/interview/stt/stream'
  let base = (params.wsUrl || '').trim()
  if (!base) {
    const apiBase = (params.apiBase ?? import.meta.env.VITE_API_URL ?? '').trim().replace(/\/$/, '')
    if (apiBase.startsWith('https://')) base = `wss://${apiBase.slice('https://'.length)}${path}`
    else if (apiBase.startsWith('http://')) base = `ws://${apiBase.slice('http://'.length)}${path}`
    else if (params.locationLike?.host) {
      const proto = params.locationLike.protocol === 'https:' ? 'wss:' : 'ws:'
      base = `${proto}//${params.locationLike.host}${path}`
    } else {
      base = `ws://127.0.0.1:8787${path}`
    }
  }
  const qs = new URLSearchParams()
  if (params.token) qs.set('token', params.token)
  if (params.context?.role) qs.set('role', params.context.role.slice(0, 120))
  if (params.context?.topic) qs.set('topic', params.context.topic.slice(0, 120))
  if (params.context?.keywords?.length) qs.set('keywords', JSON.stringify(params.context.keywords.slice(0, 20)))
  if (params.context?.skills?.length) qs.set('skills', JSON.stringify(params.context.skills.slice(0, 20)))
  const query = qs.toString()
  return query ? `${base}${base.includes('?') ? '&' : '?'}${query}` : base
}

/** Whether the browser supports Path A capture (`AudioContext`, `AudioWorkletNode`, `WebSocket`). */
export function isAudioWorkletStreamingSupported(): boolean {
  if (typeof window === 'undefined') return false
  return (
    typeof WebSocket !== 'undefined' &&
    typeof AudioWorkletNode !== 'undefined' &&
    Boolean(window.AudioContext || (window as unknown as { webkitAudioContext?: unknown }).webkitAudioContext)
  )
}

async function ensureWorkletModuleLoaded(ctx: AudioContext): Promise<void> {
  if (loadedWorkletContexts.has(ctx)) return
  if (!ctx.audioWorklet) throw new Error('AudioWorklet is not supported in this browser.')
  await ctx.audioWorklet.addModule(WORKLET_URL)
  loadedWorkletContexts.add(ctx)
}

/**
 * Create a streaming AudioWorklet -> FastAPI WebSocket STT controller.
 * Returns `null` cleanly if streaming isn't enabled, unsupported, or initial connection fails
 * so the caller transparently falls back to batch Silero VAD + REST STT / Moonshine.
 */
export async function createAudioStreamSttController(
  handlers: AudioStreamSttHandlers,
): Promise<MoonshineVadSttController | null> {
  if (!isAudioWorkletStreamingSupported() && !handlers.createWebSocket) return null

  const getWsConfig = handlers.fetchWsConfig ?? fetchSttWsConfig
  let cfg: SttWsConfig | null = null
  try {
    cfg = await getWsConfig()
  } catch {
    return null
  }
  if (!cfg?.enabled) return null

  let destroyed = false
  let wantListening = false
  let capturing = false
  let speaking = false
  let hangoverMs = 0
  let prevAiSpeaking = false
  let aiQuietHoldUntil = 0
  let utteranceDirty = false
  let awaitingFinalCount = 0
  let hadFinalInFlush = false
  let currentStartedAt = 0
  let lastVoicedAt = 0
  let latestInterimText = ''
  let streamProvider: 'gemini' | 'deepgram' = cfg.provider === 'deepgram' ? 'deepgram' : 'gemini'
  let consecutiveStreamErrors = 0
  let flushTimeoutTimer: ReturnType<typeof setTimeout> | undefined
  let postFinalSettleTimer: ReturnType<typeof setTimeout> | undefined
  let preRoll: ArrayBuffer[] = []
  let pendingOutbound: ArrayBuffer[] = []
  let reconnecting = false
  const pendingMeta: PendingUtteranceMeta[] = []
  const flushWaiters = new Set<() => void>()

  const gate = createBargeInGate()
  const echo = createSegmentEchoTracker()

  let ws: WebSocket | null = null
  let keepaliveTimer: ReturnType<typeof setInterval> | undefined
  let audioCtx: AudioContext | null = null
  let ownedAudioCtx: AudioContext | null = null
  let attachedStream: MediaStream | null = null
  let sourceNode: MediaStreamAudioSourceNode | null = null
  let workletNode: AudioWorkletNode | null = null
  let muteGain: GainNode | null = null

  const clearFlushTimeout = () => {
    if (flushTimeoutTimer !== undefined) {
      clearTimeout(flushTimeoutTimer)
      flushTimeoutTimer = undefined
    }
    if (postFinalSettleTimer !== undefined) {
      clearTimeout(postFinalSettleTimer)
      postFinalSettleTimer = undefined
    }
  }

  const notifyFlushWaiters = () => {
    if (awaitingFinalCount === 0) {
      clearFlushTimeout()
      for (const fn of [...flushWaiters]) fn()
      flushWaiters.clear()
    }
  }

  const commitFallbackInterimIfNeeded = () => {
    const fallback = latestInterimText.trim()
    latestInterimText = ''
    if (!fallback) return
    const meta = pendingMeta.shift() ?? {
      startedAt: currentStartedAt || Date.now(),
      endedAt: lastVoicedAt || Date.now(),
    }
    handlers.onTranscriptionProvider?.(streamProvider)
    handlers.onSegmentText(fallback, meta.endedAt, meta.startedAt)
  }

  const scheduleFlushTimeout = () => {
    clearFlushTimeout()
    flushTimeoutTimer = setTimeout(() => {
      flushTimeoutTimer = undefined
      if (destroyed || awaitingFinalCount === 0) return
      commitFallbackInterimIfNeeded()
      utteranceDirty = false
      awaitingFinalCount = 0
      handlers.onTranscribing?.(false)
      notifyFlushWaiters()
    }, FINAL_FLUSH_TIMEOUT_MS)
  }

  const sendControl = (payload: Record<string, unknown>) => {
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify(payload))
      } catch {
        // socket closing
      }
    }
  }

  const drainPendingOutbound = () => {
    if (!ws || ws.readyState !== WebSocket.OPEN || pendingOutbound.length === 0) return
    const queued = pendingOutbound
    pendingOutbound = []
    for (const buf of queued) {
      ws.send(buf)
      utteranceDirty = true
    }
  }

  const sendBinary = (buf: ArrayBuffer, markVoiced = true) => {
    if (ws && ws.readyState === WebSocket.OPEN) {
      drainPendingOutbound()
      try {
        ws.send(buf)
        if (markVoiced) utteranceDirty = true
        return true
      } catch {
        // Fall through to buffer & reconnect.
      }
    }
    if (pendingOutbound.length < 100) {
      pendingOutbound.push(buf)
      if (markVoiced) utteranceDirty = true
    }
    if (!reconnecting && !destroyed) {
      reconnecting = true
      void openWebSocket()
        .then(() => {
          drainPendingOutbound()
        })
        .catch(() => {
          pendingOutbound = []
          handlers.onFallbackNeeded?.('Streaming voice connection closed.')
        })
        .finally(() => {
          reconnecting = false
        })
    }
    return false
  }

  const clearKeepalive = () => {
    if (keepaliveTimer !== undefined) {
      clearInterval(keepaliveTimer)
    }
    keepaliveTimer = undefined
  }

  const teardownGraph = () => {
    capturing = false
    try {
      if (workletNode) workletNode.port.onmessage = null
      sourceNode?.disconnect()
      workletNode?.disconnect()
      muteGain?.disconnect()
    } catch {
      // ignore disconnect errors
    }
    sourceNode = null
    workletNode = null
    muteGain = null
    attachedStream = null
  }

  const handleServerPayload = (raw: string) => {
    let msg: { type?: string; text?: string; provider?: string; detail?: string }
    try {
      msg = JSON.parse(raw)
    } catch {
      return
    }
    if (msg.provider === 'deepgram' || msg.provider === 'gemini') {
      streamProvider = msg.provider
    }
    switch (msg.type) {
      case 'ready':
        if (msg.provider === 'deepgram' || msg.provider === 'gemini') {
          streamProvider = msg.provider
        }
        break
      case 'activity_start':
        // Do not reset the answer silence timer on raw upstream acoustic activity alone — wait for
        // actual recognized words (interim/final) or speech-band energy above the adaptive noise floor.
        break
      case 'activity_end':
        // Finalize the turn briskly on Deepgram's UtteranceEnd instead of waiting out remaining hangoverMs.
        if (speaking && (utteranceDirty || latestInterimText.trim())) {
          commitCurrentUtterance(lastVoicedAt || Date.now(), false)
        }
        break
      case 'interim':
        if (msg.text) {
          consecutiveStreamErrors = 0
          latestInterimText = msg.text
          handlers.onVoiceActivity?.(Date.now())
          handlers.onInterimText?.(msg.text)
        }
        break
      case 'final': {
        latestInterimText = ''
        utteranceDirty = false
        hadFinalInFlush = true
        const meta = pendingMeta.shift() ?? {
          startedAt: currentStartedAt || Date.now(),
          endedAt: lastVoicedAt || Date.now(),
        }
        const cleaned = String(msg.text || '').trim()
        handlers.onTranscriptionProvider?.(streamProvider)
        if (cleaned) {
          consecutiveStreamErrors = 0
          handlers.onSegmentText(cleaned, meta.endedAt, meta.startedAt)
          // Release transcribing promptly after a final arrives even if upstream delays `turn_complete`.
          if (awaitingFinalCount > 0) {
            if (postFinalSettleTimer !== undefined) clearTimeout(postFinalSettleTimer)
            postFinalSettleTimer = setTimeout(() => {
              postFinalSettleTimer = undefined
              if (destroyed || speaking || awaitingFinalCount === 0) return
              utteranceDirty = false
              hadFinalInFlush = false
              awaitingFinalCount = 0
              handlers.onTranscribing?.(false)
              notifyFlushWaiters()
            }, POST_FINAL_SETTLE_MS)
          }
        } else {
          handlers.onTranscriptionMiss?.('No speech detected in that segment.')
        }
        break
      }
      case 'turn_complete':
        commitFallbackInterimIfNeeded()
        if (!hadFinalInFlush && pendingMeta.length > 0) {
          pendingMeta.shift()
        }
        utteranceDirty = false
        awaitingFinalCount = Math.max(0, awaitingFinalCount - 1)
        if (awaitingFinalCount === 0) {
          hadFinalInFlush = false
          handlers.onTranscribing?.(false)
          notifyFlushWaiters()
        }
        break
      case 'unavailable':
        awaitingFinalCount = 0
        utteranceDirty = false
        notifyFlushWaiters()
        handlers.onTranscribing?.(false)
        handlers.onFallbackNeeded?.(msg.detail || 'Streaming transcription unavailable.')
        break
      case 'error':
        consecutiveStreamErrors += 1
        handlers.onError?.(msg.detail || 'Streaming transcription error.')
        if (consecutiveStreamErrors >= 2) {
          awaitingFinalCount = 0
          utteranceDirty = false
          notifyFlushWaiters()
          handlers.onTranscribing?.(false)
          handlers.onFallbackNeeded?.(msg.detail || 'Streaming transcription failed repeatedly.')
        }
        break
      default:
        break
    }
  }

  const openWebSocket = async (): Promise<WebSocket> => {
    if (ws && ws.readyState === WebSocket.OPEN) return ws
    if (ws && ws.readyState === WebSocket.CONNECTING) {
      return await new Promise<WebSocket>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Streaming STT connect timeout')), WS_OPEN_TIMEOUT_MS)
        ws!.addEventListener('open', () => {
          clearTimeout(timer)
          resolve(ws!)
        }, { once: true })
        ws!.addEventListener('error', () => {
          clearTimeout(timer)
          reject(new Error('Streaming STT connection error'))
        }, { once: true })
      })
    }

    // Refresh token on reconnect in case an earlier short-lived token expired.
    const latest = await getWsConfig().catch(() => cfg)
    const activeCfg = latest?.enabled ? latest : cfg
    if (!activeCfg?.enabled) throw new Error('Streaming STT disabled')

    const url = resolveSttStreamUrl({
      wsUrl: activeCfg.wsUrl,
      streamPath: activeCfg.streamPath,
      token: activeCfg.token,
      context: handlers.getTranscriptionContext?.(),
      locationLike: typeof window !== 'undefined' ? window.location : null,
    })

    const socket = handlers.createWebSocket ? handlers.createWebSocket(url) : new WebSocket(url)
    socket.binaryType = 'arraybuffer'
    ws = socket

    try {
      await new Promise<void>((resolve, reject) => {
        let settled = false
        const done = (err?: Error) => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          socket.removeEventListener?.('message', onMsg)
          if (err) reject(err)
          else resolve()
        }
        const timer = setTimeout(() => {
          done(new Error('Streaming STT handshake timeout'))
        }, WS_OPEN_TIMEOUT_MS)

        const onMsg = (ev: MessageEvent) => {
          if (typeof ev.data !== 'string') return
          try {
            const parsed = JSON.parse(ev.data) as { type?: string; detail?: string }
            if (parsed.type === 'ready') {
              done()
            } else if (parsed.type === 'unavailable') {
              done(new Error(parsed.detail || 'Streaming STT unavailable'))
            }
          } catch {
            // ignore
          }
        }
        socket.addEventListener('message', onMsg)
        socket.addEventListener('error', () => done(new Error('Streaming STT WebSocket failed')), { once: true })
        socket.addEventListener('close', () => {
          done(new Error('Streaming STT WebSocket closed before ready'))
          if (ws === socket) ws = null
          clearKeepalive()
          if (awaitingFinalCount > 0) {
            commitFallbackInterimIfNeeded()
            awaitingFinalCount = 0
            handlers.onTranscribing?.(false)
            notifyFlushWaiters()
          }
        }, { once: true })
      })
    } catch (err) {
      clearKeepalive()
      if (ws === socket) ws = null
      try { socket.close() } catch { /* ignore */ }
      throw err
    }

    socket.addEventListener('message', (ev) => {
      if (typeof ev.data === 'string') handleServerPayload(ev.data)
    })

    clearKeepalive()
    keepaliveTimer = setInterval(() => {
      sendControl({ type: 'ping' })
    }, WS_KEEPALIVE_MS)
    return socket
  }

  const commitCurrentUtterance = (endedAt: number, dropEcho = false) => {
    speaking = false
    hangoverMs = 0
    if (dropEcho || echo.end()) {
      utteranceDirty = false
      latestInterimText = ''
      if (awaitingFinalCount === 0) handlers.onTranscribing?.(false)
      handlers.onEchoDropped?.()
      return
    }
    if (utteranceDirty || latestInterimText.trim()) {
      handlers.onVoiceActivity?.(endedAt)
    }
    if (!utteranceDirty && !latestInterimText.trim()) {
      commitFallbackInterimIfNeeded()
      if (awaitingFinalCount === 0) handlers.onTranscribing?.(false)
      return
    }
    utteranceDirty = false
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      commitFallbackInterimIfNeeded()
      if (awaitingFinalCount === 0) handlers.onTranscribing?.(false)
      return
    }
    pendingMeta.push({ startedAt: currentStartedAt || endedAt, endedAt })
    awaitingFinalCount += 1
    handlers.onTranscribing?.(true)
    scheduleFlushTimeout()
    sendControl({ type: 'flush' })
  }

  const onWorkletChunk = (data: {
    type?: string
    pcm?: ArrayBuffer
    rms?: number
    peak?: number
    noiseFloor?: number
  }) => {
    if (!capturing || destroyed || data?.type !== 'chunk' || !data.pcm) return
    const now = Date.now()
    const rms = Number(data.rms || 0)
    const peak = Number(data.peak || 0)
    const rawNoiseFloor = Number(data.noiseFloor || 0)
    const noiseFloor = Number.isFinite(rawNoiseFloor) && rawNoiseFloor > 0 ? rawNoiseFloor : 0
    const rawCalibratedFloor = Number(
      handlers.getCalibratedNoiseFloor?.() ?? handlers.calibratedNoiseFloor ?? 0,
    )
    const calibratedFloor =
      Number.isFinite(rawCalibratedFloor) && rawCalibratedFloor > 0 ? rawCalibratedFloor : 0
    const rawAiSpeaking = Boolean(handlers.isAiSpeaking())
    if (prevAiSpeaking && !rawAiSpeaking) {
      aiQuietHoldUntil = now + POST_TTS_ECHO_GUARD_MS
      preRoll = []
    }
    prevAiSpeaking = rawAiSpeaking
    const aiSpeaking = rawAiSpeaking || now < aiQuietHoldUntil

    const adaptiveRms = Math.max(MIN_SPEECH_RMS, Math.max(noiseFloor, calibratedFloor) * 2.4)
    const speechLikely = rms >= adaptiveRms && peak >= MIN_SPEECH_PEAK
    const action: BargeInAction = gate.frame({
      prob: speechLikely ? CANDIDATE_SPEECH_PROB : QUIET_FRAME_PROB,
      rms,
      aiSpeaking,
      frameMs: WORKLET_FRAME_MS,
    })
    if (action) handlers.onBargeIn?.(action)

    if (speechLikely) echo.speechFrame(aiSpeaking, gate.lastFrameWasCandidate())

    // Never start capturing Ava's speaker echo while idle; once candidate speech is active (`speaking === true`),
    // keep streaming through brief word gaps and hangover silence so multi-word barge-ins finalize cleanly.
    if (!speaking && aiSpeaking && !gate.lastFrameWasCandidate()) {
      preRoll = []
      return
    }

    if (speechLikely) {
      hangoverMs = SPEECH_HANGOVER_MS
      lastVoicedAt = now
      if (postFinalSettleTimer !== undefined) {
        clearTimeout(postFinalSettleTimer)
        postFinalSettleTimer = undefined
      }
      if (!speaking) {
        speaking = true
        currentStartedAt = now
        latestInterimText = ''
        handlers.onSpeechStart?.(now)
        handlers.onSpeechCaptureStart?.()
        // Drain pre-roll chunks first so opening consonants reach Gemini Live intact.
        for (const buffered of preRoll) sendBinary(buffered, true)
        preRoll = []
      }
      sendBinary(data.pcm, true)
      return
    }

    if (speaking) {
      hangoverMs -= WORKLET_FRAME_MS
      sendBinary(data.pcm, false)
      if (hangoverMs <= 0) {
        commitCurrentUtterance(lastVoicedAt || now, false)
      }
      return
    }

    preRoll.push(data.pcm)
    if (preRoll.length > PRE_ROLL_FRAMES) preRoll.shift()
  }

  // Probe the WebSocket handshake once up front so broken proxies fall back to Silero/REST immediately.
  try {
    await openWebSocket()
  } catch {
    return null
  }

  const startCapture = async () => {
    if (destroyed) return
    wantListening = true
    try {
      await openWebSocket()
    } catch {
      if (destroyed || !wantListening) return
      // One automatic retry prevents a single idle close from killing STT on Q2+.
      await openWebSocket()
    }
    if (!wantListening || destroyed) return
    let ctx = handlers.getAudioContext?.() ?? audioCtx
    if (!ctx && typeof window !== 'undefined') {
      const Ctor =
        window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (Ctor) {
        ownedAudioCtx = new Ctor()
        ctx = ownedAudioCtx
      }
    }
    if (!ctx) throw new Error('AudioContext is not available.')
    if (ctx.state === 'suspended') {
      await ctx.resume().catch(() => undefined)
    }

    const stream = handlers.getStream()
    if (!stream?.getAudioTracks().some((t) => t.readyState === 'live')) {
      throw new Error('Microphone stream is not ready.')
    }

    const ctxObj = handlers.getTranscriptionContext?.()
    if (ctxObj) {
      sendControl({
        type: 'context',
        role: ctxObj.role || '',
        topic: ctxObj.topic || '',
        keywords: ctxObj.keywords || [],
        skills: ctxObj.skills || [],
      })
    }

    if (!workletNode || !sourceNode || audioCtx !== ctx || attachedStream !== stream) {
      await ensureWorkletModuleLoaded(ctx)
      if (!wantListening || destroyed) return

      teardownGraph()
      audioCtx = ctx
      attachedStream = stream
      sourceNode = ctx.createMediaStreamSource(stream)
      workletNode = new AudioWorkletNode(ctx, WORKLET_NAME)
      muteGain = ctx.createGain()
      muteGain.gain.value = 0
      workletNode.port.onmessage = (ev: MessageEvent) => onWorkletChunk(ev.data)
      sourceNode.connect(workletNode)
      workletNode.connect(muteGain)
      muteGain.connect(ctx.destination)
    } else {
      audioCtx = ctx
    }

    preRoll = []
    pendingOutbound = []
    speaking = false
    hangoverMs = 0
    prevAiSpeaking = false
    aiQuietHoldUntil = 0
    capturing = true
  }

  let chain: Promise<unknown> = Promise.resolve()
  const enqueue = <T,>(fn: () => Promise<T>): Promise<T> => {
    const run = chain.then(fn, fn)
    chain = run.catch(() => undefined)
    return run
  }

  return {
    start: () => enqueue(startCapture),
    flush: () => {
      wantListening = false
      capturing = false
      return enqueue(async () => {
        if (destroyed) return
        wantListening = false
        capturing = false
        preRoll = []
        if (speaking || utteranceDirty) {
          commitCurrentUtterance(lastVoicedAt || Date.now(), false)
        }
      })
    },
    stop: () => {
      wantListening = false
      capturing = false
      return enqueue(async () => {
        wantListening = false
        capturing = false
        if (speaking || utteranceDirty) {
          commitCurrentUtterance(lastVoicedAt || Date.now(), false)
        } else {
          gate.reset()
          echo.end()
        }
        clearFlushTimeout()
        preRoll = []
        pendingOutbound = []
        speaking = false
        hangoverMs = 0
        prevAiSpeaking = false
        aiQuietHoldUntil = 0
        currentStartedAt = 0
        lastVoicedAt = 0
        latestInterimText = ''
        utteranceDirty = false
        hadFinalInFlush = false
        awaitingFinalCount = 0
        pendingMeta.length = 0
        notifyFlushWaiters()
      })
    },
    dispose: async () => {
      if (destroyed) return
      destroyed = true
      wantListening = false
      clearKeepalive()
      clearFlushTimeout()
      teardownGraph()
      latestInterimText = ''
      hadFinalInFlush = false
      pendingMeta.length = 0
      awaitingFinalCount = 0
      notifyFlushWaiters()
      sendControl({ type: 'close' })
      try {
        ws?.close()
      } catch {
        // ignore
      }
      ws = null
      if (ownedAudioCtx && ownedAudioCtx.state !== 'closed') {
        void ownedAudioCtx.close().catch(() => undefined)
      }
      ownedAudioCtx = null
    },
    joinTranscript: (maxMs: number) => {
      if (awaitingFinalCount === 0) return Promise.resolve()
      const timeoutMs = Math.max(0, maxMs)
      if (timeoutMs === 0) return Promise.resolve()
      return new Promise<void>((resolve) => {
        let done = false
        let timer: ReturnType<typeof setTimeout> | undefined
        const finish = () => {
          if (done) return
          done = true
          if (timer !== undefined) clearTimeout(timer)
          flushWaiters.delete(finish)
          resolve()
        }
        flushWaiters.add(finish)
        timer = setTimeout(finish, timeoutMs)
      })
    },
    transcribeInFlight: () => awaitingFinalCount > 0,
    isSpeaking: () => speaking,
  }
}
