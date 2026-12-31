import type { Settings } from './types'

export interface Workload {
  frameMiB: number
  hardware: boolean
  gpu: boolean
}
export function bufferEstimate(w: number, h: number, smallHeight: number, gpu: boolean) {
  // Budget for four 8-bit 4:2:0 decode surfaces and small RGBA readback,
  // canvas, detector scratch and (optionally) the classifier texture.
  return Math.ceil((w * h * 6 + 640 * smallHeight * (gpu ? 17 : 12)) / 1048576)
}
export function restTime(
  quality: Settings['quality'],
  elapsed: number,
  mediaMs: number,
  threads: number,
) {
  if (quality === 'eco') {
    const pace = Math.min(50, mediaMs) - elapsed
    if (elapsed < 20 && pace < 8) return
    // Expensive decode batches need longer idle periods too, especially on
    // slower machines. This changes wall time, never the sampled frames.
    return Math.max(Math.min(elapsed * 2, 120), pace)
  }
  // Keep spare time between batches on small CPUs and on unusually slow
  // frames. Always preserve the requested analysis cadence.
  if (elapsed < 40) return
  const delay = threads <= 4 ? elapsed * 0.25 : elapsed > 65 ? elapsed * 0.15 : 0
  return Math.min(32, Math.round(delay))
}

/** Estimate from actual video time processed. Ignore pauses, decoder restarts
 * and initialization, then smooth brief changes in scene complexity. */
export function scanTimer() {
  let last: { now: number; time: number } | undefined
  let elapsed = 0
  let processed = 0
  let pace: number | undefined

  function interrupt() {
    last = undefined
  }
  return {
    interrupt,
    update(time: number, duration: number, now = performance.now()) {
      if (last && time < last.time) {
        elapsed = processed = 0
        pace = undefined
      } else if (last) {
        elapsed += (now - last.now) / 1000
        processed += time - last.time
      }
      last = { now, time }
      if (elapsed >= 1 && processed > 0) {
        const sample = elapsed / processed
        pace = pace === undefined ? sample : 0.8 * pace + 0.2 * sample
        elapsed = processed = 0
      }
      if (pace !== undefined) return Math.ceil(Math.max(0, duration - time) * pace)
    },
  }
}

export function timeLeft(seconds: number) {
  if (seconds < 5) return 'Under 5 seconds'
  if (seconds < 60) return 'About ' + Math.ceil(seconds / 5) * 5 + ' seconds'
  if (seconds < 90) return 'About a minute'
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return 'About ' + minutes + ' minutes'
  return 'About ' + Math.floor(minutes / 60) + ' h ' + (minutes % 60) + ' min'
}
