import { describe, expect, it } from 'vitest'
import { mouthOpenFromLandmarks } from './faceTracker'
import { LIP_WINDOW_MS, LipActivityTracker } from './lipActivity'

const FRAME = 150 // the face tracker samples about every 150 ms

function feed(tracker: LipActivityTracker, from: number, to: number, open: (t: number) => number | null, faces = 1) {
  for (let t = from; t <= to; t += FRAME) {
    const value = open(t)
    tracker.sample(t, value === null ? { faceCount: 0 } : { faceCount: faces, mouthOpen: value })
  }
}

const talking = (t: number) => 0.05 + 0.2 * Math.abs(Math.sin(t / 180)) // mouth opening and closing
const closed = () => 0.02

describe('mouth opening from landmarks', () => {
  it('is the inner-lip gap over the mouth width, the same near or far', () => {
    const lm = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5 }))
    lm[61] = { x: 0.4, y: 0.6 }
    lm[291] = { x: 0.6, y: 0.6 }
    lm[13] = { x: 0.5, y: 0.59 }
    lm[14] = { x: 0.5, y: 0.63 }
    expect(mouthOpenFromLandmarks(lm)).toBeCloseTo(0.2, 5)
    const far = lm.map((p) => ({ x: 0.5 + (p.x - 0.5) / 2, y: 0.5 + (p.y - 0.5) / 2 }))
    expect(mouthOpenFromLandmarks(far)).toBeCloseTo(0.2, 5)
    expect(mouthOpenFromLandmarks(lm.slice(0, 100))).toBeUndefined()
  })
})

describe('lips moving right now', () => {
  it('true while talking, false a moment after the mouth stops', () => {
    const lips = new LipActivityTracker()
    feed(lips, 0, 3_000, talking)
    expect(lips.moving(3_000)).toBe(true)
    feed(lips, 3_150, 5_000, closed)
    expect(lips.moving(5_000)).toBe(false)
    expect(lips.lastMovingAt()).toBeGreaterThan(3_000 - LIP_WINDOW_MS)
  })

  it('never "moving" without a face, or with two faces in view', () => {
    const none = new LipActivityTracker()
    feed(none, 0, 2_000, () => null)
    expect(none.moving(2_000)).toBe(false)
    const two = new LipActivityTracker()
    feed(two, 0, 2_000, talking, 2)
    expect(two.moving(2_000)).toBe(false)
  })
})

describe('voice isolation: whose speech was it?', () => {
  it('the candidate when their lips moved during the speech', () => {
    const lips = new LipActivityTracker()
    feed(lips, 0, 4_000, talking)
    expect(lips.segmentVerdict(500, 3_500)).toBe('candidate')
  })

  it('someone else when the face was clearly visible and the lips never moved', () => {
    const lips = new LipActivityTracker()
    feed(lips, 0, 4_000, closed)
    expect(lips.segmentVerdict(500, 3_500)).toBe('not-candidate')
  })

  it('unknown (kept) when the face was not visible enough, the segment is short, or there is no start time', () => {
    const away = new LipActivityTracker()
    feed(away, 0, 4_000, (t) => (t < 2_000 ? 0.02 : null)) // turned away for half of it
    expect(away.segmentVerdict(500, 3_500)).toBe('unknown')
    const lips = new LipActivityTracker()
    feed(lips, 0, 4_000, closed)
    expect(lips.segmentVerdict(1_000, 1_500)).toBe('unknown') // under 0.8 s
    expect(lips.segmentVerdict(0, 3_500)).toBe('unknown')
    expect(new LipActivityTracker().segmentVerdict(500, 3_500)).toBe('unknown') // camera off: no frames
  })
})
