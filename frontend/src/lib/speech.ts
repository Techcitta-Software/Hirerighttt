/** Browser speech helpers for the video AI interview. */

import { INTERVIEW_VOICE, prepareTextForInterviewSpeech } from './interviewVoiceConfig'
import {
  cancelNeuralPrefetch,
  cancelNeuralSpeech,
  chooseNeuralVoicePath,
  clearNeuralSpeechCache,
  duckNeuralSpeech,
  isNeuralSpeechReady,
  isNeuralVoiceEnabled,
  neuralVoicePath,
  prefetchNeuralSpeech,
  restoreNeuralSpeech,
  setNeuralVoiceSession,
  speakNeural,
  unlockNeuralAudio,
  type NeuralVoicePath,
  type SpeechVisemeMetrics,
} from './neuralVoice'
export type { SpeechVisemeMetrics }
import {
  activeInterviewerOrDefault,
  setActiveInterviewer,
  type InterviewerGender,
  type InterviewerPersona,
} from './interviewerPersona'

export function isSpeechRecognitionSupported(): boolean {
  if (typeof window === 'undefined') return false
  return Boolean(window.SpeechRecognition || window.webkitSpeechRecognition)
}

export function isSpeechSynthesisSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window
}

/**
 * Ranks the device's voices for the case where the neural voice is unavailable. The goal is the voice most
 * listeners worldwide find easiest to understand: a natural/neural English voice with a neutral accent
 * (US, then UK, then Indian English) beats any compact or robotic one.
 */
export function voiceScore(v: Pick<SpeechSynthesisVoice, 'lang' | 'name' | 'localService'>): number {
  const lang = (v.lang || '').toLowerCase().replace('_', '-')
  const name = (v.name || '').toLowerCase()
  if (!lang.startsWith('en')) return -1000

  let score = 0
  if (lang === 'en-in') score += 90
  else if (lang === 'en-gb') score += 55
  else if (lang === 'en-us') score += 50
  else if (lang === 'en-au' || lang === 'en-ca') score += 40
  else score += 20

  // Natural-sounding voices are far clearer than the legacy desktop ones.
  if (/natural|neural|online|enhanced|premium/.test(name)) score += 80
  for (const hint of INTERVIEW_VOICE.preferredNameHints) {
    if (name.includes(hint)) score += 20
  }
  for (const bad of INTERVIEW_VOICE.avoidNameHints) {
    if (name.includes(bad)) score -= 80
  }
  // Voices known for robotic or novelty output.
  if (/espeak|zira|david|mark\b|hazel desktop|novelty|bad news|bubbles|cellos|trinoids|whisper|zarvox/.test(name)) score -= 60
  if (v.localService) score += 4
  return score
}

type VoiceLike = Pick<SpeechSynthesisVoice, 'lang' | 'name' | 'localService'>

const MALE_VOICE_NAMES =
  /\b(ravi|prabhat|hemant|rishi|madhur|kunal|aarav|david|mark|guy|ryan|george|james|daniel|alex|fred|tom|aaron|arthur|oliver|thomas|eric|christopher|roger|brian|liam|william|andrew|tony|jason|steffan|reed|rocko|grandpa)\b/
const FEMALE_VOICE_NAMES =
  /\b(heera|neerja|veena|kalpana|lekha|aditi|raveena|swara|zira|aria|jenny|emma|ava|samantha|karen|moira|tessa|fiona|susan|hazel|libby|sonia|natasha|michelle|sara|serena|victoria|allison|catherine|nancy|jane|amber|ashley|cora|elizabeth|monica|kate|shelley|sandy|flo|grandma)\b/

/**
 * A device voice's gender from its name (browsers do not expose it). Microsoft Ravi / Prabhat are male, Heera /
 * Neerja female; Google's unlabelled English voices (US, India) are female. null = unknown.
 */
export function voiceGender(v: Pick<SpeechSynthesisVoice, 'name'>): InterviewerGender | 'male' | null {
  const name = (v.name || '').toLowerCase()
  if (/\bfemale\b/.test(name)) return 'female'
  if (/\bmale\b/.test(name)) return 'male'
  if (MALE_VOICE_NAMES.test(name)) return 'male'
  if (FEMALE_VOICE_NAMES.test(name)) return 'female'
  if (/\bgoogle\b/.test(name)) return 'female'
  return null
}

