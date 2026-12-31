import { type estimatedShots, SHOT_INTERVAL, shotHead } from './duelLogic'
import type { HeadSample, ReviewTarget, Shot } from './types'

export interface Spray {
  event: ReviewTarget
  shots: Shot[]
  transferred: boolean
}

export const MIN_SPRAY = 4

// Never pool ammo estimates and hand marks. A transfer changes the reference
// head even when the time between shots is short.
export function spraySets(events: ReviewTarget[], estimates: ReturnType<typeof estimatedShots>) {
  const marks: Spray[] = []
  const automatic: Spray[] = []
  function collect(event: ReviewTarget, shots: Shot[], dest: Spray[]) {
    if (event.ignored || shots.length < MIN_SPRAY) return
    let first = 0
    let transferred = shots[0].kind === 'Transfer'
    for (let i = 1; i <= shots.length; i++) {
      const gap = i < shots.length ? shots[i].time - shots[i - 1].time : Infinity
      if (gap >= 0.04 - 1e-9 && gap <= SHOT_INTERVAL && shots[i].kind !== 'Transfer') continue
      if (i - first >= MIN_SPRAY) dest.push({ event, shots: shots.slice(first, i), transferred })
      first = i
      if (shots[i]?.kind === 'Transfer') transferred = true
    }
  }
  for (const e of events) if (e.duel?.shots) collect(e, e.duel.shots, marks)
  for (const { target, duel } of estimates) {
    collect(target, duel.shots, automatic)
  }
  marks.sort((a, b) => a.shots[0].time - b.shots[0].time)
  return { estimates: automatic, marks }
}

type Axis = 'x' | 'y'
export type SprayPoint = {
  index: number
  x: number // right, in head radii
  y: number // high, in head radii
  aligned: boolean
  source: 'Marked' | 'Tracked' | 'Interpolated'
}

// Two exact shot timestamps can still straddle lost tracking. Check intervening
// observations as well. Manual head placements carry their own evidence.
function linked(
  event: ReviewTarget,
  a: Shot,
  b: Shot,
  first: HeadSample,
  last: HeadSample,
  aspect: number,
) {
  const stableSize = (p: HeadSample, q: HeadSample) => Math.abs(Math.log(p.radius / q.radius)) <= 0.4
  if (!stableSize(first, last)) return false
  if (a.head || b.head) return true
  const follows = (p: HeadSample, q: HeadSample) =>
    q.outlineVisible !== false &&
    q.time > p.time &&
    q.time - p.time <= 0.075 + 1e-9 &&
    stableSize(p, q) &&
    Math.hypot(q.x - p.x, (q.y - p.y) / aspect) <= Math.max(10 / 640, 3 * p.radius)
  let previous = first
  for (const sample of event.trace ?? []) {
    if (sample.time <= a.time + 0.001) continue
    if (sample.time >= b.time - 0.001) break
    if (!follows(previous, sample)) return false
    previous = sample
  }
  return follows(previous, last)
}

function direction(axis: Axis, value: number) {
  return axis === 'x' ? (value > 0 ? 'right' : 'left') : value > 0 ? 'high' : 'low'
}

export function position(p: SprayPoint) {
  const parts = (['x', 'y'] as const)
    .filter((axis) => Math.abs(p[axis]) >= 0.05)
    .map((axis) => Math.abs(p[axis]).toFixed(1) + ' r ' + direction(axis, p[axis]))
  return parts.join(' · ') || 'Centered'
}

type Finding = {
  title: string
  detail: string
  tip: string
  focus: number
}

const pair = (p: SprayPoint) => p.index + 1 + '–' + (p.index + 2)
const verticalTip = (high: boolean) =>
  high
    ? 'If the target stayed level, try a little more downward correction or reset with a shorter burst.'
    : 'Pulling down can be intentional during recoil. If you also see low impacts, ease up on the downward pull.'
const lateralTip = 'Check for a strafe or a target switch before changing your sideways correction.'

