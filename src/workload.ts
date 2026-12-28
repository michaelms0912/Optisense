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
    return Math.max(Math.min(elapsed * 2, 60), pace)
  }
  // Keep spare time between batches on small CPUs and on unusually slow
  // frames. Always preserve the requested analysis cadence.
  if (elapsed < 40) return
  const delay = threads <= 4 ? elapsed * 0.25 : elapsed > 65 ? elapsed * 0.15 : 0
  return Math.min(32, Math.round(delay))
}