const langOf = (v: VoiceLike) => (v.lang || '').toLowerCase().replace('_', '-')

/**
 * The device voice for an interviewer of `gender`: an Indian English voice of that gender, then any English voice of
 * that gender, then the best voice by the usual quality ranking (voiceScore). Within a tier the ranking decides.
 */
export function pickVoiceFor<V extends VoiceLike>(voices: readonly V[], gender?: InterviewerGender | null): V | null {
  if (!voices.length) return null
  const best = (list: V[]) => [...list].sort((a, b) => voiceScore(b) - voiceScore(a))[0]
  if (gender) {
    const same = voices.filter((v) => langOf(v).startsWith('en') && voiceGender(v) === gender)
    const indian = same.filter((v) => langOf(v) === 'en-in')
    if (indian.length) return best(indian)
    if (same.length) return best(same)
  }
  const ranked = [...voices].sort((a, b) => voiceScore(b) - voiceScore(a))
  const top = ranked[0]
  if (top && voiceScore(top) > 0) return top

  return (
    voices.find((v) => v.lang.toLowerCase().startsWith('en-in')) ??
    voices.find((v) => v.lang.toLowerCase().startsWith('en-gb')) ??
    voices.find((v) => v.lang.toLowerCase().startsWith('en')) ??
    voices[0] ??
    null
  )
}

let lockedDeviceVoiceName: string | null = null

function pickVoice(): SpeechSynthesisVoice | null {
  if (!isSpeechSynthesisSupported()) return null
  const voices = window.speechSynthesis.getVoices()
  if (lockedDeviceVoiceName) {
    const locked = voices.find((v) => v.name === lockedDeviceVoiceName)
    if (locked) return locked
  }
  const chosen = pickVoiceFor(voices, activeInterviewerOrDefault().gender)
  if (chosen?.name) lockedDeviceVoiceName = chosen.name
  return chosen
}

/**
 * The interview session has started (or resumed): its interviewer persona is shown on screen, the server speaks
 * with that persona's voice for this session, and the device-voice fallback prefers the same gender.
 */
export function applyInterviewerSession(sessionId: string | null, persona: InterviewerPersona | null): void {
  lockedDeviceVoiceName = null
  setActiveInterviewer(persona)
  setNeuralVoiceSession(sessionId)
}

let speakGeneration = 0

const WORD_PULSE_MS = 450
const WORD_STALE_AFTER_END_MS = 700

type DeviceBoundaryState = {
  active: boolean
  generation: number
  hasBoundary: boolean
  wordStartMs: number
  wordEndMs: number
  wide: number
  round: number
  openEmphasis: number
}

const deviceBoundary: DeviceBoundaryState = {
  active: false,
  generation: 0,
  hasBoundary: false,
  wordStartMs: 0,
  wordEndMs: 0,
  wide: 0,
  round: 0,
  openEmphasis: 0,
}

function resetDeviceBoundaryState(): void {
  deviceBoundary.active = false
  deviceBoundary.hasBoundary = false
  deviceBoundary.wordStartMs = 0
  deviceBoundary.wordEndMs = 0
  deviceBoundary.wide = 0
  deviceBoundary.round = 0
  deviceBoundary.openEmphasis = 0
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0
  return value <= 0 ? 0 : value >= 1 ? 1 : value
}

function extractWordAt(text: string, charIndex: number, charLength?: number): string {
  if (!Number.isFinite(charIndex) || charIndex < 0 || charIndex >= text.length) return ''
  if (typeof charLength === 'number' && charLength > 0) {
    const slice = text.slice(charIndex, charIndex + charLength).trim()
    if (slice) return slice.replace(/^[^\p{L}\p{N}']+|[^\p{L}\p{N}']+$/gu, '')
  }
  let start = charIndex
  while (start < text.length && /\s/.test(text[start])) start += 1
  if (start >= text.length) return ''
  let end = start
  while (end < text.length && !/\s/.test(text[end])) end += 1
  return text.slice(start, end).replace(/^[^\p{L}\p{N}']+|[^\p{L}\p{N}']+$/gu, '')
}

