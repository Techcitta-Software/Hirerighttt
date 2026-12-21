/**
 * Pure Canvas2D facial animation rig for Ava (`ananya.webp` 640x640 / `ananya-sm.webp` 192x192).
 * Pre-bakes brow-free eyelid strips, jaw skin crop, and feathered jawline alpha mask once per image load so
 * per-frame rendering runs with zero heap buffer allocations.
 */

import type { AvaPose } from './interviewerAvatarState'

export const CANONICAL_SIZE = 640
export const FULL_CROP_640 = { sx: 0, sy: 0, sw: 640, sh: 640 } as const
export const SM_SUBCROP_640 = { sx: 90, sy: 35, sw: 460, sh: 460 } as const

/** Unit vector along Ava's vertical head axis for jaw/chin and inner-mouth gradients. */
export const JAW_DOWN = { x: 0, y: 1 } as const

const JAW_SRC_X = 264
const JAW_SRC_Y = 384
const JAW_SRC_W = 140
const JAW_SRC_H = 92
const JAW_WORK_X = 260
const JAW_WORK_Y = 382
const JAW_WORK_W = 148
const JAW_WORK_H = 114
const JAW_COLUMNS = 20
const JAW_COL_W = 7
const CHIN_CLEARANCE_Y = 474
const MOUTH_LEFT_X = 282
const MOUTH_RIGHT_X = 386
const MOUTH_CENTER_X = 334
const MOUTH_HALF_W = 52

const LID_STRIP_H = 14
const LID_WORK_W = 74
const LID_WORK_H = 64
const LID_SLICES = 10

export type RigViewport = {
  crop640: { sx: number; sy: number; sw: number; sh: number }
  srcRect: { sx: number; sy: number; sw: number; sh: number }
  coverScale640: number
  drawW: number
  drawH: number
  offsetX: number
  offsetY: number
}

type CanvasSurface = {
  canvas: HTMLCanvasElement
  ctx: CanvasRenderingContext2D
}

type Knot = { readonly x: number; readonly y: number }

type MonotoneCurve = {
  readonly xs: readonly number[]
  readonly ys: readonly number[]
  readonly ds: readonly number[]
}

type EyeConfig = {
  readonly side: 'left' | 'right'
  readonly xMin: number
  readonly stripW: number
  readonly cornerLeft: number
  readonly cornerRight: number
  readonly browFloorY: number
  readonly workOriginX: number
  readonly workOriginY: number
  readonly upperCurve: MonotoneCurve
  readonly lowerCurve: MonotoneCurve
}

export type AvaRigBuffers = {
  jawSourceCanvas: HTMLCanvasElement
  jawOuterMaskCanvas: HTMLCanvasElement
  jawWorkCanvas: HTMLCanvasElement
  jawMaskWorkCanvas: HTMLCanvasElement
  leftLidCanvas: HTMLCanvasElement
  rightLidCanvas: HTMLCanvasElement
  lidWorkCanvas: HTMLCanvasElement
  lidMaskWorkCanvas: HTMLCanvasElement
  jawWorkCtx: CanvasRenderingContext2D
  jawMaskWorkCtx: CanvasRenderingContext2D
  lidWorkCtx: CanvasRenderingContext2D
  lidMaskWorkCtx: CanvasRenderingContext2D
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return value <= min ? min : value >= max ? max : value
}

function clamp01(value: number): number {
  return clamp(value, 0, 1)
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const denom = edge1 - edge0
  if (denom === 0 || !Number.isFinite(x)) return 0
  const t = clamp01((x - edge0) / denom)
  return t * t * (3 - 2 * t)
}

function compileMonotoneCurve(knots: readonly Knot[]): MonotoneCurve {
  const n = knots.length
  const xs = knots.map((k) => k.x)
  const ys = knots.map((k) => k.y)
  const ds = new Array<number>(n).fill(0)
  if (n < 2) return { xs, ys, ds }
  const slopes: number[] = []
  for (let i = 0; i < n - 1; i += 1) {
    const dx = xs[i + 1] - xs[i]
    slopes.push(dx > 0 ? (ys[i + 1] - ys[i]) / dx : 0)
  }
  ds[0] = slopes[0]
  ds[n - 1] = slopes[n - 2]
  for (let i = 1; i < n - 1; i += 1) {
    if (slopes[i - 1] * slopes[i] <= 0) {
      ds[i] = 0
    } else {
      const dxPrev = xs[i] - xs[i - 1]
      const dxNext = xs[i + 1] - xs[i]
      const common = dxPrev + dxNext
      const w1 = (2 * dxNext + dxPrev) / (3 * common)
      const w2 = (dxNext + 2 * dxPrev) / (3 * common)
      ds[i] = 1 / (w1 / slopes[i - 1] + w2 / slopes[i])
    }
  }
  return { xs, ys, ds }
}

function evalMonotoneCurve(curve: MonotoneCurve, x: number): number {
  const { xs, ys, ds } = curve
  const n = xs.length
  if (n === 0) return 0
  if (n === 1 || x <= xs[0]) return ys[0]
  if (x >= xs[n - 1]) return ys[n - 1]
  let i = 0
  while (i < n - 2 && x > xs[i + 1]) i += 1
  const h = xs[i + 1] - xs[i]
  if (h <= 0) return ys[i]
  const t = (x - xs[i]) / h
  const t2 = t * t
  const t3 = t2 * t
  const h00 = 2 * t3 - 3 * t2 + 1
  const h10 = t3 - 2 * t2 + t
  const h01 = -2 * t3 + 3 * t2
  const h11 = t3 - t2
  return h00 * ys[i] + h10 * h * ds[i] + h01 * ys[i + 1] + h11 * h * ds[i + 1]
}

