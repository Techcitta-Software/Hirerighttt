import { describe, expect, it } from 'vitest'
import { buildStatus } from './faceTracker'
import { evaluateFaceFraming, faceFramingKey } from './faceFramingGuide'

describe('evaluateFaceFraming', () => {
  it('returns green aligned when one face is centered at a natural distance', () => {
    const status = buildStatus(1, {
      yaw: 0.04,
      area: 0.09,
      lookingForward: true,
      faceBox: { x: 0.36, y: 0.24, w: 0.26, h: 0.42 },
    })

    const result = evaluateFaceFraming(status)
    expect(result.aligned).toBe(true)
    expect(result.tone).toBe('green')
    expect(result.issue).toBe('aligned')
  })

  it('returns red no_face when no face is detected', () => {
    const status = buildStatus(0)
    const result = evaluateFaceFraming(status)
    expect(result.aligned).toBe(false)
    expect(result.tone).toBe('red')
    expect(result.issue).toBe('no_face')
  })

  it('returns red multi_person when more than one face or person is detected', () => {
    const status = buildStatus(2)
    expect(evaluateFaceFraming(status)).toMatchObject({
      aligned: false,
      tone: 'red',
      issue: 'multi_person',
    })

    const singleFaceWithBody = buildStatus(1, {
      area: 0.09,
      faceBox: { x: 0.36, y: 0.24, w: 0.26, h: 0.42 },
    })
    const bodyResult = evaluateFaceFraming(singleFaceWithBody, {
      faceCount: 1,
      yawDeg: 0,
      pitchDeg: 0,
      gazeScore: 0,
      gazeDirection: 'center',
      people: {
        strong: 2,
        any: 2,
        faces: 1,
        bodyChecked: true,
      },
    })
    expect(bodyResult).toMatchObject({
      aligned: false,
      tone: 'red',
      issue: 'multi_person',
    })
  })

  it('returns amber off_center when face is shifted to the side of the outline', () => {
    const status = buildStatus(1, {
      area: 0.09,
      faceBox: { x: 0.1, y: 0.24, w: 0.24, h: 0.42 },
    })
    const result = evaluateFaceFraming(status)
    expect(result.aligned).toBe(false)
    expect(result.tone).toBe('amber')
    expect(result.issue).toBe('off_center')
  })

  it('returns amber too_far when candidate sits too far from the camera', () => {
    const status = buildStatus(1, {
      area: 0.025,
      faceBox: { x: 0.42, y: 0.34, w: 0.15, h: 0.18 },
    })
    const result = evaluateFaceFraming(status)
    expect(result.aligned).toBe(false)
    expect(result.tone).toBe('amber')
    expect(result.issue).toBe('too_far')
  })

  it('returns amber too_close when candidate sits too close to the camera', () => {
    const status = buildStatus(1, {
      area: 0.42,
      faceBox: { x: 0.2, y: 0.1, w: 0.58, h: 0.74 },
    })
    const result = evaluateFaceFraming(status)
    expect(result.aligned).toBe(false)
    expect(result.tone).toBe('amber')
    expect(result.issue).toBe('too_close')
  })

  it('returns amber looking_away when head is turned or tilted', () => {
    const status = buildStatus(1, {
      yaw: 0.35,
      area: 0.09,
      lookingForward: false,
      faceBox: { x: 0.36, y: 0.24, w: 0.26, h: 0.42 },
    })
    const result = evaluateFaceFraming(status)
    expect(result.aligned).toBe(false)
    expect(result.tone).toBe('amber')
    expect(result.issue).toBe('looking_away')
  })

  it('produces stable keys for identical framing states', () => {
    const a = evaluateFaceFraming(buildStatus(0))
    const b = evaluateFaceFraming(buildStatus(0))
    expect(faceFramingKey(a)).toBe(faceFramingKey(b))
  })
})