function analyzeWordVowels(word: string): { wide: number; round: number; open: number } {
  const clean = String(word ?? '')
    .toLowerCase()
    .replace(/[^a-z]/g, '')
  if (!clean) return { wide: 0, round: 0, open: 0 }

  // Ignore a silent trailing 'e' in multi-vowel words like "make", "home", "code" (keep "see", "me", "the").
  const silentTrailingE =
    clean.length >= 4 && clean.endsWith('e') && !clean.endsWith('ee') && /[aeiouy]/.test(clean.slice(0, -1))
  const end = silentTrailingE ? clean.length - 1 : clean.length

  let wideWeight = 0
  let roundWeight = 0
  let openWeight = 0

  for (let i = 0; i < end; i += 1) {
    const ch = clean[i]
    if (ch === 'e' || ch === 'i') {
      wideWeight += 1
    } else if (ch === 'y') {
      const initialGlide = i === 0 && end > 1 && /[aeiou]/.test(clean[1])
      wideWeight += initialGlide ? 0.35 : 1
    } else if (ch === 'o' || ch === 'u' || ch === 'w') {
      roundWeight += 1
    } else if (ch === 'a') {
      openWeight += 1
    }
  }

  const total = wideWeight + roundWeight + openWeight
  if (total <= 0) return { wide: 0, round: 0, open: 0.45 }

  const wideRaw = wideWeight / total
  const roundRaw = roundWeight / total
  const wide = clamp01(wideRaw * (1 - roundRaw * 0.75))
  const round = clamp01(roundRaw * (1 - wideRaw * 0.75))
  const open = clamp01(0.65 + 0.35 * (openWeight / total))
  return { wide, round, open }
}

/**
 * Classifies a spoken word's dominant lip shape (`wide` vs `round`) from its vowel/glide letters:
 * `'e'|'i'|'y'` drives `wide`, `'o'|'u'|'w'` drives `round`, and `'a'` stays neutral/open.
 */
export function classifyWordViseme(word: string): { wide: number; round: number } {
  const { wide, round } = analyzeWordVowels(word)
  return { wide, round }
}

/**
 * Real-time device-voice viseme metrics driven by `SpeechSynthesisUtterance.onboundary` word events.
 * Returns `null` when idle, before the first boundary event arrives, or > 700ms after the word pulse ended
 * so callers can seamlessly fall back to a rhythmic simulator on browsers without `onboundary`.
 */
export function deviceSpeechMetrics(nowMs: number = Date.now()): SpeechVisemeMetrics | null {
  if (!deviceBoundary.active || !deviceBoundary.hasBoundary) return null
  if (deviceBoundary.generation !== speakGeneration) return null
  if (!Number.isFinite(nowMs)) return null
  const elapsed = nowMs - deviceBoundary.wordStartMs
  if (elapsed < 0) return null
  if (nowMs - deviceBoundary.wordEndMs > WORD_STALE_AFTER_END_MS) return null
  if (elapsed > WORD_PULSE_MS) {
    return { rms: 0, open: 0, wide: 0, round: 0 }
  }
  const attack = elapsed < 40 ? 0.9 + 0.1 * (elapsed / 40) : 1
  const decay = elapsed <= 40 ? 1 : Math.pow(Math.max(0, 1 - (elapsed - 40) / (WORD_PULSE_MS - 40)), 1.25)
  const env = attack * decay
  return {
    rms: 0.16 * env * (0.75 + 0.25 * deviceBoundary.openEmphasis),
    open: clamp01(deviceBoundary.openEmphasis * env),
    wide: clamp01(deviceBoundary.wide * env),
    round: clamp01(deviceBoundary.round * env),
  }
}

export function cancelSpeech(): void {
  speakGeneration += 1
  resetDeviceBoundaryState()
  cancelNeuralSpeech()
  if (!isSpeechSynthesisSupported()) return
  window.speechSynthesis.cancel()
}

export type SpeakOptions = {
  onStart?: () => void
  onEnd?: () => void
  onError?: () => void
  rate?: number
  pitch?: number
}

/**
 * Speak `text` in the interviewer's voice: the streamed neural voice when the server provides it, otherwise the
 * best voice on the device. Callbacks fire once per call, whichever voice ends up speaking.
 */