const MOUTH_PARTING_CURVE = compileMonotoneCurve([
  { x: 264, y: 390 },
  { x: 282, y: 392 },
  { x: 306, y: 400 },
  { x: 334, y: 404 },
  { x: 362, y: 400 },
  { x: 386, y: 392 },
  { x: 404, y: 390 },
])

const JAW_INNER_HALF_W_CURVE = compileMonotoneCurve([
  { x: 0, y: 52 },
  { x: 0.35, y: 47 },
  { x: 0.7, y: 36 },
  { x: 0.85, y: 20 },
  { x: 1, y: 12 },
])

const LEFT_EYE: EyeConfig = {
  side: 'left',
  xMin: 234,
  stripW: 68,
  cornerLeft: 238,
  cornerRight: 300,
  browFloorY: 257,
  workOriginX: 231,
  workOriginY: 256,
  upperCurve: compileMonotoneCurve([
    { x: 238, y: 286 },
    { x: 252, y: 272 },
    { x: 270, y: 267 },
    { x: 288, y: 272 },
    { x: 300, y: 286 },
  ]),
  lowerCurve: compileMonotoneCurve([
    { x: 238, y: 286 },
    { x: 252, y: 311 },
    { x: 270, y: 316 },
    { x: 288, y: 311 },
    { x: 300, y: 286 },
  ]),
}

const RIGHT_EYE: EyeConfig = {
  side: 'right',
  xMin: 356,
  stripW: 68,
  cornerLeft: 360,
  cornerRight: 422,
  browFloorY: 257,
  workOriginX: 353,
  workOriginY: 256,
  upperCurve: compileMonotoneCurve([
    { x: 360, y: 286 },
    { x: 374, y: 272 },
    { x: 392, y: 267 },
    { x: 410, y: 272 },
    { x: 422, y: 286 },
  ]),
  lowerCurve: compileMonotoneCurve([
    { x: 360, y: 286 },
    { x: 374, y: 311 },
    { x: 392, y: 316 },
    { x: 410, y: 311 },
    { x: 422, y: 286 },
  ]),
}

export function sampleMouthPartingY(x640: number): number {
  return evalMonotoneCurve(MOUTH_PARTING_CURVE, x640)
}

/**
 * Computes cover-cropped viewport metrics aligning the base portrait (`ananya.webp` 640x640 or
 * `ananya-sm.webp` 192x192) pixel-for-pixel with canonical 640x640 facial landmarks.
 */
export function computeRigViewport(
  cssW: number,
  cssH: number,
  isPhone: boolean,
  imgW = 640,
  imgH = 640,
): RigViewport {
  const safeCssW = Number.isFinite(cssW) && cssW > 0 ? cssW : 0
  const safeCssH = Number.isFinite(cssH) && cssH > 0 ? cssH : 0
  const safeImgW = Number.isFinite(imgW) && imgW > 0 ? imgW : CANONICAL_SIZE
  const safeImgH = Number.isFinite(imgH) && imgH > 0 ? imgH : CANONICAL_SIZE

  const baseCrop = isPhone ? SM_SUBCROP_640 : FULL_CROP_640
  const crop640 = { sx: baseCrop.sx, sy: baseCrop.sy, sw: baseCrop.sw, sh: baseCrop.sh }
  const posX = 0.5
  const posY = isPhone ? 0.4 : 0.32
  const coverScale640 = Math.max(safeCssW / crop640.sw, safeCssH / crop640.sh)
  const drawW = crop640.sw * coverScale640
  const drawH = crop640.sh * coverScale640
  const offsetX = (safeCssW - drawW) * posX
  const offsetY = (safeCssH - drawH) * posY

  const srcRect =
    safeImgW === 192 && safeImgH === 192
      ? { sx: 0, sy: 0, sw: 192, sh: 192 }
      : {
          sx: crop640.sx * (safeImgW / CANONICAL_SIZE),
          sy: crop640.sy * (safeImgH / CANONICAL_SIZE),
          sw: crop640.sw * (safeImgW / CANONICAL_SIZE),
          sh: crop640.sh * (safeImgH / CANONICAL_SIZE),
        }

  return { crop640, srcRect, coverScale640, drawW, drawH, offsetX, offsetY }
}

function makeCanvas(w: number, h: number): CanvasSurface | null {
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  return { canvas, ctx }
}

function srcRectFrom640(
  x640: number,
  y640: number,
  w640: number,
  h640: number,
  imgW: number,
  imgH: number,
): { sx: number; sy: number; sw: number; sh: number } {
  if (imgW === 192 && imgH === 192) {
    const scaleX = 192 / SM_SUBCROP_640.sw
    const scaleY = 192 / SM_SUBCROP_640.sh
    return {
      sx: (x640 - SM_SUBCROP_640.sx) * scaleX,
      sy: (y640 - SM_SUBCROP_640.sy) * scaleY,
      sw: w640 * scaleX,
      sh: h640 * scaleY,
    }
  }
  const scaleX = imgW / CANONICAL_SIZE
  const scaleY = imgH / CANONICAL_SIZE
  return {
    sx: x640 * scaleX,
    sy: y640 * scaleY,
    sw: w640 * scaleX,
    sh: h640 * scaleY,
  }
}

/**
 * Computes feathered jaw alpha (0..255) in canonical 640-space at `(x640, y640)` for `jawOuterMaskCanvas`.
 */
export function jawOuterMaskAlpha(x640: number, y640: number): number {
  const tY = clamp01((y640 - 392) / (CHIN_CLEARANCE_Y - 392))
  const innerHalfW = evalMonotoneCurve(JAW_INNER_HALF_W_CURVE, tY)
  const cx = MOUTH_CENTER_X
  const alphaX = smoothstep(innerHalfW + 16, innerHalfW, Math.abs(x640 - cx))
  const alphaBot = smoothstep(CHIN_CLEARANCE_Y, 458, y640)
  return Math.round(255 * alphaX * alphaBot)
}

