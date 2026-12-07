import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vitest'
import {
  INTERVIEWER_PERSONAS,
  markInterviewerPhoto,
  resetInterviewerPhotoStatus,
} from '../../lib/interviewerPersona'
import { InterviewerAvatar } from './InterviewerAvatar'
import { InterviewerPortrait } from './InterviewerPortrait'
import {
  avatarAnnouncement,
  avatarMotion,
  avatarStateFromRoom,
  avatarStatusLabel,
  createSpeechSimulator,
  emphasisFromOpen,
  mouthOpenFromLevel,
  nextBlinkDelayMs,
  shouldReadVoiceLevel,
  speakingWeave,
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

  it('the portrait leans with the phrasing, not every syllable: emphasis rises and falls slowly', () => {
    expect(emphasisFromOpen(0, 0)).toBe(0)
    const once = emphasisFromOpen(1, 0)
    expect(once).toBeGreaterThan(0)
    expect(once).toBeLessThan(0.2)
    let e = 0
    for (let i = 0; i < 60; i += 1) e = emphasisFromOpen(1, e)
    expect(e).toBeGreaterThan(0.9)
    expect(e).toBeLessThanOrEqual(1)
    expect(emphasisFromOpen(0, e)).toBeLessThan(e)
    expect(emphasisFromOpen(Number.NaN, 0)).toBe(0)
    for (let t = 0; t < 60_000; t += 777) expect(Math.abs(speakingWeave(t))).toBeLessThanOrEqual(1)
  })

  it('device voice: a simulated rhythm of phrases and pauses within the voice range', () => {
    let seed = 7
    const random = () => {
      seed = (seed * 16807) % 2147483647
      return seed / 2147483647
    }
    const sim = createSpeechSimulator(random)
    const levels: number[] = []
    for (let t = 0; t < 12_000; t += 33) levels.push(sim.level(t))
    for (const l of levels) {
      expect(l).toBeGreaterThanOrEqual(0)
      expect(l).toBeLessThanOrEqual(0.23)
    }
    // Talks most of the time, with real pauses, and varied loudness (not a fixed loop).
    const loud = levels.filter((l) => l > 0.03).length / levels.length
    expect(loud).toBeGreaterThan(0.3)
    expect(levels.filter((l) => l === 0).length).toBeGreaterThan(5)
    expect(new Set(levels.map((l) => l.toFixed(3))).size).toBeGreaterThan(50)
    // Through the mouth smoothing it opens and closes.
    let open = 0
    let max = 0
    for (const l of levels) {
      open = mouthOpenFromLevel(l, open)
      max = Math.max(max, open)
    }
    expect(max).toBeGreaterThan(0.6)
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
    expect(html).toContain('aria-label="Ananya, AI interviewer"')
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

  it('layers the live tile: halo, camera, posture, glow and ring; thinking shows the dots', () => {
    const html = render({ state: 'speaking' })
    for (const layer of ['stage', 'halo', 'cam', 'pose', 'glow', 'ring']) expect(html).toMatch(new RegExp(`class="_?${layer}[_ "]`))
    expect(html).not.toMatch(/class="_?dots/)
    const thinking = render({ state: 'thinking' })
    expect(thinking).toMatch(/class="_?dots/)
    expect(thinking).toContain('Thinking')
  })

  it('lobby badge is a static, decorative face', () => {
    const html = render({ state: 'idle', variant: 'badge' })
    expect(html).toContain('data-motion="static"')
    expect(html).toContain('aria-hidden="true"')
    expect(html).not.toContain('aria-live')
  })
})

describe('interviewer portrait', () => {
  const ananya = INTERVIEWER_PERSONAS.female
  const arjun = INTERVIEWER_PERSONAS.male
  const render = (props: Parameters<typeof InterviewerAvatar>[0]) =>
    renderToStaticMarkup(createElement(InterviewerAvatar, props))

  afterEach(() => resetInterviewerPhotoStatus())

  it('every persona has a full-frame photo and a small crop', () => {
    for (const p of Object.values(INTERVIEWER_PERSONAS)) {
      expect(p.photo).toMatch(/\.webp$|^data:image\/webp/)
      expect(p.photoSmall).toMatch(/\.webp$|^data:image\/webp/)
      expect(p.photoSmall).not.toBe(p.photo)
    }
  })

  it('the call tile shows the default persona photo with alt text, sized, lazy and async', () => {
    const html = render({ state: 'speaking' })
    expect(html).toContain('alt="Ananya, your AI interviewer"')
    expect(html).toContain(`src="${ananya.photo}"`)
    expect(html).toContain(`srcSet="${ananya.photoSmall}"`)
    expect(html).toContain('width="640"')
    expect(html).toContain('loading="lazy"')
    expect(html).toContain('decoding="async"')
    expect(html).toContain('AI interviewer')
    expect(html).not.toContain('<svg')
  })

  it("follows the session's persona once known (face matches the voice)", () => {
    expect(render({ state: 'idle', persona: arjun })).toContain(`src="${arjun.photo}"`)
  })

  it('falls back to the illustration when the photo failed, and to the initial for a persona without one', () => {
    markInterviewerPhoto(ananya.photo, 'missing')
    const html = render({ state: 'listening' })
    expect(html).not.toContain('<img')
    expect(html).toContain('<svg')
    expect(html).toContain('aria-label="Ananya, AI interviewer"')

    markInterviewerPhoto(arjun.photo, 'missing')
    const male = render({ state: 'idle', persona: arjun })
    expect(male).not.toContain('<img')
    expect(male).toContain('>A</span>')
  })

  it('lobby badge shows the small crop, decorative', () => {
    const html = render({ state: 'idle', variant: 'badge' })
    expect(html).toContain(`src="${ananya.photoSmall}"`)
    expect(html).toContain('alt=""')
    expect(html).toContain('aria-hidden="true"')
  })

  it('a standalone portrait loads eagerly when asked and falls back to the initial on error', () => {
    const el = (eager: boolean) =>
      renderToStaticMarkup(createElement(InterviewerPortrait, { persona: ananya, px: 36, alt: '', name: 'ava', eager }))
    expect(el(true)).toContain('loading="eager"')
    expect(el(true)).toContain('width="36"')
    expect(el(false)).toContain('loading="lazy"')
    markInterviewerPhoto(ananya.photoSmall, 'missing')
    const fallback = el(true)
    expect(fallback).not.toContain('<img')
    expect(fallback).toContain('data-fallback="initial"')
    expect(fallback).toContain('>a</span>')
  })
})
