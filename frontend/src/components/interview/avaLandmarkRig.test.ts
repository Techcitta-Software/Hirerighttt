import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  CANONICAL_SIZE,
  FULL_CROP_640,
  JAW_DOWN,
  SM_SUBCROP_640,
  computeRigViewport,
  createAvaRigBuffers,
  jawOuterMaskAlpha,
  renderAvaFrame,
  sampleMouthPartingY,
} from './avaLandmarkRig'
import {
  BLINK_DURATION_MS,
  REST_AVA_POSE,
  blinkEnvelope,
  simulatedVisemeFromLevel,
  smoothVisemeState,
  visemeTargetFromMetrics,
} from './interviewerAvatarState'

describe('blinkEnvelope', () => {
  it('follows the 185 ms asymmetric close / dwell / open timing', () => {
    expect(BLINK_DURATION_MS).toBe(185)
    expect(blinkEnvelope(-5)).toBe(0)
    expect(blinkEnvelope(0)).toBe(0)
    expect(blinkEnvelope(BLINK_DURATION_MS)).toBe(0)
    expect(blinkEnvelope(250)).toBe(0)
    expect(blinkEnvelope(Number.NaN)).toBe(0)

    const earlyClose = blinkEnvelope(32.5)
    expect(earlyClose).toBeGreaterThan(0.7)
    expect(earlyClose).toBeLessThan(1)

    expect(blinkEnvelope(65)).toBe(1)
    expect(blinkEnvelope(78)).toBe(1)
    expect(blinkEnvelope(90)).toBe(1)

    const midOpen = blinkEnvelope(137.5)
    expect(midOpen).toBeGreaterThan(0.2)
    expect(midOpen).toBeLessThan(0.5)
    // Closing (65 ms) is faster than opening (95 ms).
    expect(blinkEnvelope(32.5)).toBeGreaterThan(midOpen)
  })
})

describe('multi-parameter viseme helpers', () => {
  it('provides a clean zero rest pose', () => {
    expect(REST_AVA_POSE).toEqual({ open: 0, emph: 0, wide: 0, round: 0, blink: 0 })
  })

  it('simulatedVisemeFromLevel gates on noise floor and alternates soft wide / round shapes', () => {
    expect(simulatedVisemeFromLevel(0, 1000)).toEqual({ rms: 0, open: 0, wide: 0, round: 0 })
    expect(simulatedVisemeFromLevel(0.005, 1000)).toEqual({ rms: 0.005, open: 0, wide: 0, round: 0 })
    expect(simulatedVisemeFromLevel(Number.NaN, Number.NaN)).toEqual({ rms: 0, open: 0, wide: 0, round: 0 })

    const wides: number[] = []
    const rounds: number[] = []
    for (let t = 0; t <= 4000; t += 50) {
      const m = simulatedVisemeFromLevel(0.18, t)
      expect(m.open).toBe(1)
      expect(m.wide).toBeGreaterThanOrEqual(0.1)
      expect(m.wide).toBeLessThanOrEqual(0.48)
      expect(m.round).toBeGreaterThanOrEqual(0.1)
      expect(m.round).toBeLessThanOrEqual(0.44)
      wides.push(m.wide)
      rounds.push(m.round)
    }
    expect(Math.max(...wides)).toBeGreaterThan(0.4)
    expect(Math.min(...wides)).toBeLessThan(0.16)
    expect(Math.max(...rounds)).toBeGreaterThan(0.38)
    expect(Math.min(...rounds)).toBeLessThan(0.16)
  })

  it('visemeTargetFromMetrics blends RMS sensitivity with phoneme opening and clamps wide/round', () => {
    expect(visemeTargetFromMetrics({ rms: 0, open: 0, wide: -0.2, round: 1.5 })).toEqual({
      open: 0,
      wide: 0,
      round: 1,
    })
    const quiet = visemeTargetFromMetrics({ rms: 0.04, open: 0.8, wide: 0.4, round: 0.1 })
    expect(quiet.open).toBeGreaterThan(0.55)
    expect(quiet.open).toBeLessThanOrEqual(1)
    expect(quiet.wide).toBe(0.4)
    expect(quiet.round).toBe(0.1)

    const loudRmsOnly = visemeTargetFromMetrics({ rms: 0.16, open: 0, wide: 0.2, round: 0.2 })
    expect(loudRmsOnly.open).toBeCloseTo(0.85, 5)
  })

  it('smoothVisemeState is frame-rate independent, asymmetric, and snaps tiny tails to 0', () => {
    const restPrev = { open: 0, emph: 0, wide: 0, round: 0 }
    const target = { open: 0.9, wide: 0.7, round: 0.2 }

    const one33 = smoothVisemeState(target, restPrev, 33.3334)
    const step1 = smoothVisemeState(target, restPrev, 16.6667)
    const step2 = smoothVisemeState(target, step1, 16.6667)
    expect(one33.open).toBeCloseTo(step2.open, 5)
    expect(one33.wide).toBeCloseTo(step2.wide, 5)
    expect(one33.round).toBeCloseTo(step2.round, 5)

    // Attack is faster than release.
    const attackDelta = step1.open
    const full = { open: 0.9, emph: 0.8, wide: 0.7, round: 0.5 }
    const released = smoothVisemeState({ open: 0, wide: 0, round: 0 }, full, 16.6667)
    const releaseDelta = full.open - released.open
    expect(attackDelta / 0.9).toBeGreaterThan(releaseDelta / 0.9)

    // Emph rises only when open > 0.45.
    const lowOpen = smoothVisemeState({ open: 0.4, wide: 0, round: 0 }, restPrev, 16.6667)
    expect(lowOpen.emph).toBe(0)
    const highOpen = smoothVisemeState({ open: 1, wide: 0, round: 0 }, restPrev, 16.6667)
    expect(highOpen.emph).toBeGreaterThan(0)

    // Snaps values < 0.004 cleanly to 0.
    const snapped = smoothVisemeState(
      { open: 0, wide: 0, round: 0 },
      { open: 0.004, emph: 0.003, wide: 0.004, round: 0.004 },
      16.6667,
    )
    expect(snapped).toEqual({ open: 0, emph: 0, wide: 0, round: 0 })
  })
})