function bakeLidStrip(
  img: CanvasImageSource,
  imgW: number,
  imgH: number,
  eye: EyeConfig,
): HTMLCanvasElement | null {
  const surface = makeCanvas(eye.stripW, LID_STRIP_H)
  if (!surface) return null
  for (let col = 0; col < eye.stripW; col += 1) {
    const x640 = eye.xMin + col
    const yu = evalMonotoneCurve(eye.upperCurve, x640)
    const stripTop = Math.max(eye.browFloorY, yu - 11.5)
    const stripBot = yu - 1.4
    const stripH = Math.max(1.5, stripBot - stripTop)
    const r = srcRectFrom640(x640, stripTop, 1, stripH, imgW, imgH)
    surface.ctx.drawImage(img, r.sx, r.sy, r.sw, r.sh, col, 0, 1, LID_STRIP_H)
  }
  return surface.canvas
}

/**
 * Allocates and pre-bakes all offscreen source crops, feathered masks, and reusable work buffers
 * once per loaded portrait image. Returns `null` safely in SSR or when Canvas2D is unavailable.
 */
export function createAvaRigBuffers(img: CanvasImageSource, imgW: number, imgH: number): AvaRigBuffers | null {
  if (!Number.isFinite(imgW) || !Number.isFinite(imgH) || imgW <= 0 || imgH <= 0) return null

  const jawSource = makeCanvas(JAW_SRC_W, JAW_SRC_H)
  const jawOuterMask = makeCanvas(JAW_SRC_W, JAW_SRC_H)
  const jawWork = makeCanvas(JAW_WORK_W, JAW_WORK_H)
  const jawMaskWork = makeCanvas(JAW_WORK_W, JAW_WORK_H)
  const lidWork = makeCanvas(LID_WORK_W, LID_WORK_H)
  const lidMaskWork = makeCanvas(LID_WORK_W, LID_WORK_H)
  if (!jawSource || !jawOuterMask || !jawWork || !jawMaskWork || !lidWork || !lidMaskWork) return null
  if (
    typeof jawOuterMask.ctx.createImageData !== 'function' ||
    typeof jawOuterMask.ctx.putImageData !== 'function'
  ) {
    return null
  }

  const jawRect = srcRectFrom640(JAW_SRC_X, JAW_SRC_Y, JAW_SRC_W, JAW_SRC_H, imgW, imgH)
  jawSource.ctx.drawImage(
    img,
    jawRect.sx,
    jawRect.sy,
    jawRect.sw,
    jawRect.sh,
    0,
    0,
    JAW_SRC_W,
    JAW_SRC_H,
  )

  const maskData = jawOuterMask.ctx.createImageData(JAW_SRC_W, JAW_SRC_H)
  const pixels = maskData.data
  for (let py = 0; py < JAW_SRC_H; py += 1) {
    const y640 = JAW_SRC_Y + py + 0.5
    for (let px = 0; px < JAW_SRC_W; px += 1) {
      const x640 = JAW_SRC_X + px + 0.5
      const offset = (py * JAW_SRC_W + px) * 4
      pixels[offset] = 255
      pixels[offset + 1] = 255
      pixels[offset + 2] = 255
      pixels[offset + 3] = jawOuterMaskAlpha(x640, y640)
    }
  }
  jawOuterMask.ctx.putImageData(maskData, 0, 0)

  const leftLidCanvas = bakeLidStrip(img, imgW, imgH, LEFT_EYE)
  const rightLidCanvas = bakeLidStrip(img, imgW, imgH, RIGHT_EYE)
  if (!leftLidCanvas || !rightLidCanvas) return null

  return {
    jawSourceCanvas: jawSource.canvas,
    jawOuterMaskCanvas: jawOuterMask.canvas,
    jawWorkCanvas: jawWork.canvas,
    jawMaskWorkCanvas: jawMaskWork.canvas,
    leftLidCanvas,
    rightLidCanvas,
    lidWorkCanvas: lidWork.canvas,
    lidMaskWorkCanvas: lidMaskWork.canvas,
    jawWorkCtx: jawWork.ctx,
    jawMaskWorkCtx: jawMaskWork.ctx,
    lidWorkCtx: lidWork.ctx,
    lidMaskWorkCtx: lidMaskWork.ctx,
  }
}

function lipWeight(x640: number): number {
  const c = Math.max(0, Math.cos(clamp((x640 - MOUTH_CENTER_X) / MOUTH_HALF_W, -1, 1) * Math.PI * 0.5))
  return Math.pow(c, 1.35)
}

function chinWeight(x640: number): number {
  const c = Math.max(0, Math.cos(clamp((x640 - MOUTH_CENTER_X) / 62, -1, 1) * Math.PI * 0.5))
  return 0.9 * Math.pow(c, 1.1)
}

function scaleXOffset(x640: number, widthScale: number): number {
  const wScaleX = smoothstep(64, 43, Math.abs(x640 - MOUTH_CENTER_X))
  return (x640 - MOUTH_CENTER_X) * (widthScale - 1) * wScaleX
}

function jawXOffset(x640: number, drop: number): number {
  return JAW_DOWN.x * drop * 0.5 * (lipWeight(x640) + chinWeight(x640))
}

function rimX(x640: number, drop: number, widthScale: number): number {
  return x640 + jawXOffset(x640, drop) + scaleXOffset(x640, widthScale)
}

function rimY(x640: number, drop: number): number {
  return sampleMouthPartingY(x640) + JAW_DOWN.y * drop * lipWeight(x640)
}

function upperMouthY(x640: number, upperLift: number): number {
  return sampleMouthPartingY(x640) - upperLift * lipWeight(x640)
}

