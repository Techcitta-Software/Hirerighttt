import { describe, expect, it } from 'vitest'
import { InterviewProctorEngine } from './interviewProctorEngine'
import { MultiPersonMonitor, type PeopleSignal } from './multiPersonMonitor'
import { ReviewEventTracker } from './reviewEventTracker'
import type { FaceObservation } from './faceTracker'

const ONE: PeopleSignal = { strong: 1, any: 1, faces: 1, bodyChecked: true }
const TWO_BODY: PeopleSignal = { strong: 2, any: 2, faces: 1, bodyChecked: true }

describe('multi-person incidents feed the review log and flags once each', () => {
  it('one incident → one MULTIPLE_FACES_DETECTED event and one MULTI_FACE flag with timestamps', () => {
    const review = new ReviewEventTracker({ externalMultiPerson: true })
    const engine = new InterviewProctorEngine(undefined, { externalMultiPerson: true })
    engine.start(0)
    engine.setTurnContext(2, 'Tell me about a project')
    const monitor = new MultiPersonMonitor((incident, phase) => {
      review.recordMultiPerson(incident, 100_000)
      engine.observeMultiPerson(incident, phase)
    })
    for (let t = 0; t < 12_000; t += 200) {
      const people = t >= 2000 && t < 6000 ? TWO_BODY : ONE
      // The face model still sees two faces on some frames: that alone must not create a second interval.
      const obs: FaceObservation = { faceCount: t >= 2000 && t < 3000 ? 2 : 1, yawDeg: 0, pitchDeg: 0, gazeScore: 0, gazeDirection: 'center', people }
      review.sample({ faceCount: obs.faceCount, ok: true, label: '', severity: 'ok', issue: 'ok', faceAreaRatio: 0.1, yaw: 0, lookingForward: true }, t / 1000, 100_000, obs)
      engine.observe(obs, t)
      monitor.sample(t, people)
    }
    monitor.finish(12_000)
    review.finish(12)
    const flags = engine.stop()

    const events = review.events.filter((e) => e.eventType === 'MULTIPLE_FACES_DETECTED')
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ startOffsetSec: 2, durationSec: 4, level: 'high' })
    expect(events[0].message).toMatch(/Another person/)

    const multi = flags.filter((f) => f.type === 'MULTI_FACE')
    expect(multi).toHaveLength(1)
    expect(multi[0]).toMatchObject({ startSec: 2, endSec: 6, durationSec: 4, turnIndex: 2, severity: 'high', peakMetrics: { faceCount: 2 } })
  })

  it('without the option the trackers keep counting faces themselves (unchanged default)', () => {
    const review = new ReviewEventTracker()
    for (let t = 0; t < 5000; t += 200) {
      const obs: FaceObservation = { faceCount: 2, yawDeg: 0, pitchDeg: 0, gazeScore: 0, gazeDirection: 'center' }
      review.sample({ faceCount: 2, ok: false, label: '', severity: 'warn', issue: 'multi_person', faceAreaRatio: 0.1, yaw: 0, lookingForward: false }, t / 1000, Date.now(), obs)
    }
    review.finish(5)
    expect(review.events.some((e) => e.eventType === 'MULTIPLE_FACES_DETECTED')).toBe(true)
  })
})
