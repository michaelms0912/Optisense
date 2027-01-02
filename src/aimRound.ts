import { flickDirection, flickStart } from './fixes'
import type { AimEvent, Session } from './types'

export type Point = { x: number; y: number }
export type Rep = Point & { event: AimEvent; radius: number }
export type Target = Point & { radius: number }
export const outcomes = {
  hit: 'On target',
  over: 'Past target',
  under: 'Stopped short',
  side: 'Off line',
}
export type Result = keyof typeof outcomes
export type Attempt = {
  rep: Rep
  target: Target
  click: Point
  result: Result
  ms: number
  width: number
  height: number
  pointer: string
}

// Keep the source event so each exercise can take the player back to its replay.
// Distances and radii use frame widths. Never infer a start from a landing.
export function practiceAngles(clip: Session): Rep[] {
  const usable: Rep[] = []
  for (const event of clip.events) {
    if (event.ignored || (event.feedback && event.feedback !== 'enemy')) continue
    const start = flickStart(event)
    if (!start) continue
    const x = start.x - 0.5
    const y = ((start.y - 0.5) * clip.height) / clip.width
    const radius = start.radius
    if (!(radius > 0 && Math.hypot(x, y) > radius) || !Number.isFinite(x + y)) continue
    usable.push({ event, x, y, radius })
  }
  return usable
}

export function practiceReps(angles: Rep[], focus = '') {
  const usable = focus ? angles.filter((r) => flickDirection(r.x, r.y) === focus) : angles
  if (!usable.length) return []
  // Prefer missed stops. Spread the selection through the clip, rather than
  // repeating the opening fight. With little footage vary reach on repeat visits.
  const misses = usable.filter((r) => r.event.outcome !== 'accurate')
  const pool = misses.length ? misses : usable
  // Sampling every nth event alone could lose all leftward stops in
  // alternating drills. Space samples through directions, then mix the order.
  const ordered =
    pool.length <= 10 ? pool : [...pool].sort((a, b) => Math.atan2(a.y, a.x) - Math.atan2(b.y, b.x))
  const reps: Rep[] = []
  const reach = [1, 0.72, 1.32, 0.87, 1.16]
  for (let i = 0; i < 10; i++) {
    const slot = (i * 3) % 10
    const index = pool.length <= 10 ? i % pool.length : Math.floor(((slot + 0.5) * pool.length) / 10)
    const rep = ordered[index]
    const factor = reach[Math.floor(i / pool.length) % reach.length]
    reps.push({ ...rep, x: rep.x * factor, y: rep.y * factor })
  }
  return reps
}

// Magnify short gaps and leave space for a miss on every side. Scale both axes
// together so a diagonal from a wide recording stays diagonal on a narrow phone.
export function targetFor(rep: Rep, width: number, height: number, touch: boolean): Target {
  const scale = Math.min(width, (height * 16) / 9)
  const radius = Math.min(Math.max(touch ? 20 : 11, rep.radius * scale * 1.6), 24)
  const gap = Math.hypot(rep.x, rep.y)
  const ux = rep.x / gap
  const uy = rep.y / gap
  const margin = radius + 20
  const reach = Math.min((width / 2 - margin) / Math.abs(ux), (height / 2 - margin) / Math.abs(uy))
  // A hard minimum would collapse different short flicks to the same spot.
  // Ease the travel between a clear center mark and the available edge.
  const near = Math.min(32 + radius, reach * 0.8)
  const distance = near + ((reach - near) * gap) / (gap + 0.16)
  return { x: width / 2 + distance * ux, y: height / 2 + distance * uy, radius }
}

export function scoreClick(rep: Rep, target: Target, click: Point): Result {
  const x = click.x - target.x
  const y = click.y - target.y
  if (Math.hypot(x, y) <= target.radius) return 'hit'
  const along = x * rep.x + y * rep.y
  const across = x * rep.y - y * rep.x
  if (Math.abs(across) > Math.abs(along)) return 'side'
  return along > 0 ? 'over' : 'under'
}

export function roundStats(attempts: Attempt[]) {
  const times = attempts.map((a) => a.ms).sort((a, b) => a - b)
  const mid = Math.floor(times.length / 2)
  const median = times.length
    ? Math.round((times[mid] + times[Math.floor((times.length - 1) / 2)]) / 2)
    : null
  const misses = attempts.filter((a) => a.result !== 'hit')
  return { hits: attempts.length - misses.length, median, misses }
}

export function roundCue(attempts: Attempt[]) {
  const { misses } = roundStats(attempts)
  if (!misses.length)
    return attempts.length === 10
      ? 'Every stop landed. Repeat at a slightly quicker pace and check your accuracy.'
      : 'You hit every retry. Repeat the full round to check your consistency.'
  const cues = {
    over: 'Start slowing down a little earlier.',
    under: 'Carry the motion through to the center before you click.',
    side: 'Move straight from the center mark to the target. Slow down through the last part.',
  }
  // Give a directional cue only when the same mistake actually repeated.
  const patterns = new Map<string, number>()
  for (const { rep, result } of misses) {
    if (result === 'hit') continue
    const direction = flickDirection(rep.x, rep.y)
    const label =
      result === 'over' ? 'went past' : result === 'under' ? 'stopped short' : 'drifted off line'
    const key =
      direction + 'ward flicks ' + label + (result === 'over' ? ' the target' : '') + '. ' + cues[result]
    patterns.set(key, (patterns.get(key) ?? 0) + 1)
  }
  const [pattern, count] = [...patterns].sort((a, b) => b[1] - a[1])[0]
  if (count >= 2) return count + ' ' + pattern
  return 'Retry the missed targets at a comfortable pace. Aim for the center before speeding up.'
}

// Retry subsets, pointer changes and resizes make raw score comparisons misleading.
export function comparableRounds(previous: Attempt[], current: Attempt[]) {
  const setup = previous[0]
  return (
    previous.length === 10 &&
    current.length === 10 &&
    current.every((a, i) => a.rep === previous[i].rep) &&
    [...previous, ...current].every(
      (a) => a.width === setup.width && a.height === setup.height && a.pointer === setup.pointer,
    )
  )
}