export function speakText(text: string, options?: SpeakOptions): void {
  const prepared = prepareTextForInterviewSpeech(text)
  if (!prepared) {
    options?.onEnd?.()
    return
  }
  cancelSpeech()
  const generation = speakGeneration

  void speakNeural(prepared, { onStart: options?.onStart, onEnd: options?.onEnd }).then((spoke) => {
    // Cancelled or replaced while waiting: someone else is speaking now, so say nothing.
    if (spoke || generation !== speakGeneration) return
    speakWithDeviceVoice(prepared, options)
  })
}

/**
 * Speak a short line (an acknowledgement) with no network wait: the neural voice when its clip is already
 * downloaded (prefetched in the lobby), otherwise the device voice straight away. Never waits for a TTS request.
 */
export function speakTextInstant(text: string, options?: SpeakOptions): void {
  const prepared = prepareTextForInterviewSpeech(text)
  if (!prepared) {
    options?.onEnd?.()
    return
  }
  // Keep static acknowledgements & transitions in the same voice as interview questions.
  if (isNeuralSpeechReady(prepared) || neuralVoicePath() === 'neural') {
    speakText(text, options)
    return
  }
  cancelSpeech()
  speakWithDeviceVoice(prepared, options)
}

/** Download what the interviewer will say next (same text normalisation as speakText, so the cache key matches). */
export function prefetchSpeech(text: string, options: { pinned?: boolean } = {}): void {
  const prepared = prepareTextForInterviewSpeech(text)
  if (prepared) prefetchNeuralSpeech(prepared, options)
}

/** The line is fully downloaded and will start instantly. */
export function isSpeechReady(text: string): boolean {
  const prepared = prepareTextForInterviewSpeech(text)
  return Boolean(prepared) && isNeuralSpeechReady(prepared)
}

/** Drop a prefetch that is no longer needed. */
export function cancelPrefetchedSpeech(text: string): void {
  const prepared = prepareTextForInterviewSpeech(text)
  if (prepared) cancelNeuralPrefetch(prepared)
}

/** End of the interview: abort downloads and free cached audio (the lobby acknowledgements are kept unless asked). */
export function clearSpeechCache(options: { keepPinned?: boolean } = {}): void {
  clearNeuralSpeechCache(options)
}

/** Lobby, once: fetch the acknowledgement clips and decide between the neural and the device voice. */
export function prepareInterviewVoice(lines: readonly string[]): Promise<NeuralVoicePath> {
  return chooseNeuralVoicePath(lines.map((l) => prepareTextForInterviewSpeech(l)).filter(Boolean))
}

/** Inside the join click (iOS autoplay): create / resume the audio output. */
export function unlockSpeechAudio(): void {
  unlockNeuralAudio()
}

/** Barge-in: lower the interviewer's neural voice now (a device voice cannot be ducked; it is stopped instead). */
export function duckSpeech(): void {
  duckNeuralSpeech()
}

export function restoreSpeech(): void {
  restoreNeuralSpeech()
}

/** Device voices speak roughly this many words per second at rate 1. */
const DEVICE_WORDS_PER_SEC = 2.5
/** Extra time after the estimated end before the watchdog ends the speech itself. */
export const SPEECH_WATCHDOG_MARGIN_MS = 3_000
/** If the device voice has not started by then (no voices installed, blocked audio), stop waiting for it. */
export const SPEECH_START_TIMEOUT_MS = 3_000
const DEVICE_CHUNK_MAX_CHARS = 180

function splitDeviceSentences(text: string): string[] {
  const clean = text.trim()
  if (clean.length <= DEVICE_CHUNK_MAX_CHARS) return [clean]
  const sentences = clean.split(/(?<=[.?!])\s+/).filter(Boolean)
  const out: string[] = []
  let current = ''
  for (const s of sentences) {
    if (!current) {
      current = s
    } else if (current.length + 1 + s.length <= DEVICE_CHUNK_MAX_CHARS) {
      current = `${current} ${s}`
    } else {
      out.push(current)
      current = s
    }
  }
  if (current) out.push(current)
  return out.length ? out : [clean]
}

/** How long `text` takes to say at `rate`, in ms (an estimate; used only as a safety net). */
export function estimatedSpeechMs(text: string, rate = 1): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length
  return Math.round((words / (DEVICE_WORDS_PER_SEC * Math.max(0.5, rate || 1))) * 1000)
}

