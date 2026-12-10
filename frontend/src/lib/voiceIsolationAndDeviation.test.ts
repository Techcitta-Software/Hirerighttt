import { describe, expect, it } from 'vitest'
import { InterviewProctorEngine } from './interviewProctorEngine'
import { interviewAudioConstraints } from './speech'

describe('voice isolation constraints and immediate multi-person deviation', () => {
  it('requests mono noise-suppressed audio constraints', () => {
    const c = interviewAudioConstraints()
    expect(c.channelCount).toBe(1)
    expect(c.noiseSuppression).toBe(true)
    expect(c.echoCancellation).toBe(true)
    expect(c.autoGainControl).toBe(true)
  })

  it('records a MULTI_FACE deviation immediately on start and updates it on end', () => {
    const engine = new InterviewProctorEngine(undefined, { externalMultiPerson: true })
    engine.start(1000)
    engine.setTurnContext(1, 'Tell me about your recent project.')

    engine.observeMultiPerson(
      {
        id: 'mp-1',
        index: 1,
        startMs: 2000,
        endMs: 2600,
        durationMs: 600,
        maxPeople: 2,
        maxFaces: 2,
        confidence: 1,
        open: true,
      },
      'start',
    )

    let flags = engine.getFlags()
    expect(flags).toHaveLength(1)
    expect(flags[0].type).toBe('MULTI_FACE')
    expect(flags[0].severity).toBe('high')

    engine.observeMultiPerson(
      {
        id: 'mp-1',
        index: 1,
        startMs: 2000,
        endMs: 5000,
        durationMs: 3000,
        maxPeople: 2,
        maxFaces: 2,
        confidence: 1,
        open: false,
      },
      'end',
    )

    flags = engine.getFlags()
    expect(flags).toHaveLength(1)
    expect(flags[0].durationSec).toBe(3)
  })
})
