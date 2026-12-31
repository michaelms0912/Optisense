import { flickStart, reaches } from './fixes'
import { estimateHead } from './trace'
import {
  shotTypes,
  type AimEvent,
  type Duel,
  type HeadSample,
  type ReviewTarget,
  type Shot,
} from './types'

export const FAST_KILL_MS = 250
export const MAX_SHOTS = 128
export const SHOT_INTERVAL = 0.25 + 1e-9

/** Interpolate between successive observations, including for even-sized samples. */
function percentile(values: number[], fraction: number) {
  if (!values.length) return null
  const rank = fraction * (values.length - 1)
  const lower = Math.floor(rank)
  return values[lower] + (rank - lower) * (values[Math.ceil(rank)] - values[lower])
}

export function reactionTime(event: ReviewTarget) {
  const { appeared, responded } = event.duel ?? {}
  if (appeared !== undefined && responded !== undefined && responded >= appeared)
    return Math.round((responded - appeared) * 1000)
  return 'reactionMs' in event ? event.reactionMs : null
}

export function reactions(events: ReviewTarget[], engagement?: Duel['engagement']) {
  const values = events
    .filter((e) => !e.ignored && (!engagement || e.duel?.engagement === engagement))
    .map(reactionTime)
    .filter((n): n is number => n !== null && Number.isFinite(n) && n >= 0)
    .sort((a, b) => a - b)
  return { count: values.length, median: percentile(values, 0.5), p90: percentile(values, 0.9) }
}

export function ttk(duel?: Duel) {
  const first = duel?.shots?.[0]
  if (duel?.end?.kind !== 'Kill' || first?.kind !== 'First bullet') return
  const seconds = duel.end.time - first.time
  if (seconds >= 0) return Math.round(1000 * seconds)
}

export function shotError(duel: Duel, shot: Shot) {
  const shots = duel.shots ?? []
  if (shots.length >= MAX_SHOTS) return 'This duel already has ' + MAX_SHOTS + ' shots.'
  if (shots.some((s) => Math.abs(shot.time - s.time) < 0.001))
    return 'That frame already has a shot. Remove it before marking it again.'
  if (shot.kind === 'First bullet' && shots.length) return 'This duel already has a first shot.'
  if (shot.kind !== 'First bullet' && (!shots.length || shot.time < shots[0].time))
    return 'Choose a frame after the first bullet.'
  if (duel.end && shot.time > duel.end.time) return 'Choose a frame at or before the result.'
}

const errorRadius = (head: HeadSample, aspect: number) =>
  Math.hypot(head.x - 0.5, (head.y - 0.5) / aspect) / head.radius

// Once a transfer is marked, the original track can no longer supply a
// head on subsequent frames. Hand-placed rings can still be used.
export function originalTargetUntil(event: ReviewTarget) {
  const transfer = event.duel?.shots?.find((s) => s.kind === 'Transfer')
  return Math.min((transfer?.time ?? Infinity) - 0.001, (event.duel?.end?.time ?? Infinity) + 0.001)
}

/** Only score shots with a head on that frame. A timestamp alone can still establish TTK. */
export function shotHead(event: ReviewTarget, time: number) {
  const until = originalTargetUntil(event)
  if (time > until) return
  const head = estimateHead(event, time)
  if (!head || head.time > until || head.radius <= 0 || (event.added && head.interpolated)) return
  // An earlier shot can fall between the original target and the next one.
  // Both ends of the interpolation must be from this target.
  if (
    head.interpolated &&
    Number.isFinite(until) &&
    !event.trace?.some((p) => p.time > time && p.time <= until)
  )
    return
  return head
}

export function markedHead(event: ReviewTarget, shot: Shot) {
  // A transfer has a new target. The original track is no longer evidence.
  return shot.head ?? (shot.kind === 'Transfer' ? undefined : shotHead(event, shot.time))
}

/** Group consecutive ammo drops for a separate, provisional breakdown.
 * Events and cues are in clip order. Use the nearest track that actually
 * covers the first shot. Never score one run against two different targets. */
export function estimatedShots(events: ReviewTarget[], cues: number[]) {
  // Retain the original target so every estimated sequence can jump back
  // to the correct duel, even if two tracks share a landing timestamp.
  const estimates: (ReviewTarget & { target: ReviewTarget; duel: { shots: Shot[] } })[] = []
  let start = 0
  for (let i = 0; i < cues.length;) {
    const first = cues[i]
    let end = i + 1
    while (end < cues.length && cues[end] - cues[end - 1] <= SHOT_INTERVAL) end++
    while (start < events.length && events[start].time < first - 0.35) start++
    let best: ReviewTarget | undefined
    for (let k = start; k < events.length && events[k].time <= first + 0.35; k++) {
      const event = events[k]
      if (event.ignored || event.added || !shotHead(event, first)) continue
      if (!best || Math.abs(event.time - first) < Math.abs(best.time - first)) best = event
    }
    if (best) {
      const until = originalTargetUntil(best)
      const times = cues.slice(i, end).filter((t) => t <= until)
      const shots = times.map((time, j): Shot => ({
        time,
        kind: j === 0 ? 'First bullet' : times.length >= 4 ? 'Spray' : 'Burst',
      }))
      estimates.push({ ...best, target: best, duel: { shots } })
    }
    i = end
  }
  return estimates
}

