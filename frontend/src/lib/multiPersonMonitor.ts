/**
 * "Is someone else on the candidate's camera?" — per-frame people counting plus debounced incidents.
 *
 * Two MediaPipe signals are combined (both run on the same downscaled frame in FaceTracker):
 * - FaceLandmarker faces. The candidate-facing status keeps its 15% rule (a face under 15% of the main face is ignored
 *   for the lobby gate), but for this check smaller background faces still count as *weak* evidence.
 * - ObjectDetector (EfficientDet-Lite0, COCO "person") boxes, so a second person is caught without a clear face:
 *   turned away, partly out of frame, or only a body/shoulder in view.
 *
 * A face inside a person box belongs to that person (the candidate's face and body are one person). Strong evidence
 * (a clear second face, a confident person box) opens an incident after ~1 s; weak evidence only after ~3 s, so a
 * tiny or low-confidence detection, a reflection or a single noisy frame never becomes an incident. Once open, an
 * incident only ends after CLEAR_MS without any evidence, so a second person who briefly drops out of detection does
 * not split it in two. Pure logic: no DOM, no model (tested with synthetic detector output).
 */

export type NormBox = { x: number; y: number; w: number; h: number }
export type PersonDetection = { box: NormBox; score: number }
export type FaceDetection = { box: NormBox }

/** People in view for one frame. */
export type PeopleSignal = {
  /** People on confident evidence only (faces ≥ 15% of the main face, confident person boxes). */
  strong: number
  /** People including weaker evidence (smaller background faces, lower-score / smaller person boxes). */
  any: number
  /** Faces in view (including small background ones). */
  faces: number
  /** False when the person detector had no recent result (faces only). */
  bodyChecked: boolean
}

/** Per-frame detection thresholds (normalised to the analysed frame: areas are a share of the whole frame). */
export const PEOPLE_THRESHOLDS = {
  /** A second face at least this share of the main face is strong evidence (same as the lobby's 15% rule). */
  strongFaceRatio: 0.15,
  /** Down to this share of the main face it still counts as weak evidence (a real person further back). */
  weakFaceRatio: 0.04,
  /** Faces smaller than this share of the frame are ignored entirely (detector noise, tiny posters). */
  minFaceArea: 0.0008,
  /** Person box score for strong evidence. */
  strongPersonScore: 0.5,
  /** Person box area for strong evidence (share of the frame; a person in the background is still ≥ ~2%). */
  strongPersonArea: 0.015,
  /** Person box score / area for weak evidence. */
  weakPersonScore: 0.28,
  weakPersonArea: 0.006,
  /** Boxes overlapping more than this (IoU) are the same person. */
  sameBoxIou: 0.5,
  /** A box mostly (≥ this share) inside a much bigger one (≤ fragmentAreaRatio of it) is a fragment (a hand, an arm). */
  fragmentInside: 0.85,
  fragmentAreaRatio: 0.3,
  /** Person boxes are grown by this share when deciding whether a face belongs to them (stale box, moving head). */
  faceInBoxMargin: 0.1,
} as const

/** Incident thresholds (times are ms on the interview timeline). */
export const MULTI_PERSON_RULES = {
  /** Strong evidence opens an incident when it is in at least STRONG_MIN_HITS of the last STRONG_WINDOW samples … */
  STRONG_WINDOW: 5,
  STRONG_MIN_HITS: 3,
  /** … and the run has lasted at least this long. */
  STRONG_PERSIST_MS: 1000,
  /** Weak evidence (small background face, low-score body) must persist longer, in WEAK_MIN_HITS of WEAK_WINDOW. */
  WEAK_WINDOW: 10,
  WEAK_MIN_HITS: 7,
  WEAK_PERSIST_MS: 3000,
  /** While waiting to open, a gap without any evidence this long resets the run. */
  PENDING_GAP_MS: 1000,
  /** An open incident ends after this long without any evidence (clear-down). */
  CLEAR_MS: 2000,
  /** No analysable frame for this long (tab hidden, camera stalled): close what is open at the last sighting. */
  STALL_MS: 4000,
} as const

export type MultiPersonIncident = {
  /** Stable for the life of the incident. */
  id: string
  /** 1-based incident number in this interview. */
  index: number
  startMs: number
  endMs: number
  durationMs: number
  /** Most people seen at once during the incident (≥ 2). */
  maxPeople: number
  /** Most faces seen at once: < 2 means the other person was seen by body only (no clear face). */
  maxFaces: number
  /** Share of analysed frames in the incident that showed another person, 0..1. */
  confidence: number
  open: boolean
}

export type MultiPersonSummary = {
  multiplePeopleIncidents: number
  multiplePeopleSeconds: number
  maxPeopleSeen: number
}

export type MultiPersonPhase = 'start' | 'update' | 'end'

function area(b: NormBox): number {
  return Math.max(0, b.w) * Math.max(0, b.h)
}

