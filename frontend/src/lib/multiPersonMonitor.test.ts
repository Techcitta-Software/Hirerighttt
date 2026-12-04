import { describe, expect, it } from 'vitest'
import {
  MULTI_PERSON_RULES,
  MultiPersonMonitor,
  dedupePersons,
  describeIncident,
  peopleSignal,
  type MultiPersonIncident,
  type NormBox,
  type PeopleSignal,
} from './multiPersonMonitor'

const ONE: PeopleSignal = { strong: 1, any: 1, faces: 1, bodyChecked: true }
const TWO: PeopleSignal = { strong: 2, any: 2, faces: 2, bodyChecked: true }
const THREE: PeopleSignal = { strong: 3, any: 3, faces: 3, bodyChecked: true }
/** Only weak evidence: a small background face / low-score body. */
const WEAK_TWO: PeopleSignal = { strong: 1, any: 2, faces: 1, bodyChecked: true }
/** Body only, no second face. */
const BODY_TWO: PeopleSignal = { strong: 2, any: 2, faces: 1, bodyChecked: true }

const STEP = 200 // ~5 samples per second, like the room's face loop

function run(monitor: MultiPersonMonitor, from: number, to: number, signal: PeopleSignal | null) {
  for (let t = from; t < to; t += STEP) monitor.sample(t, signal)
}

function recorder() {
  const phases: Array<{ phase: string; incident: MultiPersonIncident }> = []
  const monitor = new MultiPersonMonitor((incident, phase) => phases.push({ phase, incident }))
  return { monitor, phases }
}

const box = (x: number, y: number, w: number, h: number): NormBox => ({ x, y, w, h })

describe('peopleSignal (one frame)', () => {
  const candidateFace = { box: box(0.4, 0.2, 0.2, 0.3) }
  const candidateBody = { box: box(0.25, 0.1, 0.5, 0.9), score: 0.9 }

  it('counts the candidate once when their face is inside their person box', () => {
    expect(peopleSignal([candidateFace], [candidateBody])).toMatchObject({ strong: 1, any: 1 })
  })

  it('catches a second person with no visible face (turned away / only a shoulder in frame)', () => {
    const other = { box: box(0.8, 0.3, 0.2, 0.7), score: 0.7 }
    expect(peopleSignal([candidateFace], [candidateBody, other])).toMatchObject({ strong: 2, any: 2, faces: 1 })
  })

  it('treats a small background face as weak evidence (the 15% rule would hide it)', () => {
    const smallFace = { box: box(0.85, 0.1, 0.05, 0.07) } // ~6% of the main face
    const s = peopleSignal([candidateFace, smallFace])
    expect(s).toMatchObject({ strong: 1, any: 2, bodyChecked: false })
  })

  it('ignores tiny faces and low-score / tiny person boxes', () => {
    const tinyFace = { box: box(0.9, 0.9, 0.01, 0.01) }
    const lowScore = { box: box(0.8, 0.3, 0.2, 0.7), score: 0.2 }
    const tinyBox = { box: box(0.9, 0.9, 0.05, 0.05), score: 0.9 }
    expect(peopleSignal([candidateFace, tinyFace], [candidateBody, lowScore, tinyBox])).toMatchObject({ strong: 1, any: 1 })
  })

  it('counts a low-score body as weak evidence only', () => {
    const faint = { box: box(0.8, 0.3, 0.2, 0.7), score: 0.4 }
    expect(peopleSignal([candidateFace], [candidateBody, faint])).toMatchObject({ strong: 1, any: 2 })
  })

  it('counts two faces inside one (overlapping) person box as two people', () => {
    const behind = { box: box(0.62, 0.15, 0.1, 0.14) }
    expect(peopleSignal([candidateFace, behind], [candidateBody]).strong).toBe(2)
  })

  it('does not count a face outside every box twice when the body detector missed the candidate', () => {
    const other = { box: box(0.75, 0.2, 0.25, 0.8), score: 0.8 }
    // Candidate face (no body box) + another person's body = 2.
    expect(peopleSignal([candidateFace], [other]).strong).toBe(2)
  })

  it('dedupes overlapping boxes and fragments of a bigger box', () => {
    const dup = { box: box(0.26, 0.12, 0.5, 0.88), score: 0.7 }
    const hand = { box: box(0.3, 0.6, 0.1, 0.1), score: 0.6 }
    expect(dedupePersons([candidateBody, dup, hand], 0.5, 0.006)).toHaveLength(1)
  })
})

