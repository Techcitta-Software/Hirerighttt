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
  BLINK_DURATION_MS,
  MOUTH_NOISE_FLOOR,
  REST_AVA_POSE,
  avatarAnnouncement,
  avatarMotion,
  avatarStateFromRoom,
  avatarStatusLabel,
  blinkEnvelope,
  createSpeechSimulator,
  emphasisFromOpen,
  mouthOpenFromLevel,
  nextBlinkDelayMs,
  shouldReadVoiceLevel,
  simulatedVisemeFromLevel,
  smoothVisemeState,
  speakingWeave,
  visemeTargetFromMetrics,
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

  it('blinkEnvelope returns 0 outside (0, 185), closes fast 0..65 ms, holds 1 across 65..90 ms, and recovers slower 90..185 ms', () => {
    expect(BLINK_DURATION_MS).toBe(185)
    for (const edge of [-10, 0, BLINK_DURATION_MS, 250, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(blinkEnvelope(edge)).toBe(0)
    }

    const closeTimes = [0, 10, 20, 32.5, 45, 55, 65]
    const closeValues = closeTimes.map((t) => blinkEnvelope(t))
    expect(closeValues[0]).toBe(0)
    expect(closeValues[closeValues.length - 1]).toBe(1)
    for (let i = 1; i < closeValues.length; i += 1) {
      expect(closeValues[i]).toBeGreaterThan(closeValues[i - 1])
    }

    for (const holdMs of [65, 72, 80, 90]) {
      expect(blinkEnvelope(holdMs)).toBe(1)
    }

    const openTimes = [90, 105, 122.5, 140, 160, 175, BLINK_DURATION_MS]
    const openValues = openTimes.map((t) => blinkEnvelope(t))
    expect(openValues[0]).toBe(1)
    expect(openValues[openValues.length - 1]).toBe(0)
    for (let i = 1; i < openValues.length; i += 1) {
      expect(openValues[i]).toBeLessThan(openValues[i - 1])
    }

    // Closing (65 ms) travels faster than opening recovery (95 ms).
    expect(blinkEnvelope(32.5)).toBeGreaterThan(blinkEnvelope(137.5))
    expect(blinkEnvelope(32.5)).toBeGreaterThan(1 - blinkEnvelope(122.5))
  })

  it('visemeTargetFromMetrics and simulatedVisemeFromLevel map silence to zero and speaking RMS to bounded varied visemes', () => {
    expect(visemeTargetFromMetrics({ rms: 0, open: 0, wide: 0, round: 0 })).toEqual({
      open: 0,
      wide: 0,
      round: 0,
    })
    expect(visemeTargetFromMetrics({ rms: Number.NaN, open: Number.NaN, wide: -0.5, round: -1 })).toEqual({
      open: 0,
      wide: 0,
      round: 0,
    })

    const silentSim = simulatedVisemeFromLevel(0, 1_000)
    expect({ open: silentSim.open, wide: silentSim.wide, round: silentSim.round }).toEqual({
      open: 0,
      wide: 0,
      round: 0,
    })
    const floorSim = simulatedVisemeFromLevel(MOUTH_NOISE_FLOOR, 1_000)
    expect({ open: floorSim.open, wide: floorSim.wide, round: floorSim.round }).toEqual({
      open: 0,
      wide: 0,
      round: 0,
    })
    expect(simulatedVisemeFromLevel(Number.NaN, Number.NaN)).toEqual({
      rms: 0,
      open: 0,
      wide: 0,
      round: 0,
    })

    const wides: number[] = []
    const rounds: number[] = []
    for (let t = 0; t <= 4_000; t += 60) {
      const sim = simulatedVisemeFromLevel(0.14, t)
      const target = visemeTargetFromMetrics(sim)
      for (const value of [sim.open, sim.wide, sim.round, target.open, target.wide, target.round]) {
        expect(value).toBeGreaterThanOrEqual(0)
        expect(value).toBeLessThanOrEqual(1)
      }
      expect(target.open).toBeGreaterThan(0.5)
      wides.push(target.wide)
      rounds.push(target.round)
    }
    expect(new Set(wides.map((v) => v.toFixed(3))).size).toBeGreaterThan(10)
    expect(new Set(rounds.map((v) => v.toFixed(3))).size).toBeGreaterThan(10)
    expect(Math.max(...wides)).toBeGreaterThan(Math.min(...wides) + 0.15)
    expect(Math.max(...rounds)).toBeGreaterThan(Math.min(...rounds) + 0.15)

    // Oversized inputs clamp cleanly to [0, 1].
    expect(visemeTargetFromMetrics({ rms: 4, open: 2, wide: 1.5, round: -0.2 })).toEqual({
      open: 1,
      wide: 1,
      round: 0,
    })
  })

  it('smoothVisemeState is frame-rate independent, asymmetric, and snaps residual < 0.004 to REST_AVA_POSE', () => {
    const restViseme = {
      open: REST_AVA_POSE.open,
      emph: REST_AVA_POSE.emph,
      wide: REST_AVA_POSE.wide,
      round: REST_AVA_POSE.round,
    }
    expect(REST_AVA_POSE).toEqual({ open: 0, emph: 0, wide: 0, round: 0, blink: 0 })

    const dt16 = 16.6667
    const target = { open: 0.9, wide: 0.65, round: 0.25 }
    const step1 = smoothVisemeState(target, restViseme, dt16)
    const step2 = smoothVisemeState(target, step1, dt16)
    const step3 = smoothVisemeState(target, step2, dt16)
    const one33 = smoothVisemeState(target, restViseme, dt16 * 2)
    const one50 = smoothVisemeState(target, restViseme, dt16 * 3)
    for (const key of ['open', 'wide', 'round'] as const) {
      expect(step2[key]).toBeCloseTo(one33[key], 5)
      expect(step3[key]).toBeCloseTo(one50[key], 5)
    }
    // emph uses the same frame-rate-independent integrator once open stabilizes above 0.45.
    const steadyStart = { ...restViseme, open: 1 }
    const steadyTarget = { open: 1, wide: 0, round: 0 }
    const emphStep1 = smoothVisemeState(steadyTarget, steadyStart, dt16)
    const emphStep2 = smoothVisemeState(steadyTarget, emphStep1, dt16)
    const emphOne33 = smoothVisemeState(steadyTarget, steadyStart, dt16 * 2)
    expect(emphStep2.emph).toBeCloseTo(emphOne33.emph, 5)

    // Attack rises faster than release falls over the same normalized step.
    const attack = smoothVisemeState({ open: 0.8, wide: 0.8, round: 0.8 }, restViseme, dt16)
    const high = { open: 0.8, emph: 0.8, wide: 0.8, round: 0.8 }
    const release = smoothVisemeState({ open: 0, wide: 0, round: 0 }, high, dt16)
    expect(attack.open).toBeGreaterThan(high.open - release.open)
    expect(attack.wide).toBeGreaterThan(high.wide - release.wide)
    expect(attack.round).toBeGreaterThan(high.round - release.round)

    const emphAttack = smoothVisemeState({ open: 1, wide: 0, round: 0 }, { ...restViseme, open: 1 }, dt16)
    const emphRelease = smoothVisemeState({ open: 0, wide: 0, round: 0 }, { ...restViseme, emph: 1 }, dt16)
    expect(emphAttack.emph).toBeGreaterThan(1 - emphRelease.emph)

    // Tiny residual tails (< 0.004) snap directly to 0 and silence converges cleanly to REST_AVA_POSE.
    expect(
      smoothVisemeState(
        { open: 0, wide: 0, round: 0 },
        { open: 0.004, emph: 0.004, wide: 0.004, round: 0.004 },
        dt16,
      ),
    ).toEqual(restViseme)

    let settled = { open: 0.95, emph: 0.85, wide: 0.7, round: 0.5 }
    for (let i = 0; i < 60; i += 1) {
      settled = smoothVisemeState({ open: 0, wide: 0, round: 0 }, settled, dt16)
    }
    expect(settled).toEqual(restViseme)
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
  const ava = INTERVIEWER_PERSONAS.female
  const render = (props: Parameters<typeof InterviewerAvatar>[0]) =>
    renderToStaticMarkup(createElement(InterviewerAvatar, props))

  afterEach(() => resetInterviewerPhotoStatus())

  it('has a full-frame photo and a small crop for Ava only (Arjun removed)', () => {
    expect(Object.keys(INTERVIEWER_PERSONAS)).toEqual(['female'])
    expect(ava.name).toBe('Ava')
    expect(ava.voice).toBe('Erinome')
    expect(ava.photo).toMatch(/\.webp$|^data:image\/webp/)
    expect(ava.photoSmall).toMatch(/\.webp$|^data:image\/webp/)
    expect(ava.photoSmall).not.toBe(ava.photo)
  })

  it('the call tile shows Ava portrait photo with alt text, sized, lazy and async', () => {
    const html = render({ state: 'speaking' })
    expect(html).toContain('alt="Ava, your AI interviewer"')
    expect(html).toContain(`src="${ava.photo}"`)
    expect(html).toContain(`srcSet="${ava.photoSmall}"`)
    expect(html).toContain('width="640"')
    expect(html).toContain('loading="lazy"')
    expect(html).toContain('decoding="async"')
    expect(html).toContain('AI interviewer')
    expect(html).not.toContain('<svg')
  })

  it('normalizes any legacy server persona payload cleanly to Ava', () => {
    expect(render({ state: 'idle' })).toContain(`src="${ava.photo}"`)
    expect(render({ state: 'idle' })).toContain('Ava')
  })

  it('falls back to the Ava illustration when the photo fails to load', () => {
    markInterviewerPhoto(ava.photo, 'missing')
    const html = render({ state: 'listening' })
    expect(html).not.toContain('<img')
    expect(html).toContain('<svg')
    expect(html).toContain('aria-label="Ava, AI interviewer"')
  })

  it('lobby badge shows the small crop, decorative', () => {
    const html = render({ state: 'idle', variant: 'badge' })
    expect(html).toContain(`src="${ava.photoSmall}"`)
    expect(html).toContain('alt=""')
    expect(html).toContain('aria-hidden="true"')
  })

  it('a standalone portrait loads eagerly when asked and falls back to the initial on error', () => {
    const el = (eager: boolean) =>
      renderToStaticMarkup(createElement(InterviewerPortrait, { persona: ava, px: 36, alt: '', name: 'ava', eager }))
    expect(el(true)).toContain('loading="eager"')
    expect(el(true)).toContain('width="36"')
    expect(el(false)).toContain('loading="lazy"')
    markInterviewerPhoto(ava.photoSmall, 'missing')
    const fallback = el(true)
    expect(fallback).not.toContain('<img')
    expect(fallback).toContain('data-fallback="initial"')
    expect(fallback).toContain('>a</span>')
  })

  it('mounts a decorative canvas rig inside the live tile when motion is active and photo is valid', () => {
    const html = render({ state: 'speaking', variant: 'tile' })
    expect(html).toContain('data-testid="interviewer-avatar"')
    expect(html).toMatch(/<canvas\b[^>]*\baria-hidden="true"/)
    expect(html).toMatch(/<canvas\b[^>]*class="[^"]*_?rigCanvas/)
    expect(html).not.toContain('<svg')
    for (const layer of ['stage', 'halo', 'cam', 'pose', 'glow', 'ring']) {
      expect(html).toMatch(new RegExp(`class="_?${layer}[_ "]`))
    }
    expect(html).toContain(`src="${ava.photo}"`)
    expect(html).toContain(`srcSet="${ava.photoSmall}"`)
    expect(html).toContain('width="640"')
    expect(html).toContain('loading="lazy"')
    expect(html).toContain('decoding="async"')

    // Canvas sits inside the pose layer, before glow/ring overlays.
    const poseIdx = html.search(/class="_?pose[_ "]/)
    const canvasIdx = html.indexOf('<canvas')
    const glowIdx = html.search(/class="_?glow[_ "]/)
    expect(poseIdx).toBeGreaterThan(-1)
    expect(canvasIdx).toBeGreaterThan(poseIdx)
    expect(glowIdx).toBeGreaterThan(canvasIdx)
  })

  it('does not mount the canvas rig for reducedMotion, badge variant, or missing portrait photo', () => {
    const reducedHtml = render({ state: 'speaking', variant: 'tile', reducedMotion: true })
    expect(reducedHtml).toContain('data-motion="static"')
    expect(reducedHtml).not.toContain('<canvas')
    expect(reducedHtml).toContain(`src="${ava.photo}"`)
    expect(reducedHtml).not.toContain('<svg')

    const badgeHtml = render({ state: 'idle', variant: 'badge' })
    expect(badgeHtml).toContain('data-motion="static"')
    expect(badgeHtml).not.toContain('<canvas')
    expect(badgeHtml).toContain(`src="${ava.photoSmall}"`)
    expect(badgeHtml).not.toContain('<svg')

    markInterviewerPhoto(ava.photo, 'missing')
    const missingHtml = render({ state: 'listening', variant: 'tile' })
    expect(missingHtml).not.toContain('<canvas')
    expect(missingHtml).not.toContain('<img')
    expect(missingHtml).toContain('<svg')
    for (const layer of ['stage', 'halo', 'cam', 'pose', 'glow', 'ring']) {
      expect(missingHtml).toMatch(new RegExp(`class="_?${layer}[_ "]`))
    }
  })
})