function intersection(a: NormBox, b: NormBox): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
  return w > 0 && h > 0 ? w * h : 0
}

/** Person boxes that pass the score/area bar, with duplicates and fragments of a bigger box removed. */
export function dedupePersons(persons: readonly PersonDetection[], minScore: number, minArea: number): NormBox[] {
  const T = PEOPLE_THRESHOLDS
  const kept: NormBox[] = []
  const sorted = persons
    .filter((p) => p.score >= minScore && area(p.box) >= minArea)
    .sort((a, b) => b.score - a.score || area(b.box) - area(a.box))
  for (const { box } of sorted) {
    const a = area(box)
    const duplicate = kept.some((k) => {
      const inter = intersection(box, k)
      const iou = inter / (a + area(k) - inter || 1)
      if (iou > T.sameBoxIou) return true
      return inter / (a || 1) >= T.fragmentInside && a <= area(k) * T.fragmentAreaRatio
    })
    if (!duplicate) kept.push(box)
  }
  return kept
}

function contains(box: NormBox, x: number, y: number, margin: number): boolean {
  const mx = box.w * margin
  const my = box.h * margin
  return x >= box.x - mx && x <= box.x + box.w + mx && y >= box.y - my && y <= box.y + box.h + my
}

/** People = every person box (counting each face inside it, at least one) + faces outside every box. */
function combine(faces: NormBox[], persons: NormBox[]): number {
  const perBox = new Array<number>(persons.length).fill(0)
  let outside = 0
  for (const f of faces) {
    const cx = f.x + f.w / 2
    const cy = f.y + f.h / 2
    let best = -1
    for (let i = 0; i < persons.length; i++) {
      if (!contains(persons[i], cx, cy, PEOPLE_THRESHOLDS.faceInBoxMargin)) continue
      if (best < 0 || area(persons[i]) < area(persons[best])) best = i
    }
    if (best < 0) outside += 1
    else perBox[best] += 1
  }
  return perBox.reduce((s, n) => s + Math.max(1, n), 0) + outside
}

/**
 * One frame's people count from the face boxes and (when available) the person detector's boxes. `persons`
 * undefined = no recent person-detector result: faces only.
 */
export function peopleSignal(faces: readonly FaceDetection[], persons?: readonly PersonDetection[] | null): PeopleSignal {
  const T = PEOPLE_THRESHOLDS
  const sized = faces.map((f) => f.box).filter((b) => area(b) >= T.minFaceArea)
  const main = sized.length ? Math.max(...sized.map(area)) : 0
  const strongFaces = sized.filter((b) => area(b) >= main * T.strongFaceRatio)
  const anyFaces = sized.filter((b) => area(b) >= main * T.weakFaceRatio)
  if (!persons) {
    return { strong: strongFaces.length, any: anyFaces.length, faces: anyFaces.length, bodyChecked: false }
  }
  const strongPersons = dedupePersons(persons, T.strongPersonScore, T.strongPersonArea)
  const anyPersons = dedupePersons(persons, T.weakPersonScore, T.weakPersonArea)
  const strong = combine(strongFaces, strongPersons)
  return {
    strong,
    any: Math.max(strong, combine(anyFaces, anyPersons)),
    faces: anyFaces.length,
    bodyChecked: true,
  }
}

type Sample = { tMs: number; strong: boolean; any: boolean }

/**
 * Debounced "more than one person" incidents. Feed one sample per analysed frame with sample(); `signal` null = the
 * frame could not be analysed (it neither confirms nor clears anything). The listener hears each incident start,
 * update (while open) and end.
 */
export class MultiPersonMonitor {
  private window: Sample[] = []
  private pendingStartMs: number | null = null
  private lastHitMs = -1
  private lastSampleMs = -1
  private offSinceMs: number | null = null
  private current: (MultiPersonIncident & { frames: number; hits: number }) | null = null
  private seq = 0
  readonly incidents: MultiPersonIncident[] = []
  private readonly onChange?: (incident: MultiPersonIncident, phase: MultiPersonPhase) => void

  constructor(onChange?: (incident: MultiPersonIncident, phase: MultiPersonPhase) => void) {
    this.onChange = onChange
  }

  /** An incident is open right now (the candidate should be told). */
  get active(): boolean {
    return this.current !== null
  }

  get activeIncident(): MultiPersonIncident | null {
    return this.current ? this.publicCopy(this.current) : null
  }

