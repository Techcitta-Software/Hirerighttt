/**
 * The AI interviewer's persona: one of two Indian interviewers, chosen by the server once per interview session
 * (backend app/services/interviewer_persona.py, INTERVIEWER_PERSONA=random|male|female). Face, name and voice always
 * match for the whole session, reloads included: the start response carries the persona, the server speaks with its
 * voice, and the device-voice fallback prefers a voice of the same gender.
 *
 * Change names / photos here (voices are decided on the server; keep the two tables in step).
 * Photos: frontend/src/assets/interviewer/ — AI-generated portraits of fictional people (no real person's likeness).
 * `<id>.webp` 640² full frame for the call tile, `<id>-sm.webp` 192² head-and-shoulders crop for small circles.
 * If a photo fails to load the illustration (or the initial) is shown instead.
 */
import { useSyncExternalStore } from 'react'
import arjunPhoto from '../assets/interviewer/arjun.webp'
import arjunPhotoSmall from '../assets/interviewer/arjun-sm.webp'
import ananyaPhoto from '../assets/interviewer/ananya.webp'
import ananyaPhotoSmall from '../assets/interviewer/ananya-sm.webp'

export type InterviewerGender = 'male' | 'female'
export type InterviewerPersonaId = 'male' | 'female'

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
  /** Which built-in illustration stands in for the photo. */
  illustration: 'arjun' | 'ananya'
}

export const INTERVIEWER_PERSONAS: Record<InterviewerPersonaId, InterviewerPersona> = {
  male: {
    id: 'male',
    name: 'Arjun',
    gender: 'male',
    voice: 'Charon',
    photo: arjunPhoto,
    photoSmall: arjunPhotoSmall,
    illustration: 'arjun',
  },
  female: {
    id: 'female',
    name: 'Ananya',
    gender: 'female',
    voice: 'Erinome',
    photo: ananyaPhoto,
    photoSmall: ananyaPhotoSmall,
    illustration: 'ananya',
  },
}

/** Offline / older sessions: the server's default persona (its voice is the default voice). */
export const DEFAULT_INTERVIEWER_ID: InterviewerPersonaId = 'female'

export function defaultInterviewer(): InterviewerPersona {
  return INTERVIEWER_PERSONAS[DEFAULT_INTERVIEWER_ID]
}

/** The `persona` object of a start / enter response -> the full persona (photo from this table). */
export function interviewerFromServer(raw: unknown): InterviewerPersona {
  const data = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const id = data.id === 'male' || data.id === 'female' ? data.id : DEFAULT_INTERVIEWER_ID
  const base = INTERVIEWER_PERSONAS[id]
  const name = typeof data.name === 'string' && data.name.trim() ? data.name.trim().slice(0, 40) : base.name
  const voice = typeof data.voice === 'string' && data.voice.trim() ? data.voice.trim() : base.voice
  return { ...base, name, voice }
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
