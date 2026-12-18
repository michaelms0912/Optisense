export type Color = 'red' | 'yellow' | 'purple'
export interface AimEvent {
  time: number // seconds at first landing
  outcome: 'over' | 'under' | 'accurate'
  direction: 'left' | 'right'
  x: number // crosshair minus estimated head at landing, fraction of frame width
  y: number // fraction of frame height, positive down
  reactionMs: number | null
  flickMs: number
  smoothness: number // 0-100
  tracking: number // 0-100
  corrections: number
  jitter: number // 0-100, higher = shakier
  placement: number // abs vertical error before flick in % of frame height (0-100)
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
}
export interface Session extends Settings {
  id: string
  name: string
  date: number // Unix ms
  duration: number // seconds
  events: AimEvent[]
  demo?: boolean
}