/**
 * Speaks with the device voice. A device without voices (locked-down PCs, headless browsers) may never fire
 * onstart / onend, which used to leave the room stuck on "<name> is speaking" with no answer window. A watchdog ends
 * the speech after the estimated duration plus a margin (or sooner if it never starts), so onEnd always fires once.
 */
function speakWithDeviceVoice(prepared: string, options?: SpeakOptions): void {
  if (!isSpeechSynthesisSupported()) {
    options?.onEnd?.()
    return
  }
  const generation = speakGeneration
  const synth = window.speechSynthesis
  synth.cancel()
  resetDeviceBoundaryState()
  deviceBoundary.active = true
  deviceBoundary.generation = generation

  let settled = false
  let started = false
  let watchdog: number | undefined
  const rate = options?.rate ?? INTERVIEW_VOICE.rate
  const settle = (kind: 'end' | 'error') => {
    if (settled) return
    settled = true
    window.clearTimeout(watchdog)
    if (deviceBoundary.generation === generation) {
      resetDeviceBoundaryState()
    }
    // Speech that was cancelled or replaced ends as "interrupted", like the browser's own error event.
    if (generation !== speakGeneration) kind = 'error'
    if (kind === 'error' && options?.onError) options.onError()
    else options?.onEnd?.()
  }
  const arm = (ms: number, onFire: () => void) => {
    window.clearTimeout(watchdog)
    watchdog = window.setTimeout(onFire, ms)
  }
  const endByWatchdog = () => {
    if (settled) return
    if (generation === speakGeneration) {
      try {
        synth.cancel()
      } catch {
        /* nothing to cancel */
      }
    }
    settle('end')
  }

  const run = () => {
    if (settled) return
    if (generation !== speakGeneration) {
      settle('error')
      return
    }
    const chunks = splitDeviceSentences(prepared)
    const voice = pickVoice()
    const totalBudgetMs = estimatedSpeechMs(prepared, rate) + SPEECH_WATCHDOG_MARGIN_MS
    let chunkIndex = 0

    const speakChunk = () => {
      if (settled || generation !== speakGeneration) return
      const chunkText = chunks[chunkIndex]
      if (!chunkText) {
        settle('end')
        return
      }
      const utterance = new SpeechSynthesisUtterance(chunkText)
      if (voice) {
        utterance.voice = voice
        utterance.lang = voice.lang || INTERVIEW_VOICE.language
      } else {
        utterance.lang = INTERVIEW_VOICE.language
      }
      utterance.rate = rate
      utterance.pitch = options?.pitch ?? INTERVIEW_VOICE.pitch
      utterance.volume = 1
      const chunkBudgetMs = estimatedSpeechMs(chunkText, rate) + SPEECH_WATCHDOG_MARGIN_MS
      utterance.onstart = () => {
        if (settled) return
        if (!started) {
          started = true
          options?.onStart?.()
        }
        arm(Math.max(chunkBudgetMs, totalBudgetMs), endByWatchdog)
      }
      utterance.onboundary = (event) => {
        if (settled || generation !== speakGeneration) return
        if (event?.name && event.name !== 'word') return
        const word = extractWordAt(chunkText, event?.charIndex ?? -1, event?.charLength)
        if (!word) return
        const now = Date.now()
        const profile = analyzeWordVowels(word)
        deviceBoundary.active = true
        deviceBoundary.generation = generation
        deviceBoundary.hasBoundary = true
        deviceBoundary.wordStartMs = now
        deviceBoundary.wordEndMs = now + WORD_PULSE_MS
        deviceBoundary.wide = profile.wide
        deviceBoundary.round = profile.round
        deviceBoundary.openEmphasis = profile.open
        // Re-arm watchdog on active word progress so long questions are never cut off mid-sentence.
        arm(chunkBudgetMs, endByWatchdog)
      }
      utterance.onend = () => {
        if (settled || generation !== speakGeneration) return
        chunkIndex += 1
        if (chunkIndex < chunks.length) {
          speakChunk()
        } else {
          settle('end')
        }
      }
      utterance.onerror = () => settle('error')
      if (chunkIndex === 0) {
        arm(SPEECH_START_TIMEOUT_MS, () => {
          if (started || settled) return
          if (synth.speaking) {
            started = true
            arm(Math.max(0, totalBudgetMs - SPEECH_START_TIMEOUT_MS), endByWatchdog)
          } else {
            endByWatchdog()
          }
        })
      }
      synth.speak(utterance)
    }

    speakChunk()
  }

  if (synth.getVoices().length === 0) {
    const onVoices = () => {
      synth.removeEventListener('voiceschanged', onVoices)
      run()
    }
    synth.addEventListener('voiceschanged', onVoices)
    window.setTimeout(() => {
      synth.removeEventListener('voiceschanged', onVoices)
      if (!synth.speaking) run()
    }, 500)
    // Even if neither the event nor the timer leads to speech, the candidate still gets the answer window.
    arm(500 + SPEECH_START_TIMEOUT_MS, () => {
      if (!started) endByWatchdog()
    })
    return
  }

  run()
}