export function shotStats(events: (ReviewTarget & { target?: ReviewTarget })[], aspect: number) {
  const groups = shotTypes.map((kind) => ({
    kind,
    marked: 0,
    measured: 0,
    aligned: 0,
    heights: [] as number[],
  }))
  for (const event of events) {
    if (event.ignored) continue
    for (const shot of event.duel?.shots ?? []) {
      const group = groups[shotTypes.indexOf(shot.kind)]
      group.marked++
      // Estimated rows carry provisional shot times but the original duel owns the track boundaries.
      const head = markedHead(event.target ?? event, shot)
      if (!head || head.radius <= 0) continue
      group.measured++
      if (errorRadius(head, aspect) <= 1 + 1e-9) group.aligned++
      group.heights.push((head.y - 0.5) / (aspect * head.radius))
    }
  }
  return groups.map(({ heights, ...group }) => ({
    ...group,
    accuracy: group.measured ? Math.round((100 * group.aligned) / group.measured) : null,
    height: percentile(
      heights.sort((a, b) => a - b),
      0.5,
    ),
  }))
}

// Look for a new outward excursion after landing. Require another nearby
// observation to back up the peak, and never bridge a break in tracking.
export function driftSpike(event: ReviewTarget, aspect: number) {
  if (event.ignored || event.added) return
  // Both the peak and its confirming frame have to belong to this target.
  const until = Math.min(event.time + 0.35 + 1e-9, originalTargetUntil(event))
  let last: HeadSample | undefined
  let best: { time: number; rise: number } | undefined
  let low = Infinity
  let previous = 0
  for (const sample of event.trace ?? []) {
    if (sample.time < event.time - 0.001) continue
    if (sample.time > until || sample.radius <= 0) break
    if (!last && Math.abs(sample.time - event.time) > 0.001) break
    if (
      last &&
      (sample.time - last.time > 0.075 + 1e-9 || Math.abs(Math.log(sample.radius / last.radius)) > 0.35)
    )
      break
    const error = errorRadius(sample, aspect)
    low = Math.min(low, error)
    const rise = error - low
    if (last && Math.min(rise, previous) >= 1 && Math.max(rise, previous) > (best?.rise ?? 1.5)) {
      best = rise >= previous ? { time: sample.time, rise } : { time: last.time, rise: previous }
    }
    last = sample
    previous = rise
  }
  return best
}

export const angleNames = ['Wide left', 'Left', 'Center', 'Right', 'Wide right']
export const heightNames = ['High 3+', 'High 1–3', 'Head level', 'Low 1–3', 'Low 3+']

export function startHead(event: ReviewTarget) {
  return 'flickMs' in event ? flickStart(event) : event.trace[0]
}

/** Rows are signed aim height in head radii. Columns are where the target
 * started on screen. Compare travel only against flicks of similar reach. */
export function angleMap(events: ReviewTarget[], aspect: number, terrain?: Duel['terrain']) {
  const samples: { event: ReviewTarget; row: number; column: number; reach: number }[] = []
  const times = reaches.map((): number[] => [])
  for (const event of events) {
    if (event.ignored) continue
    const head = startHead(event)
    if (!head || !head.radius) continue
    const distance = Math.hypot(head.x - 0.5, (head.y - 0.5) / aspect)
    const reach = reaches.findIndex((r) => distance < r.max)
    if ('flickMs' in event) times[reach].push(event.flickMs)
    if (terrain && event.duel?.terrain !== terrain) continue
    const height = (head.y - 0.5) / (aspect * head.radius)
    const row = height >= 3 ? 0 : height > 1 ? 1 : height >= -1 ? 2 : height > -3 ? 3 : 4
    const column = head.x <= 0.3 ? 0 : head.x < 0.45 ? 1 : head.x <= 0.55 ? 2 : head.x < 0.7 ? 3 : 4
    samples.push({ event, row, column, reach })
  }
  const cells = heightNames.map(() => angleNames.map((): ReviewTarget[] => []))
  const slow = angleNames.map((): AimEvent[] => [])
  const baseline = times.map((values) =>
    values.length >= 5
      ? percentile(
          values.sort((a, b) => a - b),
          0.5,
        )
      : null,
  )
  for (const { event, row, column, reach } of samples) {
    cells[row][column].push(event)
    if (!('flickMs' in event)) continue
    const normal = baseline[reach]
    if (normal !== null && event.flickMs >= normal + Math.max(35, normal * 0.25))
      slow[column].push(event)
  }
  const blindSpots = slow.flatMap((group, column) =>
    group.length >= 2 ? [{ column, events: group }] : [],
  )
  return { cells, count: samples.length, blindSpots }
}