describe('avaLandmarkRig coordinates and viewport', () => {
  it('maps desktop 640x640 and phone 192x192 viewports with exact CSS object-position alignment', () => {
    expect(CANONICAL_SIZE).toBe(640)
    expect(Math.hypot(JAW_DOWN.x, JAW_DOWN.y)).toBeCloseTo(1, 5)

    const desktop = computeRigViewport(400, 300, false, 640, 640)
    expect(desktop.crop640).toEqual(FULL_CROP_640)
    expect(desktop.srcRect).toEqual({ sx: 0, sy: 0, sw: 640, sh: 640 })
    expect(desktop.coverScale640).toBeCloseTo(400 / 640, 6)
    expect(desktop.drawW).toBe(400)
    expect(desktop.drawH).toBe(400)
    expect(desktop.offsetX).toBe(0)
    expect(desktop.offsetY).toBeCloseTo((300 - 400) * 0.32, 6)

    const phoneSm = computeRigViewport(96, 72, true, 192, 192)
    expect(phoneSm.crop640).toEqual(SM_SUBCROP_640)
    expect(phoneSm.srcRect).toEqual({ sx: 0, sy: 0, sw: 192, sh: 192 })
    expect(phoneSm.coverScale640).toBeCloseTo(96 / 400, 6)
    expect(phoneSm.offsetX).toBe(0)
    expect(phoneSm.offsetY).toBeCloseTo((72 - 96) * 0.4, 6)

    const phoneFull = computeRigViewport(96, 72, true, 640, 640)
    expect(phoneFull.srcRect).toEqual(SM_SUBCROP_640)

    const scaled = computeRigViewport(400, 300, false, 1280, 1280)
    expect(scaled.srcRect).toEqual({ sx: 0, sy: 0, sw: 1280, sh: 1280 })
  })

  it('hits exact mouth parting landmarks and feathers jaw outer mask before collar clearance', () => {
    expect(sampleMouthPartingY(252)).toBeCloseTo(338, 4)
    expect(sampleMouthPartingY(280)).toBeCloseTo(336, 4)
    expect(sampleMouthPartingY(323)).toBeCloseTo(334, 4)
    expect(sampleMouthPartingY(365)).toBeCloseTo(327, 4)
    expect(sampleMouthPartingY(392)).toBeCloseTo(325, 4)

    expect(jawOuterMaskAlpha(322.5, 345)).toBe(255)
    expect(jawOuterMaskAlpha(328, 401)).toBe(255)
    expect(jawOuterMaskAlpha(328, 416)).toBe(0)
    expect(jawOuterMaskAlpha(252, 345)).toBe(0)
    expect(jawOuterMaskAlpha(392, 345)).toBe(0)
  })
})

