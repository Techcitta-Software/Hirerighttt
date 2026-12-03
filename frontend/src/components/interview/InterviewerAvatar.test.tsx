import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { InterviewerAvatar } from './InterviewerAvatar'
import {
  avatarAnnouncement,
  avatarMotion,
  avatarStateFromRoom,
  avatarStatusLabel,
  mouthOpenFromLevel,
  nextBlinkDelayMs,
  shouldReadVoiceLevel,
  type AvatarRoomInput,
} from './interviewerAvatarState'

const room = (over: Partial<AvatarRoomInput> = {}): AvatarRoomInput => ({
  stage: 'interview',
  aiSpeaking: false,
  listening: false,
  sttPhase: 'idle',
  advancing: false,
  endingCountdown: false,
  interviewBanned: false,
  micOn: true,
  ...over,
})

describe('avatarStateFromRoom', () => {
  it('speaks while her voice plays (question, nudge or acknowledgement)', () => {
    expect(avatarStateFromRoom(room({ aiSpeaking: true }))).toBe('speaking')
    // Barge-in keeps the mic listening while she still talks: she is speaking until the voice stops.
    expect(avatarStateFromRoom(room({ aiSpeaking: true, listening: true }))).toBe('speaking')
  })

  it('listens while the mic is open, the answer is captured, or during "Moving on…"', () => {
    expect(avatarStateFromRoom(room({ listening: true }))).toBe('listening')
    expect(avatarStateFromRoom(room({ sttPhase: 'capturing' }))).toBe('listening')
    expect(avatarStateFromRoom(room({ endingCountdown: true, listening: true }))).toBe('listening')
  })

  it('thinks while the answer is transcribed or the next question loads', () => {
    expect(avatarStateFromRoom(room({ advancing: true, listening: true }))).toBe('thinking')
    expect(avatarStateFromRoom(room({ sttPhase: 'transcribing', listening: true }))).toBe('thinking')
  })

  it('pauses when the candidate mutes the mic, unless she is speaking', () => {
    expect(avatarStateFromRoom(room({ micOn: false, listening: true }))).toBe('paused')
    expect(avatarStateFromRoom(room({ micOn: false, aiSpeaking: true }))).toBe('speaking')
  })

  it('ends with a ban or once the interview is over; idle in the lobby and between turns', () => {
    expect(avatarStateFromRoom(room({ interviewBanned: true, aiSpeaking: true }))).toBe('ended')
    expect(avatarStateFromRoom(room({ stage: 'analyzing' }))).toBe('ended')
    expect(avatarStateFromRoom(room({ stage: 'results' }))).toBe('ended')
    expect(avatarStateFromRoom(room({ stage: 'setup', aiSpeaking: true }))).toBe('idle')
    expect(avatarStateFromRoom(room())).toBe('idle')
  })

  it('labels every state and announces only turn changes', () => {
    expect(avatarStatusLabel('speaking')).toBe('Speaking')
    expect(avatarStatusLabel('thinking')).toBe('Thinking')
    expect(avatarAnnouncement('speaking')).toBe('Ava is speaking')
    expect(avatarAnnouncement('listening')).toBe('Ava is listening')
    expect(avatarAnnouncement('thinking')).toBe('')
    expect(avatarAnnouncement('idle')).toBe('')
  })
})

describe('motion', () => {
  it('reduced motion is static even when visible; a hidden tab pauses', () => {
    expect(avatarMotion(true, false)).toBe('static')
    expect(avatarMotion(true, true)).toBe('static')
    expect(avatarMotion(false, true)).toBe('paused')
    expect(avatarMotion(false, false)).toBe('full')
  })

  it('reads the voice analyser only while speaking with full motion', () => {
    expect(shouldReadVoiceLevel('speaking', 'full')).toBe(true)
    expect(shouldReadVoiceLevel('speaking', 'static')).toBe(false)
    expect(shouldReadVoiceLevel('speaking', 'paused')).toBe(false)
    expect(shouldReadVoiceLevel('listening', 'full')).toBe(false)
  })

  it('mouth follows the level: closed on silence, opens fast, closes smoothly, never above 1', () => {
    expect(mouthOpenFromLevel(0, 0)).toBe(0)
    expect(mouthOpenFromLevel(0.005, 0)).toBe(0)
    const opened = mouthOpenFromLevel(0.2, 0)
    expect(opened).toBeGreaterThan(0.5)
    const closing = mouthOpenFromLevel(0, opened)
    expect(closing).toBeGreaterThan(0)
    expect(closing).toBeLessThan(opened)
    let v = 0
    for (let i = 0; i < 20; i += 1) v = mouthOpenFromLevel(5, v)
    expect(v).toBeLessThanOrEqual(1)
    expect(mouthOpenFromLevel(Number.NaN, 0)).toBe(0)
  })

  it('blinks at natural, varied intervals', () => {
    expect(nextBlinkDelayMs(() => 0)).toBe(2_500)
    expect(nextBlinkDelayMs(() => 0.999)).toBeLessThan(6_500)
  })
})

describe('InterviewerAvatar markup', () => {
  const render = (props: Parameters<typeof InterviewerAvatar>[0]) =>
    renderToStaticMarkup(createElement(InterviewerAvatar, props))

  it('shows the AI label and the state', () => {
    const html = render({ state: 'listening' })
    expect(html).toContain('data-state="listening"')
    expect(html).toContain('AI interviewer')
    expect(html).toContain('Listening')
    expect(html).toContain('aria-label="Ava, AI interviewer"')
    expect(html).toContain('aria-live="polite"')
  })

  it('is static with reduced motion; the status still reflects the state', () => {
    const html = render({ state: 'speaking', reducedMotion: true })
    expect(html).toContain('data-motion="static"')
    expect(html).toContain('data-state="speaking"')
    expect(html).toContain('Speaking')
  })

  it('animates by default (no reduced-motion preference on the server render)', () => {
    expect(render({ state: 'idle' })).toContain('data-motion="full"')
  })

  it('lobby badge is a static, decorative face', () => {
    const html = render({ state: 'idle', variant: 'badge' })
    expect(html).toContain('data-motion="static"')
    expect(html).toContain('aria-hidden="true"')
    expect(html).not.toContain('aria-live')
  })
})