describe('MultiPersonMonitor', () => {
  it('ignores single-frame and short flickers', () => {
    const { monitor, phases } = recorder()
    run(monitor, 0, 2000, ONE)
    monitor.sample(2000, TWO) // one noisy frame
    run(monitor, 2200, 4000, ONE)
    monitor.sample(4000, TWO)
    monitor.sample(4200, TWO) // two frames (< 3 of 5 / < 1 s)
    run(monitor, 4400, 8000, ONE)
    expect(phases).toHaveLength(0)
    expect(monitor.summary().multiplePeopleIncidents).toBe(0)
  })

  it('opens after ≥3 of the last 5 samples and ≥1 s, starting at the first sighting', () => {
    const { monitor, phases } = recorder()
    run(monitor, 0, 1000, ONE)
    run(monitor, 1000, 1800, TWO)
    expect(monitor.active).toBe(false) // 0.8 s so far
    monitor.sample(2000, TWO)
    expect(monitor.active).toBe(true)
    expect(phases[0]).toMatchObject({ phase: 'start', incident: { startMs: 1000, index: 1, maxPeople: 2, open: true } })
  })

  it('tolerates a missed frame while confirming (3 of 5)', () => {
    const { monitor } = recorder()
    monitor.sample(0, TWO)
    monitor.sample(200, ONE)
    monitor.sample(400, TWO)
    monitor.sample(600, TWO)
    monitor.sample(800, ONE)
    monitor.sample(1000, TWO)
    expect(monitor.active).toBe(true)
  })

  it('needs longer persistence for weak evidence (small background face)', () => {
    const { monitor } = recorder()
    run(monitor, 0, 2800, WEAK_TWO)
    expect(monitor.active).toBe(false)
    run(monitor, 2800, 3400, WEAK_TWO)
    expect(monitor.active).toBe(true)
    expect(monitor.activeIncident?.startMs).toBe(0)
  })

  it('does not split an incident when the other person drops out briefly, and clears after CLEAR_MS', () => {
    const { monitor, phases } = recorder()
    run(monitor, 0, 2000, TWO)
    run(monitor, 2000, 3400, ONE) // 1.4 s gap < CLEAR_MS
    run(monitor, 3400, 5000, TWO)
    expect(monitor.active).toBe(true)
    run(monitor, 5000, 5000 + MULTI_PERSON_RULES.CLEAR_MS + STEP, ONE)
    expect(monitor.active).toBe(false)
    const ends = phases.filter((p) => p.phase === 'end')
    expect(ends).toHaveLength(1)
    // Ends where the other person was first seen gone, not when the clear-down finished.
    expect(ends[0].incident).toMatchObject({ startMs: 0, endMs: 5000, durationMs: 5000, open: false })
  })

  it('counts each continuous period once, with timestamps, duration and max people', () => {
    const { monitor } = recorder()
    run(monitor, 0, 1000, ONE)
    run(monitor, 1000, 4000, TWO)
    run(monitor, 4000, 4800, THREE)
    run(monitor, 4800, 9000, ONE)
    run(monitor, 9000, 12000, BODY_TWO)
    run(monitor, 12000, 16000, ONE)
    const incidents = monitor.finish(16000)
    expect(incidents).toHaveLength(2)
    expect(incidents[0]).toMatchObject({ index: 1, startMs: 1000, endMs: 4800, durationMs: 3800, maxPeople: 3, maxFaces: 3 })
    expect(incidents[1]).toMatchObject({ index: 2, startMs: 9000, endMs: 12000, maxPeople: 2, maxFaces: 1 })
    expect(monitor.summary()).toEqual({ multiplePeopleIncidents: 2, multiplePeopleSeconds: 6.8, maxPeopleSeen: 3 })
  })

  it('closes an incident still open at the end of the interview at the end time', () => {
    const { monitor, phases } = recorder()
    run(monitor, 0, 3000, TWO)
    const [incident] = monitor.finish(4500)
    expect(incident).toMatchObject({ startMs: 0, endMs: 4500, open: false })
    expect(phases.at(-1)?.phase).toBe('end')
    expect(monitor.active).toBe(false)
  })

  it('unanalysable frames neither start nor clear; a long stall closes at the last sighting', () => {
    const { monitor } = recorder()
    run(monitor, 0, 2000, TWO)
    run(monitor, 2000, 4000, null) // e.g. lighting dip: hold
    expect(monitor.active).toBe(true)
    // Tab hidden for 10 s: no samples at all.
    monitor.sample(14000, ONE)
    expect(monitor.active).toBe(false)
    expect(monitor.incidents[0].endMs).toBe(1800)
  })

  it('reports update phases while open with the running confidence', () => {
    const { monitor, phases } = recorder()
    run(monitor, 0, 2000, TWO)
    monitor.sample(2000, ONE)
    monitor.sample(2200, TWO)
    const last = phases.at(-1)!
    expect(last.phase).toBe('update')
    expect(last.incident.confidence).toBeGreaterThan(0.8)
    expect(last.incident.confidence).toBeLessThan(1)
  })
})

describe('describeIncident', () => {
  it('says whether a face or only a body was seen', () => {
    expect(describeIncident({ maxPeople: 2, maxFaces: 2, durationMs: 4200 })).toBe('2 people in camera frame for 4.2s')
    expect(describeIncident({ maxPeople: 2, maxFaces: 1, durationMs: 3000 })).toMatch(/body seen, no clear face/)
  })
})