type MockCanvasContext = {
  calls: Array<{ op: string; args: unknown[] }>
  imageSmoothingEnabled: boolean
  imageSmoothingQuality: ImageSmoothingQuality
  globalCompositeOperation: GlobalCompositeOperation
  globalAlpha: number
  fillStyle: unknown
  strokeStyle: unknown
  lineWidth: number
  lineCap: CanvasLineCap
  lineJoin: CanvasLineJoin
  save: () => void
  restore: () => void
  setTransform: (...args: unknown[]) => void
  translate: (...args: unknown[]) => void
  scale: (...args: unknown[]) => void
  clearRect: (...args: unknown[]) => void
  fillRect: (...args: unknown[]) => void
  drawImage: (...args: unknown[]) => void
  beginPath: () => void
  closePath: () => void
  moveTo: (...args: unknown[]) => void
  lineTo: (...args: unknown[]) => void
  arc: (...args: unknown[]) => void
  fill: () => void
  stroke: () => void
  clip: () => void
  createLinearGradient: (...args: unknown[]) => { addColorStop: (...stopArgs: unknown[]) => void }
  createRadialGradient: (...args: unknown[]) => { addColorStop: (...stopArgs: unknown[]) => void }
  createImageData: (w: number, h: number) => { width: number; height: number; data: Uint8ClampedArray }
  putImageData: (data: { width: number; height: number; data: Uint8ClampedArray }, dx: number, dy: number) => void
  lastImageData?: { width: number; height: number; data: Uint8ClampedArray }
}

function makeMockContext(): MockCanvasContext {
  const calls: Array<{ op: string; args: unknown[] }> = []
  const ctx: MockCanvasContext = {
    calls,
    imageSmoothingEnabled: false,
    imageSmoothingQuality: 'low',
    globalCompositeOperation: 'source-over',
    globalAlpha: 1,
    fillStyle: '#000',
    strokeStyle: '#000',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    save: () => calls.push({ op: 'save', args: [] }),
    restore: () => calls.push({ op: 'restore', args: [] }),
    setTransform: (...args) => calls.push({ op: 'setTransform', args }),
    translate: (...args) => calls.push({ op: 'translate', args }),
    scale: (...args) => calls.push({ op: 'scale', args }),
    clearRect: (...args) => calls.push({ op: 'clearRect', args }),
    fillRect: (...args) => calls.push({ op: 'fillRect', args }),
    drawImage: (...args) => calls.push({ op: 'drawImage', args }),
    beginPath: () => calls.push({ op: 'beginPath', args: [] }),
    closePath: () => calls.push({ op: 'closePath', args: [] }),
    moveTo: (...args) => calls.push({ op: 'moveTo', args }),
    lineTo: (...args) => calls.push({ op: 'lineTo', args }),
    arc: (...args) => calls.push({ op: 'arc', args }),
    fill: () => calls.push({ op: 'fill', args: [] }),
    stroke: () => calls.push({ op: 'stroke', args: [] }),
    clip: () => calls.push({ op: 'clip', args: [] }),
    createLinearGradient: () => ({ addColorStop: () => undefined }),
    createRadialGradient: () => ({ addColorStop: () => undefined }),
    createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    putImageData: (data, dx, dy) => {
      ctx.lastImageData = data
      calls.push({ op: 'putImageData', args: [dx, dy, data.width, data.height] })
    },
  }
  return ctx
}

function installMockDocument() {
  const created: Array<{ width: number; height: number; ctx: MockCanvasContext }> = []
  const doc = {
    createElement: (tag: string) => {
      if (tag !== 'canvas') throw new Error(`Unexpected element ${tag}`)
      const ctx = makeMockContext()
      const entry = {
        width: 0,
        height: 0,
        ctx,
        getContext: (kind: string) => (kind === '2d' ? ctx : null),
      }
      created.push(entry)
      return entry
    },
  }
  vi.stubGlobal('document', doc)
  return { created }
}

