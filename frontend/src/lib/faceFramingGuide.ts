/**
 * Pre-interview face-framing guide evaluator (HireVue / Mettl / Persona style).
 *
 * Ensures the candidate's face is centered inside the human head-and-shoulders outline,
 * at a natural distance, facing forward, and alone in the frame before the interview can start.
 */

import type { FaceObservation, FaceTrackStatus } from './faceTracker'

export type FaceFramingTone = 'green' | 'amber' | 'red'

export type FaceFramingIssue =
  | 'aligned'
  | 'scanning'
  | 'lighting_or_camera'
  | 'no_face'
  | 'multi_person'
  | 'looking_away'
  | 'clipped'
  | 'too_far'
  | 'too_close'
  | 'off_center'

export type FaceFramingResult = {
  aligned: boolean
  tone: FaceFramingTone
  issue: FaceFramingIssue
  title: string
  hint: string
}

/** Normalised target center of the head oval in the 16:10 lobby preview. */
const GUIDE_CENTER_X = 0.5
const GUIDE_CENTER_Y = 0.44

/** Acceptable center drift from the oval center. */
const MAX_OFFSET_X = 0.14
const MAX_OFFSET_Y = 0.17

/** Acceptable face height & area bounds inside the 16:10 frame. */
const MIN_FACE_HEIGHT = 0.24
const MAX_FACE_HEIGHT = 0.68
const MIN_FACE_AREA = 0.038
const MAX_FACE_AREA = 0.34

/** Edge margin so chin/forehead/ears aren't cut off. */
const EDGE_MARGIN_X = 0.06
const EDGE_MARGIN_Y = 0.04

/** Maximum head turn / tilt allowed for a clean centered lock. */
const MAX_ABS_YAW = 0.28
const MAX_ABS_PITCH_DEG = 20

export const INITIAL_FACE_FRAMING: FaceFramingResult = {
  aligned: false,
  tone: 'amber',
  issue: 'scanning',
  title: 'Checking camera…',
  hint: 'Fit your face inside the outline so it turns green to start.',
}

export function evaluateFaceFraming(
  status: FaceTrackStatus,
  observation?: FaceObservation | null,
): FaceFramingResult {
  if (status.issue === 'scanning') {
    return INITIAL_FACE_FRAMING
  }

  if (status.issue === 'engine_off' || status.issue === 'unable_to_assess') {
    return {
      aligned: false,
      tone: 'amber',
      issue: 'lighting_or_camera',
      title: status.label,
      hint: 'Ensure good front lighting and keep your face inside the outline.',
    }
  }

  if (status.issue === 'multi_person' || status.faceCount > 1 || (observation?.people?.strong ?? 0) > 1) {
    return {
      aligned: false,
      tone: 'red',
      issue: 'multi_person',
      title: 'Only one person in frame',
      hint: 'Make sure nobody else is visible behind or beside you.',
    }
  }

  if (status.faceCount === 0 || status.issue === 'no_face') {
    return {
      aligned: false,
      tone: 'red',
      issue: 'no_face',
      title: 'Position your face in the outline',
      hint: 'Sit directly in front of your camera until the outline turns green.',
    }
  }

  const pitchDeg = observation?.pitchDeg ?? 0
  if (
    !status.lookingForward ||
    status.issue === 'looking_away' ||
    Math.abs(status.yaw) >= MAX_ABS_YAW ||
    Math.abs(pitchDeg) >= MAX_ABS_PITCH_DEG
  ) {
    return {
      aligned: false,
      tone: 'amber',
      issue: 'looking_away',
      title: 'Look straight at the camera',
      hint: 'Face forward with your eyes level toward the lens.',
    }
  }

  const box = status.faceBox ?? observation?.faceBox
  const area = status.faceAreaRatio

  if (box) {
    if (
      box.x < EDGE_MARGIN_X ||
      box.x + box.w > 1 - EDGE_MARGIN_X ||
      box.y < EDGE_MARGIN_Y ||
      box.y + box.h > 1 - EDGE_MARGIN_Y
    ) {
      return {
        aligned: false,
        tone: 'amber',
        issue: 'clipped',
        title: 'Center your face inside the outline',
        hint: 'Keep your full head and chin inside the frame without touching the edges.',
      }
    }

    if (box.h < MIN_FACE_HEIGHT || (area > 0 && area < MIN_FACE_AREA) || status.issue === 'too_far') {
      return {
        aligned: false,
        tone: 'amber',
        issue: 'too_far',
        title: 'Move a little closer',
        hint: 'Sit closer so your face fills the center outline.',
      }
    }

    if (box.h > MAX_FACE_HEIGHT || area > MAX_FACE_AREA) {
      return {
        aligned: false,
        tone: 'amber',
        issue: 'too_close',
        title: 'Move back slightly',
        hint: 'Sit about an arm’s length away so your head and shoulders fit cleanly.',
      }
    }

    const cx = box.x + box.w / 2
    const cy = box.y + box.h / 2
    if (Math.abs(cx - GUIDE_CENTER_X) > MAX_OFFSET_X || Math.abs(cy - GUIDE_CENTER_Y) > MAX_OFFSET_Y) {
      return {
        aligned: false,
        tone: 'amber',
        issue: 'off_center',
        title: 'Center your face inside the outline',
        hint: 'Adjust your chair or camera angle so your face aligns with the guide.',
      }
    }
  } else if (status.issue === 'too_far' || (area > 0 && area < MIN_FACE_AREA)) {
    return {
      aligned: false,
      tone: 'amber',
      issue: 'too_far',
      title: 'Move a little closer',
      hint: 'Sit closer so your face fills the center outline.',
    }
  }

  return {
    aligned: true,
    tone: 'green',
    issue: 'aligned',
    title: 'Face aligned — ready to start',
    hint: 'You’re positioned well. Tick the box and start when ready.',
  }
}

export function faceFramingKey(result: FaceFramingResult): string {
  return `${result.tone}|${result.issue}|${result.aligned ? 1 : 0}|${result.title}`
}
