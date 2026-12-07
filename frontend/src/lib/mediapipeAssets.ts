/**
 * Where the MediaPipe Tasks Vision runtime and the face model are loaded from.
 *
 * Primary: the CDN, pinned to the exact npm version installed (a mismatched WASM build fails at runtime).
 * Fallback: self-hosted copies. The WASM loader and binary come from the npm package itself (Vite emits them as
 * build assets, so they always match the JS bundle) and the face model lives in `public/mediapipe/`. Each source gets a
 * time limit, so a CDN that hangs falls through to the local copy instead of leaving the interview without proctoring.
 */
import {
  FaceLandmarker,
  FilesetResolver,
  ObjectDetector,
  type FaceLandmarkerOptions,
  type ObjectDetectorOptions,
} from '@mediapipe/tasks-vision'
import localWasmLoaderUrl from '@mediapipe/tasks-vision/vision_wasm_internal.js?url'
import localWasmBinaryUrl from '@mediapipe/tasks-vision/vision_wasm_internal.wasm?url'

/** The runtime file locations MediaPipe tasks are created from (the type is not exported by the package). */
export type WasmFileset = Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>

/** Must equal the installed @mediapipe/tasks-vision version (checked by mediapipeAssets.test.ts). */
export const MEDIAPIPE_VERSION = '1.0.1'
export const CDN_WASM_BASE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}/wasm`
export const CDN_FACE_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task'
export const LOCAL_FACE_MODEL_URL = '/mediapipe/face_landmarker.task'
/** COCO object detector (EfficientDet-Lite0): people in frame (second-person check) and phones. */
export const CDN_OBJECT_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/float16/1/efficientdet_lite0.tflite'
export const LOCAL_OBJECT_MODEL_URL = '/mediapipe/efficientdet_lite0.tflite'

/**
 * Delegate order. CPU first on purpose: the GPU delegate blocks the main thread on a synchronous readPixels every
 * frame, which stalls speech and typing in the interview room. GPU is only the fallback.
 */
export const DELEGATE_ORDER = ['CPU', 'GPU'] as const

/** Per-source time limit for fetching + compiling the runtime and model. */
const SOURCE_TIMEOUT_MS = 20_000

export type FaceModelSource = 'cdn' | 'local'
export type MediapipeLoadState = {
  status: 'idle' | 'loading' | 'ready' | 'failed'
  source?: FaceModelSource
  delegate?: 'CPU' | 'GPU'
  error?: string
}

function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${what} timed out after ${ms} ms`)), ms)
    promise.then(
      (v) => {
        clearTimeout(timer)
        resolve(v)
      },
      (e) => {
        clearTimeout(timer)
        reject(e)
      },
    )
  })
}

export type FaceLandmarkerSource = { source: FaceModelSource; fileset: () => Promise<WasmFileset>; modelUrl: string }

/**
 * The 11.5 MB runtime binary, downloaded once and handed to every MediaPipe task as an in-memory copy. Each task
 * (face landmarker, object detector) used to fetch it again. Any problem keeps the original URL.
 */
export async function shareWasmBinary(fileset: WasmFileset): Promise<WasmFileset> {
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function' || typeof fetch !== 'function') {
    return fileset
  }
  try {
    const res = await fetch(fileset.wasmBinaryPath)
    if (!res.ok) return fileset
    const bytes = await res.arrayBuffer()
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/wasm' }))
    return { ...fileset, wasmBinaryPath: url }
  } catch {
    return fileset
  }
}

export function faceLandmarkerSources(): FaceLandmarkerSource[] {
  return [
    {
      source: 'cdn',
      fileset: async () => shareWasmBinary(await FilesetResolver.forVisionTasks(CDN_WASM_BASE)),
      modelUrl: CDN_FACE_MODEL_URL,
    },
    {
      source: 'local',
      fileset: async () => shareWasmBinary({ wasmLoaderPath: localWasmLoaderUrl, wasmBinaryPath: localWasmBinaryUrl }),
      modelUrl: LOCAL_FACE_MODEL_URL,
    },
  ]
}

/**
 * Creates a FaceLandmarker, trying CDN then self-hosted assets, and for each the CPU delegate first (the GPU delegate
 * blocks the main thread on a synchronous readPixels every frame), then GPU. Never throws: null means unavailable,
 * and `onState` says why.
 */
export async function createFaceLandmarker(
  options: Omit<FaceLandmarkerOptions, 'baseOptions'>,
  onState?: (state: MediapipeLoadState) => void,
  sources: FaceLandmarkerSource[] = faceLandmarkerSources(),
): Promise<{ landmarker: FaceLandmarker; source: FaceModelSource; fileset: WasmFileset } | null> {
  const errors: string[] = []
  onState?.({ status: 'loading' })
  for (const src of sources) {
    let fileset: WasmFileset
    try {
      fileset = await withTimeout(src.fileset(), SOURCE_TIMEOUT_MS, `${src.source} runtime`)
    } catch (err) {
      errors.push(`${src.source} runtime: ${String((err as Error)?.message || err)}`)
      console.warn(`[mediapipe] ${src.source} runtime unavailable`, err)
      continue
    }
    for (const delegate of DELEGATE_ORDER) {
      try {
        const landmarker = await withTimeout(
          FaceLandmarker.createFromOptions(fileset, {
            ...options,
            baseOptions: { modelAssetPath: src.modelUrl, delegate },
          }),
          SOURCE_TIMEOUT_MS,
          `${src.source} model (${delegate})`,
        )
        onState?.({ status: 'ready', source: src.source, delegate })
        return { landmarker, source: src.source, fileset }
      } catch (err) {
        errors.push(`${src.source} ${delegate}: ${String((err as Error)?.message || err)}`)
        console.warn(`[mediapipe] face model failed (${src.source}, ${delegate})`, err)
      }
    }
  }
  onState?.({ status: 'failed', error: errors.join('; ').slice(0, 500) })
  return null
}

/**
 * Creates the COCO ObjectDetector on an already-loaded runtime (the face landmarker's), trying the model from the
 * same source the runtime came from first, then the other one, each with CPU then GPU. Never throws: null means the
 * detector is unavailable and callers carry on without it (fail open).
 */
export async function createObjectDetector(
  fileset: WasmFileset,
  options: Omit<ObjectDetectorOptions, 'baseOptions'>,
  preferredSource: FaceModelSource = 'cdn',
  modelUrls: Record<FaceModelSource, string> = { cdn: CDN_OBJECT_MODEL_URL, local: LOCAL_OBJECT_MODEL_URL },
): Promise<ObjectDetector | null> {
  const order: FaceModelSource[] = preferredSource === 'local' ? ['local', 'cdn'] : ['cdn', 'local']
  for (const source of order) {
    for (const delegate of DELEGATE_ORDER) {
      try {
        return await withTimeout(
          ObjectDetector.createFromOptions(fileset, {
            ...options,
            baseOptions: { modelAssetPath: modelUrls[source], delegate },
          }),
          SOURCE_TIMEOUT_MS,
          `${source} object model (${delegate})`,
        )
      } catch (err) {
        console.warn(`[mediapipe] object detector failed (${source}, ${delegate})`, err)
      }
    }
  }
  return null
}