function traceMouthCavityPath(
  ctx: CanvasRenderingContext2D,
  drop: number,
  widthScale: number,
  upperLift: number,
): void {
  const cornerL = MOUTH_LEFT_X + scaleXOffset(MOUTH_LEFT_X, widthScale)
  const cornerLY = sampleMouthPartingY(MOUTH_LEFT_X)
  ctx.beginPath()
  ctx.moveTo(cornerL, cornerLY)
  for (let x = MOUTH_LEFT_X + 2.5; x < MOUTH_RIGHT_X; x += 2.5) {
    ctx.lineTo(x + scaleXOffset(x, widthScale), upperMouthY(x, upperLift))
  }
  const cornerR = MOUTH_RIGHT_X + scaleXOffset(MOUTH_RIGHT_X, widthScale)
  const cornerRY = sampleMouthPartingY(MOUTH_RIGHT_X)
  ctx.lineTo(cornerR, cornerRY)

  for (let x = MOUTH_RIGHT_X - 2.5; x > MOUTH_LEFT_X; x -= 2.5) {
    const tuck = 1.2 * Math.sin(clamp01((x - MOUTH_LEFT_X) / (MOUTH_RIGHT_X - MOUTH_LEFT_X)) * Math.PI)
    ctx.lineTo(rimX(x, drop, widthScale), rimY(x, drop) + tuck)
  }
  ctx.closePath()
}