  sample(tMs: number, signal: PeopleSignal | null): void {
    if (!Number.isFinite(tMs)) return
    const R = MULTI_PERSON_RULES
    if (this.lastSampleMs >= 0 && tMs - this.lastSampleMs > R.STALL_MS) {
      // Nothing analysable for a while: what was open ends where it was last seen; a pending run starts over.
      if (this.current) this.close(Math.max(this.current.startMs, this.lastHitMs))
      this.pendingStartMs = null
      this.window = []
    }
    if (!signal) return
    this.lastSampleMs = Math.max(this.lastSampleMs, tMs)

    const strong = signal.strong >= 2
    const any = signal.any >= 2
    this.window.push({ tMs, strong, any })
    if (this.window.length > Math.max(R.STRONG_WINDOW, R.WEAK_WINDOW)) this.window.shift()

    if (any) {
      this.lastHitMs = tMs
      this.offSinceMs = null
    } else if (this.offSinceMs === null) {
      this.offSinceMs = tMs
    }

    const cur = this.current
    if (cur) {
      cur.frames += 1
      if (any) {
        cur.hits += 1
        cur.maxPeople = Math.max(cur.maxPeople, signal.any)
        cur.maxFaces = Math.max(cur.maxFaces, signal.faces)
        cur.endMs = tMs
        cur.durationMs = cur.endMs - cur.startMs
        cur.confidence = cur.hits / cur.frames
        this.onChange?.(this.publicCopy(cur), 'update')
      } else if (tMs - this.lastHitMs >= R.CLEAR_MS) {
        this.close(this.offSinceMs ?? tMs)
      }
      return
    }

    // Not open yet: track the run of evidence.
    if (any) {
      if (this.pendingStartMs === null) this.pendingStartMs = tMs
    } else if (this.pendingStartMs !== null && tMs - this.lastHitMs >= R.PENDING_GAP_MS) {
      this.pendingStartMs = null
    }
    if (this.pendingStartMs === null) return

    const run = tMs - this.pendingStartMs
    const last = (n: number) => this.window.slice(-n)
    const strongHits = last(R.STRONG_WINDOW).filter((s) => s.strong).length
    const anyHits = last(R.WEAK_WINDOW).filter((s) => s.any).length
    const strongOk = strongHits >= R.STRONG_MIN_HITS && run >= R.STRONG_PERSIST_MS
    const weakOk = anyHits >= R.WEAK_MIN_HITS && run >= R.WEAK_PERSIST_MS
    if (!(strongOk || weakOk)) return

    const startMs = this.pendingStartMs
    const inRun = this.window.filter((s) => s.tMs >= startMs)
    const hits = inRun.filter((s) => s.any).length
    this.current = {
      id: `multi-person-${++this.seq}`,
      index: this.incidents.length + 1,
      startMs: Math.round(startMs),
      endMs: Math.round(tMs),
      durationMs: Math.round(tMs - startMs),
      maxPeople: Math.max(2, signal.any),
      maxFaces: signal.faces,
      confidence: inRun.length ? hits / inRun.length : 1,
      open: true,
      frames: inRun.length,
      hits,
    }
    this.pendingStartMs = null
    this.onChange?.(this.publicCopy(this.current), 'start')
  }

  /** End of the interview: close an open incident at `tMs` if the other person was still in view, and return all. */
  finish(tMs?: number): MultiPersonIncident[] {
    if (this.current) {
      const stillOn = this.offSinceMs === null
      const end = stillOn && Number.isFinite(tMs) ? Math.max(this.lastHitMs, tMs as number) : (this.offSinceMs ?? this.lastHitMs)
      this.close(end)
    }
    this.pendingStartMs = null
    return this.incidents
  }

  summary(): MultiPersonSummary {
    const all = this.current ? [...this.incidents, this.publicCopy(this.current)] : this.incidents
    return {
      multiplePeopleIncidents: all.length,
      multiplePeopleSeconds: Number((all.reduce((s, i) => s + i.durationMs, 0) / 1000).toFixed(1)),
      maxPeopleSeen: all.reduce((m, i) => Math.max(m, i.maxPeople), 1),
    }
  }

  private close(endMs: number) {
    const cur = this.current
    if (!cur) return
    this.current = null
    cur.endMs = Math.round(Math.max(cur.startMs, endMs))
    cur.durationMs = cur.endMs - cur.startMs
    cur.open = false
    const done = this.publicCopy(cur)
    this.incidents.push(done)
    this.offSinceMs = null
    // A new incident needs fresh evidence.
    this.window = []
    this.pendingStartMs = null
    this.onChange?.(done, 'end')
  }

  private publicCopy(c: MultiPersonIncident & { frames?: number; hits?: number }): MultiPersonIncident {
    return {
      id: c.id,
      index: c.index,
      startMs: c.startMs,
      endMs: c.endMs,
      durationMs: c.durationMs,
      maxPeople: c.maxPeople,
      maxFaces: c.maxFaces,
      confidence: Number(c.confidence.toFixed(2)),
      open: c.open,
    }
  }
}

/** Reviewer-facing description of an incident. */
export function describeIncident(incident: Pick<MultiPersonIncident, 'maxPeople' | 'maxFaces' | 'durationMs'>): string {
  const secs = Number((incident.durationMs / 1000).toFixed(1))
  const who =
    incident.maxFaces >= 2
      ? `${incident.maxPeople} people in camera frame`
      : 'Another person in camera frame (body seen, no clear face)'
  return `${who} for ${secs}s`
}
