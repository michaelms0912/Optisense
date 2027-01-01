import type { AimEvent, HeadSample, ReviewTarget } from './types'

// Container and video clocks can round a frame timestamp differently.
const EPSILON = 1e-9
const SAME_FRAME = 0.001 + EPSILON
const MAX_INTERPOLATION = 0.075 + EPSILON

/** Check the segment ending at index. Keep real samples on either side
 * of a break, but never draw motion or infer a shot across it. */
export function continuousSegment(trace: HeadSample[], index: number) {
  const a = trace[index - 1]
  const b = trace[index]
  // Prefer evidence from the intervening frames over a timing heuristic.
  // Neither can override the size, distance or time limits.
  if (b.outlineVisible !== undefined) return b.outlineVisible && sameTarget(a, b)
  // A short occlusion can fit inside 75 ms. Check both neighbouring intervals
  // to distinguish a skipped detection from a consistently slower scan.
  if (index >= 2 && index + 1 < trace.length) {
    const cadence = Math.max(a.time - trace[index - 2].time, trace[index + 1].time - b.time)
    if (b.time - a.time > 1.7 * cadence + SAME_FRAME) return false
  }

  return sameTarget(a, b)
}

/** The sensitivity simulation compares measured endpoints only. A missing
 * intermediate frame need not invalidate the endpoints of a short sweep. */
export function sameTarget(a: HeadSample, b: HeadSample) {
  const dt = b.time - a.time
  if (!(dt > 0 && dt <= MAX_INTERPOLATION && a.radius > 0 && b.radius > 0)) return false

  // Mirror the tracker's size and travel guards in normalized coordinates.
  // Use the larger (horizontal) screen extent for a conservative distance.
  const size = Math.abs(Math.log(a.radius / b.radius))
  const distance = Math.hypot(b.x - a.x, (b.y - a.y) * 0.5)
  const travel = Math.max(3.125 * dt, Math.min(0.15, 5 * dt))
  return (
    size <= 0.48 &&
    distance <= travel + a.radius &&
    (size <= 0.32 || distance <= 3 * Math.max(a.radius, b.radius))
  )
}

// Monotone cubic interpolation (weighted harmonic slopes). Fast flicks
// slow down near the landing. Use that timing only when both neighbouring
// intervals are trustworthy. At a reversal the tangent must be horizontal.
function tangent(a: number, b: number, left: number, right: number) {
  if (a * b <= 0) return 0
  const w1 = 2 * right + left
  const w2 = right + 2 * left
  return (w1 + w2) / (w1 / a + w2 / b)
}

function position(trace: HeadSample[], i: number, f: number, axis: 'x' | 'y', smooth: boolean) {
  const a = trace[i - 1],
    b = trace[i]
  const delta = b[axis] - a[axis]
  const linear = a[axis] + f * delta
  if (!smooth || !delta) return linear
  const p = trace[i - 2],
    q = trace[i + 1]
  const left = a.time - p.time,
    dt = b.time - a.time,
    right = q.time - b.time
  const v = delta / dt
  const start = tangent((a[axis] - p[axis]) / left, v, left, dt)
  const end = tangent(v, (q[axis] - b[axis]) / right, dt, right)
  return linear + f * (1 - f) * dt * ((1 - f) * (start - v) - f * (end - v))
}

/** Look up the head estimate for the *displayed* video frame. */
export function estimateHead(
  event: ReviewTarget,
  time: number,
  until = Infinity,
): (HeadSample & { interpolated: boolean }) | undefined {
  if (!Number.isFinite(time)) return
  const trace = event.trace
  if (!trace?.length) {
    // v0.1 stored only the signed distance from the head to the crosshair.
    if (Math.abs(event.time - time) <= SAME_FRAME) {
      return {
        time: event.time,
        x: 0.5 - event.x,
        y: 0.5 - event.y,
        radius: 0.009,
        interpolated: false,
      }
    }
    return
  }

  // The trace has at most 64 entries. Never carry an old detection over
  // missing footage or interpolate across a long break in the track.
  let prior: HeadSample | undefined
  for (let i = 0; i < trace.length; i++) {
    const sample = trace[i]
    if (Math.abs(sample.time - time) <= SAME_FRAME) return { ...sample, interpolated: false }
    if (sample.time > time) {
      if (!prior || !continuousSegment(trace, i)) return
      if (sample.time > until) return
      const f = (time - prior.time) / (sample.time - prior.time)
      const smooth =
        i >= 2 &&
        i + 1 < trace.length &&
        trace[i + 1].time <= until &&
        continuousSegment(trace, i - 1) &&
        continuousSegment(trace, i + 1)
      return {
        time,
        x: position(trace, i, f, 'x', smooth),
        y: position(trace, i, f, 'y', smooth),
        radius: prior.radius + f * (sample.radius - prior.radius),
        interpolated: true,
      }
    }
    prior = sample
  }
}

/** Step to a measured detection in the replay window, never an interpolated frame. */
export function stepTime(event: AimEvent, current: number, direction: 1 | -1): number | undefined {
  const trace = event.trace
  if (!trace || !Number.isFinite(current)) return
  const start =
    Math.min(event.time - 0.6, event.added ? (trace[0]?.time ?? event.time) : event.time) - EPSILON
  const end = event.time + 0.45 + EPSILON
  for (let i = direction === 1 ? 0 : trace.length - 1; i >= 0 && i < trace.length; i += direction) {
    const t = trace[i].time
    if (t >= start && t <= end && (t - current) * direction > SAME_FRAME) return t
  }
}