function drawInnerMouthCavity(
  ctx: CanvasRenderingContext2D,
  open: number,
  drop: number,
  widthScale: number,
  upperLift: number,
): void {
  const mouthAlpha = clamp01((drop - 0.35) / 1.4)
  if (mouthAlpha <= 0) return

  ctx.save()
  traceMouthCavityPath(ctx, drop, widthScale, upperLift)
  ctx.clip()

  ctx.globalAlpha = mouthAlpha
  const cavGrad = ctx.createLinearGradient(
    MOUTH_CENTER_X,
    398,
    MOUTH_CENTER_X + JAW_DOWN.x * (drop + 4),
    398 + JAW_DOWN.y * (drop + 4),
  )
  cavGrad.addColorStop(0, '#200b0c')
  cavGrad.addColorStop(0.35, '#2b1112')
  cavGrad.addColorStop(0.75, '#471e1f')
  cavGrad.addColorStop(1, '#582628')
  ctx.fillStyle = cavGrad
  ctx.fillRect(276, 386, 116, 46)

  // Deepen left and right mouth commissures naturally.
  const leftCornerX = 283 + scaleXOffset(283, widthScale)
  const rightCornerX = 385 + scaleXOffset(385, widthScale)
  for (const corner of [
    { x: leftCornerX, y: 392 },
    { x: rightCornerX, y: 392 },
  ]) {
    const occl = ctx.createRadialGradient(corner.x, corner.y, 0.5, corner.x, corner.y, 8.5)
    occl.addColorStop(0, 'rgba(18, 6, 7, 0.72)')
    occl.addColorStop(1, 'rgba(18, 6, 7, 0)')
    ctx.fillStyle = occl
    ctx.fillRect(corner.x - 9, corner.y - 9, 18, 18)
  }

  // Soft curved ivory upper teeth inside [302, 366] leaving buccal corridors shadowed.
  if (drop > 2.2) {
    const teethAlpha = clamp01((drop - 2.2) / 3.4) * 0.86
    const teethDrop = clamp((drop - 1.2) * 0.5, 0, 4.8)
    const txL = 302 + scaleXOffset(302, widthScale)
    const txR = 366 + scaleXOffset(366, widthScale)

    ctx.save()
    ctx.beginPath()
    for (let x = 302; x <= 366; x += 2) {
      const px = x + scaleXOffset(x, widthScale)
      const py = upperMouthY(x, upperLift) - 0.4
      if (x === 302) ctx.moveTo(px, py)
      else ctx.lineTo(px, py)
    }
    for (let x = 366; x >= 302; x -= 2) {
      const u = clamp01((x - 302) / (366 - 302))
      const edgeCurve = Math.pow(Math.sin(u * Math.PI), 0.35)
      const px = x + scaleXOffset(x, widthScale)
      const py = sampleMouthPartingY(x) - upperLift * lipWeight(x) * 0.25 + teethDrop * (0.45 + 0.55 * edgeCurve)
      ctx.lineTo(px, py)
    }
    ctx.closePath()
    ctx.clip()

    ctx.globalAlpha = mouthAlpha * teethAlpha
    const topCenterY = upperMouthY(MOUTH_CENTER_X, upperLift) - 0.4
    const teethGrad = ctx.createLinearGradient(
      MOUTH_CENTER_X,
      topCenterY,
      MOUTH_CENTER_X + JAW_DOWN.x * (teethDrop + 2.2),
      topCenterY + teethDrop + 2.2,
    )
    teethGrad.addColorStop(0, '#5a4540')
    teethGrad.addColorStop(0.34, '#a6968c')
    teethGrad.addColorStop(0.72, '#e2d7ca')
    teethGrad.addColorStop(1, '#c4b8ac')
    ctx.fillStyle = teethGrad
    ctx.fillRect(txL - 2, 388, txR - txL + 4, 28)

    const buccalGrad = ctx.createLinearGradient(txL, 0, txR, 0)
    buccalGrad.addColorStop(0, 'rgba(28, 10, 10, 0.78)')
    buccalGrad.addColorStop(0.18, 'rgba(28, 10, 10, 0.22)')
    buccalGrad.addColorStop(0.5, 'rgba(28, 10, 10, 0)')
    buccalGrad.addColorStop(0.82, 'rgba(28, 10, 10, 0.22)')
    buccalGrad.addColorStop(1, 'rgba(28, 10, 10, 0.78)')
    ctx.fillStyle = buccalGrad
    ctx.fillRect(txL - 2, 388, txR - txL + 4, 28)

    ctx.globalAlpha = mouthAlpha
    ctx.strokeStyle = `rgba(64, 42, 36, ${(0.14 * teethAlpha).toFixed(3)})`
    ctx.lineWidth = 0.7
    ctx.lineCap = 'round'
    for (const sepX of [320, 334, 348]) {
      const sx = sepX + scaleXOffset(sepX, widthScale)
      const syTop = upperMouthY(sepX, upperLift) + 0.8
      const syBot = syTop + teethDrop + 0.4
      ctx.beginPath()
      ctx.moveTo(sx, syTop)
      ctx.lineTo(sx + JAW_DOWN.x * (syBot - syTop), syBot)
      ctx.stroke()
    }

    // Soft bevel shadow along the lower biting edge so teeth recede organically into the dark cavity.
    ctx.strokeStyle = `rgba(38, 16, 16, ${(0.38 * teethAlpha).toFixed(3)})`
    ctx.lineWidth = 1.15
    ctx.beginPath()
    for (let x = 302; x <= 366; x += 2) {
      const u = clamp01((x - 302) / (366 - 302))
      const edgeCurve = Math.pow(Math.sin(u * Math.PI), 0.35)
      const px = x + scaleXOffset(x, widthScale)
      const py = sampleMouthPartingY(x) - upperLift * lipWeight(x) * 0.25 + teethDrop * (0.45 + 0.55 * edgeCurve)
      if (x === 302) ctx.moveTo(px, py)
      else ctx.lineTo(px, py)
    }
    ctx.stroke()
    ctx.restore()
  }

  // Subtle tongue dome on deeper openings.
  if (open > 0.42) {
    const tongueAlpha = clamp01((open - 0.42) / 0.35)
    const tx = MOUTH_CENTER_X + JAW_DOWN.x * drop * 0.6
    const ty = 403 + JAW_DOWN.y * drop * 0.85
    const rx = 18 * widthScale
    const ry = clamp(drop * 0.48, 2, 7.5)
    ctx.save()
    ctx.globalAlpha = mouthAlpha * tongueAlpha
    ctx.translate(tx, ty)
    ctx.scale(rx, ry)
    const tongueGrad = ctx.createRadialGradient(0, 0, 0.05, 0, 0, 1)
    tongueGrad.addColorStop(0, '#944a48')
    tongueGrad.addColorStop(0.6, '#703030')
    tongueGrad.addColorStop(1, 'rgba(112, 48, 48, 0)')
    ctx.fillStyle = tongueGrad
    ctx.beginPath()
    ctx.arc(0, 0, 1, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
  }

  // Upper-lip cast ceiling shadow over teeth & cavity roof.
  ctx.globalAlpha = 1
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.strokeStyle = `rgba(36, 12, 13, ${(0.65 * mouthAlpha).toFixed(3)})`
  ctx.lineWidth = 2.6
  ctx.beginPath()
  for (let x = MOUTH_LEFT_X; x <= MOUTH_RIGHT_X; x += 2.5) {
    const px = x + scaleXOffset(x, widthScale)
    const py = upperMouthY(x, upperLift) + 0.6
    if (x === MOUTH_LEFT_X) ctx.moveTo(px, py)
    else ctx.lineTo(px, py)
  }
  ctx.stroke()

  ctx.restore()
}

function drawWarpedLowerJaw(
  ctx: CanvasRenderingContext2D,
  buffers: AvaRigBuffers,
  drop: number,
  widthScale: number,
): void {
  const { jawSourceCanvas, jawOuterMaskCanvas, jawWorkCanvas, jawMaskWorkCanvas, jawWorkCtx, jawMaskWorkCtx } = buffers

  jawWorkCtx.clearRect(0, 0, JAW_WORK_W, JAW_WORK_H)
  jawWorkCtx.globalCompositeOperation = 'source-over'

  for (let c = 0; c < JAW_COLUMNS; c += 1) {
    const colX = JAW_SRC_X + c * JAW_COL_W
    const xc = colX + JAW_COL_W * 0.5
    const wl = lipWeight(xc)
    const wc = chinWeight(xc)
    const dyLip = JAW_DOWN.y * drop * wl
    const dyChin = JAW_DOWN.y * drop * wc
    const dxJaw = JAW_DOWN.x * drop * 0.5 * (wl + wc)
    const wScaleCol = smoothstep(64, 43, Math.abs(xc - MOUTH_CENTER_X))
    const colScaleX = 1 + (widthScale - 1) * wScaleCol
    const dxScale = (xc - MOUTH_CENTER_X) * (widthScale - 1) * wScaleCol

    const yTop640 = Math.max(
      JAW_SRC_Y,
      Math.min(
        sampleMouthPartingY(colX),
        sampleMouthPartingY(xc),
        sampleMouthPartingY(colX + JAW_COL_W),
      ) - 1,
    )
    const srcH = CHIN_CLEARANCE_Y - yTop640
    const overlapL = c > 0 ? 0.35 : 0
    const overlapR = c < JAW_COLUMNS - 1 ? 0.35 : 0

    const sx = colX - JAW_SRC_X - overlapL
    const sw = JAW_COL_W + overlapL + overlapR
    const sy = yTop640 - JAW_SRC_Y
    const dx = colX - JAW_WORK_X + dxJaw + dxScale - overlapL * colScaleX
    const dy = yTop640 - JAW_WORK_Y + dyLip
    const dw = sw * colScaleX
    const dh = CHIN_CLEARANCE_Y + dyChin - (yTop640 + dyLip)

    jawWorkCtx.drawImage(jawSourceCanvas, sx, sy, sw, srcH, dx, dy, dw, Math.max(1, dh))
  }

  // Compose outer feather mask (extended above top row so right mouth corner is never clipped) + yRim cutout.
  const maskDx = JAW_SRC_X - JAW_WORK_X + JAW_DOWN.x * 0.85 * drop
  const maskDy = JAW_SRC_Y - JAW_WORK_Y + JAW_DOWN.y * 0.85 * drop

  jawMaskWorkCtx.clearRect(0, 0, JAW_WORK_W, JAW_WORK_H)
  jawMaskWorkCtx.globalCompositeOperation = 'source-over'
  if (maskDy > 0) {
    jawMaskWorkCtx.drawImage(jawOuterMaskCanvas, 0, 0, JAW_SRC_W, 1, maskDx, 0, JAW_SRC_W, maskDy)
  }
  jawMaskWorkCtx.drawImage(jawOuterMaskCanvas, maskDx, maskDy)

  jawMaskWorkCtx.globalCompositeOperation = 'destination-out'
  jawMaskWorkCtx.beginPath()
  jawMaskWorkCtx.moveTo(0, 0)
  jawMaskWorkCtx.lineTo(JAW_WORK_W, 0)
  jawMaskWorkCtx.lineTo(JAW_WORK_W, rimY(JAW_SRC_X + JAW_SRC_W, drop) - JAW_WORK_Y - 0.6)
  for (let x = JAW_SRC_X + JAW_SRC_W; x >= JAW_SRC_X; x -= 3.5) {
    jawMaskWorkCtx.lineTo(rimX(x, drop, widthScale) - JAW_WORK_X, rimY(x, drop) - JAW_WORK_Y - 0.6)
  }
  jawMaskWorkCtx.lineTo(0, rimY(JAW_SRC_X, drop) - JAW_WORK_Y - 0.6)
  jawMaskWorkCtx.closePath()
  jawMaskWorkCtx.fillStyle = '#ffffff'
  jawMaskWorkCtx.fill()

  jawMaskWorkCtx.lineWidth = 1.6
  jawMaskWorkCtx.lineCap = 'round'
  jawMaskWorkCtx.lineJoin = 'round'
  jawMaskWorkCtx.strokeStyle = 'rgba(255, 255, 255, 0.45)'
  jawMaskWorkCtx.beginPath()
  for (let x = JAW_SRC_X; x <= JAW_SRC_X + JAW_SRC_W; x += 3.5) {
    const px = rimX(x, drop, widthScale) - JAW_WORK_X
    const py = rimY(x, drop) - JAW_WORK_Y
    if (x === JAW_SRC_X) jawMaskWorkCtx.moveTo(px, py)
    else jawMaskWorkCtx.lineTo(px, py)
  }
  jawMaskWorkCtx.stroke()
  jawMaskWorkCtx.globalCompositeOperation = 'source-over'

  jawWorkCtx.globalCompositeOperation = 'destination-in'
  jawWorkCtx.drawImage(jawMaskWorkCanvas, 0, 0)
  jawWorkCtx.globalCompositeOperation = 'source-over'

  ctx.drawImage(jawWorkCanvas, JAW_WORK_X, JAW_WORK_Y)
}

function drawLipRimHighlights(
  ctx: CanvasRenderingContext2D,
  open: number,
  drop: number,
  widthScale: number,
  upperLift: number,
): void {
  const mouthAlpha = clamp01((drop - 0.35) / 1.4)
  if (mouthAlpha <= 0) return

  ctx.save()
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  // Soft upper inner rim.
  ctx.strokeStyle = `rgba(98, 48, 47, ${(0.36 * mouthAlpha).toFixed(3)})`
  ctx.lineWidth = 1.15
  ctx.beginPath()
  for (let x = 294; x <= 374; x += 2.5) {
    const px = x + scaleXOffset(x, widthScale)
    const py = upperMouthY(x, upperLift)
    if (x === 294) ctx.moveTo(px, py)
    else ctx.lineTo(px, py)
  }
  ctx.stroke()

  // Lower wet lip margin (tapers cleanly before outer mouth corners).
  ctx.strokeStyle = `rgba(176, 102, 99, ${(0.42 * mouthAlpha).toFixed(3)})`
  ctx.lineWidth = 1.25
  ctx.beginPath()
  for (let x = 296; x <= 372; x += 2.5) {
    const px = rimX(x, drop, widthScale)
    const py = rimY(x, drop) + 0.5
    if (x === 296) ctx.moveTo(px, py)
    else ctx.lineTo(px, py)
  }
  ctx.stroke()

  // Camera-left specular catchlight along the lower lip fullness.
  ctx.strokeStyle = `rgba(244, 198, 190, ${(0.22 * mouthAlpha).toFixed(3)})`
  ctx.lineWidth = 2.0
  ctx.beginPath()
  for (let x = 314; x <= 346; x += 2.5) {
    const px = rimX(x, drop, widthScale)
    const py = rimY(x, drop) + 3.2 * (1 - 0.15 * open)
    if (x === 314) ctx.moveTo(px, py)
    else ctx.lineTo(px, py)
  }
  ctx.stroke()

  ctx.restore()
}

function eyeLidY(eye: EyeConfig, x640: number, blink: number): number {
  const yu = evalMonotoneCurve(eye.upperCurve, x640)
  const yl = evalMonotoneCurve(eye.lowerCurve, x640)
  return yu + (yl - yu) * 0.88 * blink
}

function renderEyelid(
  ctx: CanvasRenderingContext2D,
  buffers: AvaRigBuffers,
  eye: EyeConfig,
  blink: number,
): void {
  const { lidWorkCanvas, lidMaskWorkCanvas, lidWorkCtx, lidMaskWorkCtx } = buffers
  const lidStripCanvas = eye.side === 'left' ? buffers.leftLidCanvas : buffers.rightLidCanvas

  lidWorkCtx.clearRect(0, 0, LID_WORK_W, LID_WORK_H)
  lidWorkCtx.globalCompositeOperation = 'source-over'

  const sliceW = eye.stripW / LID_SLICES
  for (let s = 0; s < LID_SLICES; s += 1) {
    const overlapL = s > 0 ? 0.35 : 0
    const overlapR = s < LID_SLICES - 1 ? 0.35 : 0
    const xL = eye.xMin + s * sliceW
    const xR = xL + sliceW
    const xc = xL + sliceW * 0.5
    const sx = s * sliceW - overlapL
    const sw = sliceW + overlapL + overlapR
    const yuMin = Math.min(
      evalMonotoneCurve(eye.upperCurve, xL),
      evalMonotoneCurve(eye.upperCurve, xc),
      evalMonotoneCurve(eye.upperCurve, xR),
    )
    const yLidMax = Math.max(eyeLidY(eye, xL, blink), eyeLidY(eye, xc, blink), eyeLidY(eye, xR, blink))
    const yAnchor = yuMin - 3.2
    const dx = eye.xMin - eye.workOriginX + sx
    const dy = yAnchor - eye.workOriginY
    const dh = Math.max(1, yLidMax + 0.6 - yAnchor)
    lidWorkCtx.drawImage(lidStripCanvas, sx, 0, sw, LID_STRIP_H, dx, dy, sw, dh)
  }

  const xEnd = eye.xMin + eye.stripW
  lidMaskWorkCtx.clearRect(0, 0, LID_WORK_W, LID_WORK_H)
  lidMaskWorkCtx.globalCompositeOperation = 'source-over'
  lidMaskWorkCtx.fillStyle = '#ffffff'
  lidMaskWorkCtx.beginPath()
  for (let x = eye.xMin; x <= xEnd; x += 2) {
    const px = x - eye.workOriginX
    const py = evalMonotoneCurve(eye.upperCurve, x) - 3.2 - eye.workOriginY
    if (x === eye.xMin) lidMaskWorkCtx.moveTo(px, py)
    else lidMaskWorkCtx.lineTo(px, py)
  }
  lidMaskWorkCtx.lineTo(xEnd - eye.workOriginX, evalMonotoneCurve(eye.upperCurve, xEnd) - 3.2 - eye.workOriginY)
  for (let x = xEnd; x >= eye.xMin; x -= 2) {
    lidMaskWorkCtx.lineTo(x - eye.workOriginX, eyeLidY(eye, x, blink) - eye.workOriginY)
  }
  lidMaskWorkCtx.lineTo(eye.xMin - eye.workOriginX, eyeLidY(eye, eye.xMin, blink) - eye.workOriginY)
  lidMaskWorkCtx.closePath()
  lidMaskWorkCtx.fill()

  // Feather top transition over static eyelid skin gradually so no tonal crescent shows at blink=1.
  lidMaskWorkCtx.globalCompositeOperation = 'destination-out'
  lidMaskWorkCtx.lineCap = 'round'
  lidMaskWorkCtx.lineJoin = 'round'
  for (const pass of [
    { offsetY: 1.8, width: 4.2, alpha: 0.24 },
    { offsetY: 0.8, width: 2.8, alpha: 0.48 },
    { offsetY: -0.2, width: 1.8, alpha: 0.78 },
  ]) {
    lidMaskWorkCtx.strokeStyle = `rgba(255, 255, 255, ${pass.alpha})`
    lidMaskWorkCtx.lineWidth = pass.width
    lidMaskWorkCtx.beginPath()
    for (let x = eye.xMin; x <= xEnd; x += 2) {
      const px = x - eye.workOriginX
      const py = evalMonotoneCurve(eye.upperCurve, x) - 3.2 + pass.offsetY - eye.workOriginY
      if (x === eye.xMin) lidMaskWorkCtx.moveTo(px, py)
      else lidMaskWorkCtx.lineTo(px, py)
    }
    lidMaskWorkCtx.stroke()
  }

  // Feather inner and outer corners horizontally.
  lidMaskWorkCtx.globalCompositeOperation = 'destination-in'
  const cL = eye.cornerLeft - 2 - eye.workOriginX
  const cR = eye.cornerRight + 2 - eye.workOriginX
  const cornerGrad = lidMaskWorkCtx.createLinearGradient(cL, 0, cR, 0)
  cornerGrad.addColorStop(0, 'rgba(255, 255, 255, 0)')
  cornerGrad.addColorStop(0.09, 'rgba(255, 255, 255, 1)')
  cornerGrad.addColorStop(0.91, 'rgba(255, 255, 255, 1)')
  cornerGrad.addColorStop(1, 'rgba(255, 255, 255, 0)')
  lidMaskWorkCtx.fillStyle = cornerGrad
  lidMaskWorkCtx.fillRect(0, 0, LID_WORK_W, LID_WORK_H)
  lidMaskWorkCtx.globalCompositeOperation = 'source-over'

  lidWorkCtx.globalCompositeOperation = 'destination-in'
  lidWorkCtx.drawImage(lidMaskWorkCanvas, 0, 0)
  lidWorkCtx.globalCompositeOperation = 'source-over'

  ctx.drawImage(lidWorkCanvas, eye.workOriginX, eye.workOriginY)

  // Eyeball volume highlight over the draped lid dome.
  const midX = (eye.cornerLeft + eye.cornerRight) * 0.5
  const midYu = evalMonotoneCurve(eye.upperCurve, midX)
  const midYl = evalMonotoneCurve(eye.lowerCurve, midX)
  const domeY = midYu + (midYl - midYu) * 0.44 * blink
  ctx.save()
  ctx.translate(midX, domeY)
  ctx.scale(14, Math.max(2.5, (midYl - midYu) * 0.42 * blink))
  const domeGrad = ctx.createRadialGradient(0, 0, 0.05, 0, 0, 1)
  domeGrad.addColorStop(0, `rgba(255, 232, 214, ${(0.15 * blink).toFixed(3)})`)
  domeGrad.addColorStop(1, 'rgba(255, 232, 214, 0)')
  ctx.fillStyle = domeGrad
  ctx.beginPath()
  ctx.arc(0, 0, 1, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()

  ctx.save()
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  // Subtle upper crease arc.
  ctx.strokeStyle = `rgba(62, 34, 24, ${(0.18 * blink).toFixed(3)})`
  ctx.lineWidth = 1.0
  ctx.beginPath()
  for (let x = eye.cornerLeft + 5; x <= eye.cornerRight - 5; x += 2) {
    const py = evalMonotoneCurve(eye.upperCurve, x) - 3.6 + 1.6 * blink
    if (x === eye.cornerLeft + 5) ctx.moveTo(x, py)
    else ctx.lineTo(x, py)
  }
  ctx.stroke()

  // Subtle 12% lower-lid orbicularis rise tint at deep blink.
  if (blink > 0.35) {
    const rise = clamp01((blink - 0.35) / 0.65)
    ctx.fillStyle = `rgba(182, 134, 108, ${(0.28 * rise).toFixed(3)})`
    ctx.beginPath()
    for (let x = eye.cornerLeft + 3; x <= eye.cornerRight - 3; x += 2) {
      const yu = evalMonotoneCurve(eye.upperCurve, x)
      const yl = evalMonotoneCurve(eye.lowerCurve, x)
      const yRise = yl - (yl - yu) * 0.12 * rise
      if (x === eye.cornerLeft + 3) ctx.moveTo(x, yRise)
      else ctx.lineTo(x, yRise)
    }
    for (let x = eye.cornerRight - 3; x >= eye.cornerLeft + 3; x -= 2) {
      ctx.lineTo(x, evalMonotoneCurve(eye.lowerCurve, x) + 0.8)
    }
    ctx.closePath()
    ctx.fill()

    ctx.strokeStyle = `rgba(48, 30, 26, ${(0.2 * rise).toFixed(3)})`
    ctx.lineWidth = 0.9
    ctx.beginPath()
    for (let x = eye.cornerLeft + 4; x <= eye.cornerRight - 4; x += 2) {
      const yu = evalMonotoneCurve(eye.upperCurve, x)
      const yl = evalMonotoneCurve(eye.lowerCurve, x)
      const yRise = yl - (yl - yu) * 0.12 * rise
      if (x === eye.cornerLeft + 4) ctx.moveTo(x, yRise)
      else ctx.lineTo(x, yRise)
    }
    ctx.stroke()
  }

  // Soft dual-pass curved lash line inset smoothly inside inner/outer canthi to avoid corner liner ticks.
  for (const lash of [
    { pad: 3.5, width: 2.0, style: `rgba(28, 18, 16, ${(0.3 * (0.35 + 0.65 * blink)).toFixed(3)})` },
    { pad: 6.5, width: 1.25, style: `rgba(22, 13, 12, ${(0.68 * (0.4 + 0.6 * blink)).toFixed(3)})` },
  ]) {
    const startX = eye.cornerLeft + lash.pad
    const endX = eye.cornerRight - lash.pad
    ctx.strokeStyle = lash.style
    ctx.lineWidth = lash.width
    ctx.beginPath()
    for (let x = startX; x <= endX; x += 2) {
      const yLid = eyeLidY(eye, x, blink)
      if (x === startX) ctx.moveTo(x, yLid)
      else ctx.lineTo(x, yLid)
    }
    ctx.lineTo(endX, eyeLidY(eye, endX, blink))
    ctx.stroke()
  }

  ctx.restore()
}

/**
 * Renders Ava's base portrait and overlays photorealistic jaw/mouth viseme articulation and organic
 * eyelid blinking in canonical 640-space.
 */
export function renderAvaFrame(
  ctx: CanvasRenderingContext2D,
  img: CanvasImageSource,
  imgW: number,
  imgH: number,
  buffers: AvaRigBuffers | null,
  cssW: number,
  cssH: number,
  dpr: number,
  isPhone: boolean,
  pose: AvaPose,
): void {
  if (!Number.isFinite(cssW) || !Number.isFinite(cssH) || cssW <= 0 || cssH <= 0) return
  if (!Number.isFinite(imgW) || !Number.isFinite(imgH) || imgW <= 0 || imgH <= 0) return

  const safeDpr = Number.isFinite(dpr) && dpr > 0 ? dpr : 1
  const vp = computeRigViewport(cssW, cssH, isPhone, imgW, imgH)

  ctx.save()
  ctx.setTransform(safeDpr, 0, 0, safeDpr, 0, 0)
  ctx.clearRect(0, 0, cssW, cssH)
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(
    img,
    vp.srcRect.sx,
    vp.srcRect.sy,
    vp.srcRect.sw,
    vp.srcRect.sh,
    vp.offsetX,
    vp.offsetY,
    vp.drawW,
    vp.drawH,
  )

  if (!buffers) {
    ctx.restore()
    return
  }

  ctx.translate(vp.offsetX - vp.crop640.sx * vp.coverScale640, vp.offsetY - vp.crop640.sy * vp.coverScale640)
  ctx.scale(vp.coverScale640, vp.coverScale640)

  const open = clamp01(pose.open)
  const emph = clamp01(pose.emph)
  const wide = clamp01(pose.wide)
  const round = clamp01(pose.round)
  const blink = clamp01(pose.blink)
  const drop = open * (10.5 + 3.5 * emph)

  if (drop > 0.1 || wide > 0.05 || round > 0.05) {
    const widthScale = 1 + (0.058 * wide - 0.088 * round) * open
    const upperLift = open * (1.0 + 0.8 * round)

    if (drop > 0.35) {
      drawInnerMouthCavity(ctx, open, drop, widthScale, upperLift)
    }
    drawWarpedLowerJaw(ctx, buffers, drop, widthScale)
    if (drop > 0.35) {
      drawLipRimHighlights(ctx, open, drop, widthScale, upperLift)
    }
  }

  if (blink > 0.01) {
    renderEyelid(ctx, buffers, LEFT_EYE, blink)
    renderEyelid(ctx, buffers, RIGHT_EYE, blink)
  }

  ctx.restore()
}
