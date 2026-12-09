/**
 * The AI interviewer's persona: Ava, using the female interviewer photo (ananya.webp) and Erinome voice.
 * Any legacy or server payload maps cleanly to Ava so face, name, and voice always match.
 */
import { useSyncExternalStore } from 'react'
import avaPhoto from '../assets/interviewer/ananya.webp'
import avaPhotoSmall from '../assets/interviewer/ananya-sm.webp'

export type InterviewerGender = 'female'
export type InterviewerPersonaId = 'female'

export type InterviewerPersona = {
  id: InterviewerPersonaId
  name: string
  gender: InterviewerGender
  /** Gemini TTS voice (informational on the client: the server derives the voice from the session). */
  voice: string
  /** Webcam-style portrait (640×640, full frame) for the call tile. */
  photo: string
  /** Head-and-shoulders crop (192×192) for small circular avatars (lobby badge, home page, phone tile). */
  photoSmall: string
  /** Built-in SVG illustration fallback when the portrait image fails to load. */
  illustration: 'ava'
}

export const INTERVIEWER_PERSONAS: Record<InterviewerPersonaId, InterviewerPersona> = {
  female: {
    id: 'female',
    name: 'Ava',
    gender: 'female',
    voice: 'Erinome',
    photo: avaPhoto,
    photoSmall: avaPhotoSmall,
    illustration: 'ava',
  },
}

/** Offline / older sessions: Ava with Erinome voice. */
export const DEFAULT_INTERVIEWER_ID: InterviewerPersonaId = 'female'

export function defaultInterviewer(): InterviewerPersona {
  return INTERVIEWER_PERSONAS[DEFAULT_INTERVIEWER_ID]
}

/** The `persona` object of a start / enter response -> normalized to Ava (ignores legacy Arjun/Ananya labels). */
export function interviewerFromServer(raw: unknown): InterviewerPersona {
  const data = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const base = INTERVIEWER_PERSONAS[DEFAULT_INTERVIEWER_ID]
  const rawName = typeof data.name === 'string' ? data.name.trim() : ''
  const normalizedName =
    rawName && !/^(arjun|ananya)$/i.test(rawName) ? rawName.slice(0, 40) : base.name
  const voice = typeof data.voice === 'string' && data.voice.trim() && rawName.toLowerCase() !== 'arjun'
    ? data.voice.trim()
    : base.voice
  return { ...base, name: normalizedName, voice }
}

// ---------------------------------------------------------------------------------------------------------------
// The active interview's persona (null until the session has started): a tiny external store for React.
// ---------------------------------------------------------------------------------------------------------------

let active: InterviewerPersona | null = null
const listeners = new Set<() => void>()

export function setActiveInterviewer(persona: InterviewerPersona | null): void {
  if (active === persona || (active && persona && active.id === persona.id && active.name === persona.name)) return
  active = persona
  for (const l of [...listeners]) l()
}

export function getActiveInterviewer(): InterviewerPersona | null {
  return active
}

/** For text and voice that must have a name: the active persona, else the default one. */
export function activeInterviewerOrDefault(): InterviewerPersona {
  return active ?? defaultInterviewer()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The active persona, re-rendering when the session's persona becomes known. */
export function useActiveInterviewer(): InterviewerPersona | null {
  return useSyncExternalStore(subscribe, getActiveInterviewer, () => null)
}

/** Who is shown on screen: the session's persona once known, else the default one (whose voice plays by default). */
export function useShownInterviewer(): InterviewerPersona {
  return useActiveInterviewer() ?? defaultInterviewer()
}

// ---------------------------------------------------------------------------------------------------------------
// Photos: tried once per page; a failed file falls back to the illustration / initial (no retry, no broken image).
// ---------------------------------------------------------------------------------------------------------------

export type PhotoStatus = 'unknown' | 'ok' | 'missing'
const photoStatus = new Map<string, PhotoStatus>()

export function interviewerPhotoStatus(url: string): PhotoStatus {
  return photoStatus.get(url) ?? 'unknown'
}

export function markInterviewerPhoto(url: string, status: Exclude<PhotoStatus, 'unknown'>): void {
  photoStatus.set(url, status)
}

/** Tests. */
export function resetInterviewerPhotoStatus(): void {
  photoStatus.clear()
}