describe('createAvaRigBuffers & renderAvaFrame', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('returns null safely when document is unavailable or dimensions are invalid', () => {
    const fakeImg = {} as CanvasImageSource
    expect(createAvaRigBuffers(fakeImg, 640, 640)).toBeNull()
    installMockDocument()
    expect(createAvaRigBuffers(fakeImg, 0, 640)).toBeNull()
    expect(createAvaRigBuffers(fakeImg, 640, -10)).toBeNull()
  })

  it('pre-bakes exact buffer dimensions and renders speaking + blinking frames with zero per-frame canvas allocations', () => {
    const { created } = installMockDocument()
    const fakeImg = { width: 192, height: 192 } as unknown as CanvasImageSource
    const buffers = createAvaRigBuffers(fakeImg, 192, 192)
    expect(buffers).not.toBeNull()
    expect(buffers!.jawSourceCanvas.width).toBe(140)
    expect(buffers!.jawSourceCanvas.height).toBe(92)
    expect(buffers!.jawOuterMaskCanvas.width).toBe(140)
    expect(buffers!.jawOuterMaskCanvas.height).toBe(92)
    expect(buffers!.jawWorkCanvas.width).toBe(148)
    expect(buffers!.jawWorkCanvas.height).toBe(114)
    expect(buffers!.jawMaskWorkCanvas.width).toBe(148)
    expect(buffers!.jawMaskWorkCanvas.height).toBe(114)
    expect(buffers!.leftLidCanvas.width).toBe(55)
    expect(buffers!.leftLidCanvas.height).toBe(14)
    expect(buffers!.rightLidCanvas.width).toBe(56)
    expect(buffers!.rightLidCanvas.height).toBe(14)
    expect(buffers!.lidWorkCanvas.width).toBe(62)
    expect(buffers!.lidWorkCanvas.height).toBe(40)
    expect(buffers!.lidMaskWorkCanvas.width).toBe(62)
    expect(buffers!.lidMaskWorkCanvas.height).toBe(40)

    const countAfterInit = created.length
    const mainCtx = makeMockContext()
    const ctx2d = mainCtx as unknown as CanvasRenderingContext2D

    // Rest pose: only draws the base portrait (no jaw/lid overlays).
    renderAvaFrame(ctx2d, fakeImg, 192, 192, buffers, 320, 240, 2, true, REST_AVA_POSE)
    const restDraws = mainCtx.calls.filter((c) => c.op === 'drawImage')
    expect(restDraws).toHaveLength(1)
    expect(created.length).toBe(countAfterInit)

    // Speaking + deep blink pose: renders cavity, 20 jaw columns, 2x10 lid slices, and zero allocations.
    mainCtx.calls.length = 0
    buffers!.jawWorkCtx.clearRect(0, 0, 148, 114)
    const jawCtxMock = buffers!.jawWorkCtx as unknown as MockCanvasContext
    const lidCtxMock = buffers!.lidWorkCtx as unknown as MockCanvasContext
    jawCtxMock.calls.length = 0
    lidCtxMock.calls.length = 0

    renderAvaFrame(ctx2d, fakeImg, 192, 192, buffers, 320, 240, 2, false, {
      open: 0.72,
      emph: 0.5,
      wide: 0.35,
      round: 0.1,
      blink: 0.85,
    })

    expect(created.length).toBe(countAfterInit)
    // 20 warped jaw columns + 1 destination-in mask draw on jawWorkCtx.
    expect(jawCtxMock.calls.filter((c) => c.op === 'drawImage')).toHaveLength(21)
    // 10 slices + 1 destination-in mask draw per eye (22 total) on lidWorkCtx.
    expect(lidCtxMock.calls.filter((c) => c.op === 'drawImage')).toHaveLength(22)
    // Main canvas receives base portrait + jawWorkCanvas + 2 lidWorkCanvas composites.
    expect(mainCtx.calls.filter((c) => c.op === 'drawImage')).toHaveLength(4)
  })

  it('gracefully draws base portrait when buffers is null', () => {
    const mainCtx = makeMockContext()
    const fakeImg = {} as CanvasImageSource
    renderAvaFrame(mainCtx as unknown as CanvasRenderingContext2D, fakeImg, 640, 640, null, 400, 300, 1, false, {
      open: 0.5,
      emph: 0.2,
      wide: 0,
      round: 0,
      blink: 0.5,
    })
    expect(mainCtx.calls.filter((c) => c.op === 'drawImage')).toHaveLength(1)
  })
})
