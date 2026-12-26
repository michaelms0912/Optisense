import type { AimEvent, HeadSample, ReviewTarget, Outcome, Session } from './types'

// Manual corrections. Positions are fractions of the frame, as in HeadSample.
// Aspect is frame width divided by height.

/** Two flicks closer together than this are the same movement. */
const MIN_SEPARATION = 0.1

const fromCenter = (head: { x: number; y: number }, aspect: number) => ({
  x: head.x - 0.5,
  y: (head.y - 0.5) / aspect,
})

/** Where the head was when the flick began, if the track recorded it. */
export function flickStart(event: AimEvent): HeadSample | undefined {
  const time = event.time - event.flickMs / 1000
  let best: HeadSample | undefined
  for (const sample of event.trace ?? []) {
    if (sample.time >= event.time) break
    if (!best || Math.abs(sample.time - time) < Math.abs(best.time - time)) best = sample
  }
  return best && Math.abs(best.time - time) <= 0.025 ? best : undefined
}

/** Distance to the target when the flick began, as a fraction of screen width. */
export function flickDistance(event: AimEvent, aspect: number): number | undefined {
  const start = flickStart(event)
  if (!start) return
  const p = fromCenter(start, aspect)
  return Math.hypot(p.x, p.y)
}

export function flickDirection(dx: number, dy: number): AimEvent['direction'] {
  if (Math.abs(dy) > Math.abs(dx)) return dy > 0 ? 'down' : 'up'
  return dx >= 0 ? 'right' : 'left'
}

/** Use the same rules as the detector: inside the head is accurate, past it is over. */
export function judge(
  head: { x: number; y: number; radius: number },
  start: { x: number; y: number } | undefined,
  direction: AimEvent['direction'],
  aspect: number,
): Outcome {
  const land = fromCenter(head, aspect)
  if (Math.hypot(land.x, land.y) <= head.radius) return 'accurate'
  const from = start
    ? fromCenter(start, aspect)
    : {
        x: Number(direction === 'right') - Number(direction === 'left'),
        y: Number(direction === 'down') - Number(direction === 'up'),
      }
  return land.x * from.x + land.y * from.y < 0 ? 'over' : 'under'
}

export function landingHead(event: ReviewTarget): HeadSample {
  const sample = event.trace?.find((p) => Math.abs(p.time - event.time) < 0.001)
  return { time: event.time, x: 0.5 - event.x, y: 0.5 - event.y, radius: sample?.radius ?? 0.009 }
}

const before = (e: AimEvent) => e.detected ?? { x: e.x, y: e.y, outcome: e.outcome }

function place(event: AimEvent, x: number, y: number): AimEvent {
  const trace = event.trace?.map((p) =>
    Math.abs(p.time - event.time) < 0.001 ? { ...p, x: 0.5 - x, y: 0.5 - y } : p,
  )
  return { ...event, x, y, ...(trace && { trace }) }
}

/** Put the landing on a corrected head position and score it again. */
export function moveLanding(event: AimEvent, head: { x: number; y: number }, aspect: number): AimEvent {
  const moved = place(event, 0.5 - head.x, 0.5 - head.y)
  const { radius } = landingHead(event)
  return {
    ...moved,
    outcome: judge({ ...head, radius }, flickStart(event), event.direction, aspect),
    detected: before(event),
  }
}

export function setOutcome(event: AimEvent, outcome: Outcome): AimEvent {
  return outcome === event.outcome ? event : { ...event, outcome, detected: before(event) }
}

/** Undo every manual change to a detected flick. */
export function resetFlick(event: AimEvent): AimEvent {
  if (!event.detected) return event
  const { detected, ...rest } = event
  return { ...place(rest, detected.x, detected.y), outcome: detected.outcome }
}

/** Describe a missed flick from two marked frames. */
export function markFlick(start: HeadSample, landing: HeadSample, aspect: number): AimEvent {
  const seconds = landing.time - start.time
  if (seconds < 0.03) throw new Error('The landing must come after the start.')
  if (seconds > 1)
    throw new Error('A flick lasts under one second. Move the start closer to the landing.')
  const distance = Math.hypot(...Object.values(fromCenter(start, aspect)))
  if (distance <= start.radius)
    throw new Error('The target is already under the crosshair at the start. Pick an earlier frame.')
  const direction = flickDirection(start.x - 0.5, (start.y - 0.5) / aspect)
  return {
    time: landing.time,
    outcome: judge(landing, start, direction, aspect),
    direction,
    x: 0.5 - landing.x,
    y: 0.5 - landing.y,
    reactionMs: null,
    flickMs: Math.round(seconds * 1000),
    smoothness: null,
    tracking: null,
    corrections: null,
    jitter: null,
    placement: Math.abs(start.y - 0.5) * 100,
    trace: [start, landing],
    added: true,
  }
}

export function addFlick(session: Session, event: AimEvent): Session {
  if (session.events.some((e) => Math.abs(e.time - event.time) < MIN_SEPARATION))
    throw new Error('There is already a flick at this moment. Select it in the list to fix it.')
  return { ...session, events: [...session.events, event].sort((a, b) => a.time - b.time) }
}

export const reaches = [
  { label: 'Short', hint: 'under 10% of screen width', max: 0.1 },
  { label: 'Medium', hint: '10 to 20%', max: 0.2 },
  { label: 'Wide', hint: 'over 20%', max: Infinity },
] as const

/** Group flicks by how far away the target was. Older analyses may lack the start. */
export function byDistance(session: Session) {
  const aspect = session.width / session.height
  const groups = reaches.map((reach) => ({ ...reach, events: [] as AimEvent[] }))
  let unknown = 0
  for (const event of session.events) {
    const distance = flickDistance(event, aspect)
    if (distance === undefined) unknown++
    else groups.find((g) => distance < g.max)!.events.push(event)
  }
  return { groups, unknown }
}
