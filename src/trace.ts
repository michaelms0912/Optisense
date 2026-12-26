import type { AimEvent, HeadSample, ReviewTarget } from './types'

// Container and video clocks can round a frame timestamp differently.
const EPSILON = 1e-9
const SAME_FRAME = 0.001 + EPSILON
const MAX_INTERPOLATION = 0.075 + EPSILON

/** Look up the head estimate for the *displayed* video frame. */
export function estimateHead(
  event: ReviewTarget,
  time: number,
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
  for (const sample of trace) {
    if (Math.abs(sample.time - time) <= SAME_FRAME) return { ...sample, interpolated: false }
    if (sample.time > time) {
      if (!prior || sample.time - prior.time > MAX_INTERPOLATION) return
      const f = (time - prior.time) / (sample.time - prior.time)
      return {
        time,
        x: prior.x + f * (sample.x - prior.x),
        y: prior.y + f * (sample.y - prior.y),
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
  const start = event.time - 0.6 - EPSILON
  const end = event.time + 0.45 + EPSILON
  for (let i = direction === 1 ? 0 : trace.length - 1; i >= 0 && i < trace.length; i += direction) {
    const t = trace[i].time
    if (t >= start && t <= end && (t - current) * direction > SAME_FRAME) return t
  }
}
