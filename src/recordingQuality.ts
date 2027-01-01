import type { Color } from './types'
import type { PreviewFrame } from './video'

// Look for short, steep edges away from the HUD. A flat wall supplies no
// evidence about blur, even if its high-frequency energy is close to zero.
function detail({ width, height, pixels }: PreviewFrame) {
  const luma = (i: number) => (pixels[i] + 2 * pixels[i + 1] + pixels[i + 2]) / 4
  let edges = 0
  let sharp = 0
  function check(i: number, step: number) {
    const a = luma(i)
    const e = luma(i + 4 * step)
    const contrast = Math.abs(a - e)
    if (contrast < 36) return
    edges++
    const b = luma(i + step)
    const c = luma(i + 2 * step)
    const d = luma(i + 3 * step)
    const peak = Math.max(Math.abs(a - b), Math.abs(b - c), Math.abs(c - d), Math.abs(d - e))
    if (peak >= contrast * 0.5) sharp++
  }
  for (let y = Math.floor(height * 0.18); y < height * 0.78 - 4; y += 6) {
    for (let x = Math.floor(width * 0.14); x < width * 0.86 - 4; x += 6) {
      const i = 4 * (y * width + x)
      check(i, 4)
      check(i, width * 4)
    }
  }
  return edges < 16 ? 'sparse' : sharp < 0.25 * edges ? 'soft' : 'sharp'
}

// A bright digit and reserve icon suggest the HUD is visible. Leave actual
// digit and shot recognition to the sequential decoder during analysis.
function ammoContrast({ pixels, width, height }: PreviewFrame) {
  if (width !== 640 || height !== 360) return
  const light = (x: number, y: number) => {
    const i = 4 * (y * width + x)
    return Math.min(pixels[i], pixels[i + 1], pixels[i + 2])
  }
  let strokes = 0,
    icon = 0
  for (let y = 337; y < 347; y++) {
    for (let x = 473; x < 482; x++) if (light(x, y) > 155) strokes++
    if (y < 339 || y > 344) continue
    const side = Math.max(light(484, y), light(493, y))
    for (let x = 485; x < 493; x++) icon += light(x, y) - side
  }
  return strokes >= 12 && strokes <= 70 && icon / 48 > 26
}

type Mark = Color | 'other'

// A fixed, compact mark at screen center should contrast with at least three
// diagonal neighbors. Ignore isolated flashes and large areas of scenery.
function centerMark(frames: PreviewFrame[]) {
  if (frames.length < 4 || frames.some((f) => f.width < 20 || f.height < 20)) return
  const totals: Record<Mark, number> = { red: 0, yellow: 0, purple: 0, other: 0 }
  for (let y = -3; y < 3; y++) {
    for (let x = -3; x < 3; x++) {
      const counts: Record<Mark, number> = { red: 0, yellow: 0, purple: 0, other: 0 }
      for (const { pixels, width, height } of frames) {
        const i = ((Math.floor(height / 2) + y) * width + Math.floor(width / 2) + x) * 4
        const r = pixels[i],
          g = pixels[i + 1],
          b = pixels[i + 2]
        let contrast = 0
        for (let dy = -6; dy <= 6; dy += 12) {
          for (let dx = -6; dx <= 6; dx += 12) {
            const j = i + 4 * (dx + dy * width)
            if (
              Math.max(
                Math.abs(pixels[j] - r),
                Math.abs(pixels[j + 1] - g),
                Math.abs(pixels[j + 2] - b),
              ) >= 64
            )
              contrast++
          }
        }
        if (contrast < 3) continue
        if (r >= 145 && r - g >= 55 && r - b >= 45 && Math.abs(g - b) < 85) counts.red++
        else if (Math.min(r, g) >= 115 && Math.min(r, g) - b >= 48 && Math.abs(r - g) < 60)
          counts.yellow++
        else if (r >= 110 && b >= 150 && r - g > 38 && b - g > 55) counts.purple++
        else counts.other++
      }
      for (const color of Object.keys(counts) as Mark[]) {
        if (counts[color] >= frames.length * 0.65) totals[color]++
      }
    }
  }
  const n = Object.values(totals).reduce((a, b) => a + b, 0)
  if (!n || n > 22) return
  return (Object.keys(totals) as Mark[]).filter((color) => totals[color])
}

/** Reuse the small, widely spaced preview frames. Their timestamps are
 * intentionally nonadjacent, so infer timing only from the frame durations. */
export function recordingQuality(frames: PreviewFrame[]) {
  const durations = frames
    .flatMap(({ sourceFps }) =>
      sourceFps && sourceFps > 0 && Number.isFinite(sourceFps) ? [1000 / sourceFps] : [],
    )
    .sort((a, b) => a - b)
  const median = durations[Math.floor((durations.length - 1) / 2)]
  const irregular =
    durations.length >= 4 && durations.some((ms) => Math.abs(ms - median) > Math.max(4, median * 0.25))
  const edges = frames.map(detail)
  const sharp = edges.filter((s) => s === 'sharp').length
  const soft = edges.filter((s) => s === 'soft').length
  const ammo = frames.map(ammoContrast)
  return {
    irregular,
    fps: median ? Math.round(1000 / median) : undefined,
    measured: durations.length,
    shortest: durations[0],
    longest: durations.at(-1),
    detail: sharp + soft <= frames.length / 2 ? 'sparse' : soft > sharp ? 'soft' : 'sharp',
    crosshair: centerMark(frames),
    hud: ammo.some((seen) => seen === undefined) ? undefined : ammo.filter(Boolean).length,
  }
}

// Samples are widely spaced. Count distinct frames, not the number of rings.
// Repeated detections at a fixed position may be HUD or scenery. Require
// displacement in separate samples before changing the player's default.
export function reliableOutline(
  heads: readonly (readonly { x: number; y: number; radius: number; t: number }[])[],
  rivalHits: number,
) {
  const single = heads.flatMap((list) => (list.length === 1 ? list : []))
  if (single.length < Math.max(4, 3 * rivalHits)) return false
  // One stray detection alongside a repeated static mark is not enough.
  const apart = (a: (typeof single)[number], b: (typeof single)[number]) =>
    Math.abs(a.t - b.t) >= 0.15 && Math.hypot(a.x - b.x, a.y - b.y) > Math.max(6, a.radius + b.radius)
  return single.filter((a) => single.filter((b) => apart(a, b)).length >= 2).length >= 2
}
