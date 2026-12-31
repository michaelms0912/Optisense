export type Color = 'red' | 'yellow' | 'purple'
export type Outcome = 'over' | 'under' | 'accurate'

// Part of the frame the detector should skip, as fractions of the frame size.
export interface Area {
  x: number
  y: number
  width: number
  height: number
}

export const terrains = ['Level', 'Stairs', 'Ramp', 'Elevation change'] as const
export const engagements = ['Swing', 'Hold'] as const
export const movements = [
  'Wide swing',
  'Close peek',
  'Stationary hold',
  'Strafing duel',
  'Crouch spray',
  'Target transfer',
  'Vertical adjustment',
] as const
export type Movement = (typeof movements)[number]
export const shotTypes = ['First bullet', 'Burst', 'Spray', 'Transfer'] as const

export interface Shot {
  time: number
  kind: (typeof shotTypes)[number]
  head?: HeadSample // Optional manual placement, otherwise use the track at this frame.
}

export interface Duel {
  pressure?: 'High' | 'Normal'
  appeared?: number
  responded?: number
  terrain?: (typeof terrains)[number]
  movement?: Movement | 'Unclassified'
  engagement?: (typeof engagements)[number]
  shots?: Shot[]
  end?: { time: number; kind: 'Kill' | 'Whiff' }
}

/** A target seen near the crosshair. A flick is a separate, stricter measurement. */
export interface Encounter {
  time: number
  x: number
  y: number
  duel?: Duel
  trace: HeadSample[]
  ignored?: false
  added?: false
}

export type ReviewTarget = AimEvent | Encounter

export interface AimEvent {
  duel?: Duel
  feedback?: 'enemy' | 'ability' | 'teammate' | 'map' | 'corpse'
  reviewReason?: 'similar'
  confidence?: 'high' | 'medium' | 'low'
  signature?: string
  trace?: HeadSample[]
  ignored?: boolean
  time: number // seconds at first landing
  outcome: Outcome
  direction: 'left' | 'right' | 'up' | 'down'
  x: number // crosshair minus estimated head at landing, fraction of frame width
  y: number // fraction of frame height, positive down
  reactionMs: number | null
  flickMs: number
  // Path measurements need a full track. Flicks marked by hand don't have one.
  smoothness: number | null // 0-100
  tracking: number | null // 0-100
  corrections: number | null
  jitter: number | null // 0-100, higher = shakier
  placement: number // abs vertical error before flick in % of frame height (0-100)
  added?: boolean // marked by hand instead of detected
  detected?: { x: number; y: number; outcome: Outcome } // values before a manual fix
}

/** A flick measured from video always has path measurements. */
export interface DetectedEvent extends AimEvent {
  smoothness: number
  tracking: number
  corrections: number
  jitter: number
}

export interface Settings {
  dpi: number
  sensitivity: number
  width: number
  height: number
  polling: number
  color: Color
  mode: 'Deathmatch' | 'Competitive' | 'Practice range'
  quality: 'eco' | 'balanced' | 'full'
  ignore?: Area[]
}
/** A detector decision about a track, before any user corrections. */
export interface AuditEntry {
  start: number
  end: number
  time: number
  x: number
  y: number
  frames: number
  accepted: boolean
  reason: string
  signature?: string
  feedback?: AimEvent['feedback']
}
export interface Session extends Settings {
  audit?: AuditEntry[]
  omittedTracks?: number
  id: string
  name: string
  date: number // Unix ms, when the analysis was saved
  warmup?: number // Self-reported for this clip, from 1 (cold) to 10 (fully warmed up).
  warmupMinutes?: number
  playedMinutes?: number
  map?: string
  agent?: string
  agentKey?: string
  mapKey?: string
  skippedSeconds?: number
  sourceFps?: number
  sourceWidth?: number
  sourceHeight?: number
  recorded?: number // Unix ms, when the video file was last written
  updated?: number // Unix ms, last change. Decides which copy wins when syncing.
  duration: number // seconds
  timeOrigin?: number // Add to session-relative event and trace times for media playback.
  events: AimEvent[]
  encounters?: Encounter[]
  shotCues?: number[]
  detector?: string
  demo?: boolean
  reviewOnly?: boolean
}

// Per-frame target estimate used for visual verification during replay.
// Position is normalized to the video frame and radius is in frame widths.
export interface HeadSample {
  // Present after a detection gap. True only if the outline stayed visible.
  outlineVisible?: boolean
  time: number
  x: number
  y: number
  radius: number
}

/** A guided comparison of two sensitivities on otherwise identical settings. */
export interface Trial {
  created: number
  first: number // sensitivity already in use
  second: number // sensitivity to compare
  include: string[] // sessions recorded before the test that still count
  settings: Settings
}