export function getSpeechRecognition(): SpeechRecognition | null {
  if (!isSpeechRecognitionSupported()) return null
  const Ctor = window.SpeechRecognition || window.webkitSpeechRecognition
  return Ctor ? new Ctor() : null
}

/** Mic constraints for interview — mono 16 kHz echo/noise reduction for clearer STT and voice isolation. */
export function interviewAudioConstraints(): MediaTrackConstraints {
  return {
    channelCount: 1,
    sampleRate: { ideal: 16000 },
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
  }
}

const NOISE_ONLY_RE =
  /^(uh+|um+|hmm+|hm+|ah+|oh+|mm+|mhm+|la+|ha+|the|a|an|and|or|so|well)\.?$/i

/** Lowercase, strip punctuation, collapse whitespace. */
function normalizedSpeechTokens(text: string): string[] {
  const normalized = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!normalized) return []
  return normalized.split(' ')
}

/** Tokens that are not NOISE_ONLY_RE fillers. */
export function speechContentWords(text: string): string[] {
  return normalizedSpeechTokens(text).filter((token) => token && !NOISE_ONLY_RE.test(token))
}

function isContiguousWordSlice(needle: string[], haystack: string[]): boolean {
  if (needle.length === 0 || needle.length > haystack.length) return false
  const last = haystack.length - needle.length
  for (let i = 0; i <= last; i += 1) {
    let match = true
    for (let j = 0; j < needle.length; j += 1) {
      if (haystack[i + j] !== needle[j]) {
        match = false
        break
      }
    }
    if (match) return true
  }
  return false
}

export type SpokenSegmentGate = 'echo' | 'noise' | 'clear'

/**
 * While the interviewer is speaking, compare a transcript segment to the exact line passed to speakText.
 * Echo: either content-word sequence is a contiguous slice of the other.
 * Noise: empty, filler-only, or fewer than 2 content words.
 * Clear: 2+ content words and not an echo.
 */
export function classifySpokenSegment(segment: string, spokenLine: string): SpokenSegmentGate {
  const segmentWords = speechContentWords(segment)
  if (segmentWords.length < 2) return 'noise'
  const spokenWords = speechContentWords(spokenLine)
  if (
    spokenWords.length > 0 &&
    (isContiguousWordSlice(segmentWords, spokenWords) || isContiguousWordSlice(spokenWords, segmentWords))
  ) {
    return 'echo'
  }
  return 'clear'
}

