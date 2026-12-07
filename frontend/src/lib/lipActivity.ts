/**
 * Lip movement from the face tracker that already runs during the interview (about 6 frames a second, no extra
 * model). Two uses, both simple and free:
 *
 * 1. End of answer: the voice detector (Silero VAD) decides speech has stopped; if the candidate's lips are still
 *    moving the answer is not finished yet (a soft or trailing sentence the VAD missed). This can hold the end of an
 *    answer for at most LIP_HOLD_MAX_MS longer than the normal silence wait, so a candidate who keeps moving their
 *    mouth (smiling, chewing) never blocks the interview.
 * 2. Voice isolation: a speech segment heard while the candidate's face was clearly visible and their lips did not
 *    move at all is someone else (TV, another person in the room). It is not added to the answer. When the face is
 *    not visible enough to judge, the speech is always kept, so a real answer is never dropped because of the camera.
 */

import type { FaceObservation } from './faceTracker'

/** A lip "moving" window: the mouth-open ratio must change by at least this much within LIP_WINDOW_MS. */
export const LIP_MOVE_RANGE = 0.05
/** Look-back window for "are the lips moving right now". */
export const LIP_WINDOW_MS = 700
/** Lip movement can hold the end of an answer for at most this much longer than the normal silence wait. */
export const LIP_HOLD_MAX_MS = 1_500
/** A segment shorter than this is never dropped as someone else's voice (too little video to judge). */
export const MIN_SEGMENT_TO_JUDGE_MS = 800
/** Share of a segment's frames that must show the candidate's face before the lips can rule it out. */
const MIN_FACE_SHARE = 0.7
/** Frames a segment needs before it can be judged. */
const MIN_SEGMENT_FRAMES = 4
/** Margin around a segment: audio and video timestamps are not perfectly aligned. */
const SEGMENT_MARGIN_MS = 400
const KEEP_MS = 60_000

type Sample = { t: number; open: number | null }

export type SegmentVerdict = 'candidate' | 'not-candidate' | 'unknown'

function range(values: number[]): number {
  if (!values.length) return 0
  let lo = values[0]
  let hi = values[0]
  for (const v of values) {
    if (v < lo) lo = v
    if (v > hi) hi = v
  }
  return hi - lo
}

export class LipActivityTracker {
  private samples: Sample[] = []
  private lastMoveAt = 0

  /** One analysed camera frame. `null` / no face / more than one face: lips unknown for this frame. */
  sample(t: number, obs: Pick<FaceObservation, 'faceCount' | 'mouthOpen'> | null | undefined): void {
    const open =
      obs && obs.faceCount === 1 && typeof obs.mouthOpen === 'number' && Number.isFinite(obs.mouthOpen)
        ? obs.mouthOpen
        : null
    this.samples.push({ t, open })
    const cutoff = t - KEEP_MS
    while (this.samples.length && this.samples[0].t < cutoff) this.samples.shift()
    if (open !== null && this.movingIn(t - LIP_WINDOW_MS, t)) this.lastMoveAt = t
  }

  reset(): void {
    this.samples = []
    this.lastMoveAt = 0
  }

  /** Lips moving within the last LIP_WINDOW_MS (false when there is no face to judge). */
  moving(now: number): boolean {
    return this.lastMoveAt > 0 && now - this.lastMoveAt <= LIP_WINDOW_MS
  }

  lastMovingAt(): number {
    return this.lastMoveAt
  }

  /** The face is clearly visible and the lips have been still for the last LIP_WINDOW_MS (positive evidence). */
  still(now: number): boolean {
    if (this.moving(now)) return false
    const recent = this.samples.filter((s) => s.t >= now - LIP_WINDOW_MS && s.t <= now)
    const visible = recent.filter((s) => s.open !== null)
    return visible.length >= 3 && visible.length === recent.length && !this.movingIn(now - LIP_WINDOW_MS, now)
  }

  private movingIn(from: number, to: number): boolean {
    const values = this.samples.filter((s) => s.t >= from && s.t <= to && s.open !== null).map((s) => s.open as number)
    return values.length >= 3 && range(values) >= LIP_MOVE_RANGE
  }

  /**
   * Was the speech between `start` and `end` the candidate's? 'not-candidate' only when the segment is long enough,
   * the face was visible for most of it, and the lips did not move at all. Anything uncertain is 'unknown' (kept).
   */
  segmentVerdict(start: number, end: number): SegmentVerdict {
    if (!(start > 0) || !(end > start) || end - start < MIN_SEGMENT_TO_JUDGE_MS) return 'unknown'
    const frames = this.samples.filter((s) => s.t >= start - SEGMENT_MARGIN_MS && s.t <= end + SEGMENT_MARGIN_MS)
    if (frames.length < MIN_SEGMENT_FRAMES) return 'unknown'
    const visible = frames.filter((s) => s.open !== null)
    if (visible.length / frames.length < MIN_FACE_SHARE) return 'unknown'
    return range(visible.map((s) => s.open as number)) >= LIP_MOVE_RANGE ? 'candidate' : 'not-candidate'
  }
}