// Require two consecutive off-center shots on each side of the same axis.
// A one-frame jump, a miss from the start or a brief dip is not a reversal.
function diagnose(points: SprayPoint[]): Finding {
  const first = points[0]
  const last = points.at(-1)
  if (points.length < MIN_SPRAY || !last) {
    const travel =
      first && last && first !== last
        ? 'Shot ' +
          (first.index + 1) +
          ' was ' +
          position(first).toLowerCase() +
          '. Shot ' +
          (last.index + 1) +
          ' was ' +
          position(last).toLowerCase() +
          '. '
        : ''
    return {
      title: 'Too little tracking',
      detail: travel + 'A control check needs four consecutive shots with a reliable head position.',
      tip: 'Pause on each shot and click the head to mark it. Leave a hidden target unmarked.',
      focus: last?.index ?? 0,
    }
  }
  const pairs = points.slice(0, -1).flatMap((p, i) => {
    const next = points[i + 1]
    return (['x', 'y'] as const).flatMap((axis) => {
      if (p[axis] * next[axis] <= 0) return []
      const strength = Math.min(Math.abs(p[axis]), Math.abs(next[axis]))
      return strength >= 1.1 ? [{ p, axis, value: p[axis], strength }] : []
    })
  })
  // Keep the most recent pair per axis. A crossing well off to one side
  // of the target isn't evidence of correcting through the head.
  const prior: Partial<Record<Axis, (typeof pairs)[number]>> = {}
  for (const current of pairs) {
    const { p, axis, value } = current
    const before = prior[axis]
    prior[axis] = current
    if (!before || before.value * value >= 0) continue
    const other = axis === 'x' ? 'y' : 'x'
    let near = false
    for (let i = before.p.index - first.index + 1; i < p.index - first.index; i++) {
      const a = points[i]
      const b = points[i + 1]
      if (a[axis] * b[axis] > 0 || a[axis] === b[axis]) continue
      const fraction = a[axis] / (a[axis] - b[axis])
      if (Math.abs(a[other] + fraction * (b[other] - a[other])) <= 1.5) {
        near = true
        break
      }
    }
    if (!near) continue
    const side = direction(axis, value)
    return {
      title: 'Possible overcorrection',
      detail:
        'Shots ' +
        pair(before.p) +
        ' were ' +
        direction(axis, before.value) +
        '. Your crosshair crossed to the opposite side and stayed ' +
        side +
        ' on shots ' +
        pair(p) +
        '.',
      tip:
        axis === 'y'
          ? verticalTip(value > 0)
          : 'Try a smaller correction as you approach the head. Check whether the target changed direction first.',
      focus: p.index,
    }
  }

  // Prefer the dominant sustained error at the end, not a single bad frame.
  const end = pairs
    .filter((a) => a.p.index === last.index - 1)
    .sort((a, b) => b.strength - a.strength)[0]
  if (end) {
    const { axis, value, p } = end
    const side = direction(axis, value)
    const started = Math.sign(first[axis]) === Math.sign(value) && Math.abs(first[axis]) > 1
    const moved = Math.sign(value) * (value - first[axis]) > 0.8
    return {
      title:
        !started && moved
          ? axis === 'x'
            ? 'Drifted ' + side
            : value > 0
              ? 'Aim climbed'
              : 'Aim dropped'
          : 'Finished ' + side,
      detail:
        (first.aligned
          ? 'The first shot in this stretch was inside the ring. '
          : started
            ? 'The first shot in this stretch was already ' + side + '. '
            : 'The crosshair started ' + position(first).toLowerCase() + '. ') +
        'Shots ' +
        pair(p) +
        ' were both at least ' +
        (Math.floor(end.strength * 10) / 10).toFixed(1) +
        ' head radii ' +
        side +
        '.',
      tip:
        started && !moved
          ? 'Check where you started aiming before adjusting your follow-up shots.'
          : axis === 'y'
            ? verticalTip(value > 0)
            : lateralTip,
      focus: p.index,
    }
  }
  if (points.every((p) => p.aligned))
    return {
      title: 'Held on the head',
      detail: 'The crosshair stayed inside the head ring on each shot in this stretch.',
      tip: 'Check the impact marks in the replay. Recoil can still move bullets above the crosshair.',
      focus: last.index,
    }
  const penultimate = points[points.length - 2]
  if (last.aligned && penultimate.aligned)
    return {
      title: 'Back on target',
      detail:
        'The crosshair was outside the ring earlier, then inside it on shots ' + pair(penultimate) + '.',
      tip: 'Review the return to center and check how soon you could repeat it.',
      focus: penultimate.index,
    }
  const peak = points.reduce((a, b) => (Math.hypot(a.x, a.y) > Math.hypot(b.x, b.y) ? a : b))
  return {
    title: 'No consistent direction',
    detail:
      'The largest offset in this stretch was on shot ' +
      (peak.index + 1) +
      ' (' +
      position(peak) +
      ').',
    tip: 'Check that frame for movement or a misplaced ring before making a correction.',
    focus: peak.index,
  }
}

export function readSpray(run: Spray, aspect: number) {
  const segments: SprayPoint[][] = []
  let previous: HeadSample | undefined
  let aligned = 0
  let measured = 0
  const points = run.shots.map((shot, index): SprayPoint | undefined => {
    // Old landing-only records have no measured radius. The replay marker's
    // fallback size is useful for viewing, but cannot measure a spray.
    const tracked =
      !shot.head && !run.transferred && run.event.trace?.length
        ? shotHead(run.event, shot.time)
        : undefined
    const head = shot.head ?? tracked
    if (
      !head ||
      !(head.radius > 0) ||
      !(aspect > 0) ||
      head.x < 0 ||
      head.x > 1 ||
      head.y < 0 ||
      head.y > 1
    ) {
      previous = undefined
      return
    }
    if (!previous || !linked(run.event, run.shots[index - 1], shot, previous, head, aspect))
      segments.push([])
    previous = head
    const x = (0.5 - head.x) / head.radius
    const y = (head.y - 0.5) / (head.radius * aspect)
    const inside = Math.hypot(x, y) <= 1 + 1e-9
    const point: SprayPoint = {
      x,
      y,
      index,
      aligned: inside,
      source: shot.head ? 'Marked' : tracked?.interpolated ? 'Interpolated' : 'Tracked',
    }
    measured++
    if (inside) aligned++
    segments.at(-1)!.push(point)
    return point
  })
  const best = segments.reduce<SprayPoint[]>((a, b) => (b.length > a.length ? b : a), [])
  return { points, segments, aligned, measured, best, finding: diagnose(best) }
}