function echoTokens(text: string): string[] {
  return String(text || '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .split(/[^a-z0-9+#]+/)
    .filter(Boolean)
}

/** Same word, allowing the recogniser's split / partial words ("drop" for "dropout"). */
function sameEchoWord(a: string, b: string): boolean {
  if (a === b) return true
  return a.length >= 4 && b.length >= 4 && (a.startsWith(b) || b.startsWith(a))
}

/**
 * The interviewer's own line coming back through the speakers, as the recogniser heard it (garbled: "I'm going to
 * drop out … why is it switched off every amount of time"). Echo when the segment repeats a run of 4+ words of the
 * line, or when most of its words come from the line. Only applied to speech that started while the interviewer was
 * talking (or just after), so a real answer that quotes the question later is unaffected.
 */
export function looksLikeEchoOf(segment: string, line: string): boolean {
  const seg = echoTokens(segment)
  const said = echoTokens(line)
  if (seg.length < 2 || said.length < 2) return false
  let longest = 0
  for (let i = 0; i < seg.length; i++) {
    for (let j = 0; j < said.length; j++) {
      let k = 0
      while (i + k < seg.length && j + k < said.length && sameEchoWord(seg[i + k], said[j + k])) k++
      if (k > longest) longest = k
    }
  }
  if (longest >= 4) return true
  const shared = seg.filter((w) => w.length > 2 && said.some((x) => sameEchoWord(w, x))).length
  const meaningful = seg.filter((w) => w.length > 2).length
  return meaningful >= 4 && shared / meaningful >= 0.6
}

/** The interviewer is speaking with the streamed neural voice (which can be ducked and told apart from echo). */
export function usingNeuralVoice(): boolean {
  return isNeuralVoiceEnabled()
}

/** Final result strong enough to interrupt the interviewer (ignore fan hum / one-word noise). */
export function shouldBargeInOnFinal(result: SpeechRecognitionResult): boolean {
  if (!result.isFinal) return false
  const text = (result[0]?.transcript || '').trim()
  if (!text || NOISE_ONLY_RE.test(text)) return false
  const words = text.split(/\s+/).filter(Boolean)
  if (words.length < 2 && text.length < 8) return false
  const conf = result[0]?.confidence
  if (typeof conf === 'number' && conf > 0 && conf < 0.42) return false
  return true
}

export type RecognitionMerge = {
  committed: string
  interim: string
  bargeIn: boolean
  hadFinal: boolean
}

/** Incremental Web Speech merge (avoids duplicating prior results). */
export function mergeRecognitionResults(
  event: SpeechRecognitionEvent,
  priorCommitted: string,
): RecognitionMerge {
  let committed = priorCommitted
  let interim = ''
  let bargeIn = false
  let hadFinal = false

  for (let i = event.resultIndex; i < event.results.length; i += 1) {
    const result = event.results[i]
    const chunk = (result[0]?.transcript || '').trim()
    if (!chunk) continue

    if (result.isFinal) {
      hadFinal = true
      committed = committed ? `${committed} ${chunk}` : chunk
      if (shouldBargeInOnFinal(result)) bargeIn = true
    } else {
      interim = interim ? `${interim} ${chunk}` : chunk
    }
  }

  return { committed, interim, bargeIn, hadFinal }
}

const INTERVIEW_LANG_KEY = 'hireright.stt.lang'
/** Prefer Indian English for STT when rotating locales. */
const INTERVIEW_LANG_CHAIN = ['en-IN', 'en-US', 'en-GB'] as const

export function getInterviewRecognitionLang(): string {
  try {
    const saved = sessionStorage.getItem(INTERVIEW_LANG_KEY)
    if (saved) return saved
  } catch {
    // ignore
  }
  return INTERVIEW_VOICE.language || INTERVIEW_LANG_CHAIN[0]
}

export function rotateInterviewRecognitionLang(): string {
  const current = getInterviewRecognitionLang()
  const idx = INTERVIEW_LANG_CHAIN.indexOf(current as (typeof INTERVIEW_LANG_CHAIN)[number])
  const next = INTERVIEW_LANG_CHAIN[(idx >= 0 ? idx + 1 : 0) % INTERVIEW_LANG_CHAIN.length]
  try {
    sessionStorage.setItem(INTERVIEW_LANG_KEY, next)
  } catch {
    // ignore
  }
  return next
}

export function describeRecognitionError(code: string): string {
  const messages: Record<string, string> = {
    'not-allowed':
      'Microphone access was blocked. Allow the mic in your browser settings and reload.',
    'service-not-allowed': 'Speech recognition is not allowed on this page.',
    'audio-capture': 'No microphone detected. Check your device and try again.',
    network: 'Network error during speech recognition. Retrying…',
    'language-not-supported': 'Trying a different English locale for voice captions…',
  }
  return messages[code] || `Speech recognition error (${code}).`
}

export function shouldCaptureSpeechDuringTts(merged: RecognitionMerge): boolean {
  if (merged.bargeIn) return true
  const text = (merged.interim || merged.committed).trim()
  if (!text || NOISE_ONLY_RE.test(text)) return false
  const words = text.split(/\s+/).filter(Boolean)
  return words.length >= 2 || text.length >= 10
}

export function configureInterviewRecognition(recognition: SpeechRecognition): void {
  recognition.continuous = true
  recognition.interimResults = true
  recognition.lang = getInterviewRecognitionLang()
}
