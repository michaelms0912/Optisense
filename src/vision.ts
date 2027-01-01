import { flickDirection } from './fixes'
import { HeadSearch } from './headSearch'
import { PersonFilter } from './person'
import { OutlineCalibration } from './outlineCalibration'
import { bodyMatches, verifiedBody } from './bodyEvidence'
import type { Area, AuditEntry, Color, DetectedEvent, Encounter, HeadSample } from './types'

// Subtracting fractional frame timestamps can move an exact boundary by a
// few ulps, e.g. 0.55 - 0.2 > 0.35. One nanosecond is below decoder precision.
const TIME_EPSILON = 1e-9
export const MAX_TRACK_GAP = 0.12 + TIME_EPSILON
const FOLLOW_UP = 0.35

// Distances in the detector are expressed in a 640-pixel-wide reference frame.
export interface Head {
  outlineVisible?: boolean
  cameraShare?: number
  score?: number
  signature?: string
  x: number
  y: number
  radius: number
  t: number
}

/** One decision per rejected track or measured landing. Positions are
 * normalized frame coordinates and timestamps are in recording seconds. */
export type DetectionDecision = Omit<AuditEntry, 'feedback'>

function distance(a: Head, b: Head): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

function offset(a: Head): number {
  return Math.hypot(a.x, a.y)
}

// A colored costume or effect can pass the body model on a teammate.
// Require an isolated green/cyan marker directly above the crown, with
// colored pixels on both sides of its center. Spare full walls and effects.
function friendlyMarker(pixels: Uint8ClampedArray, w: number, h: number, head: Head, shadow: number) {
  const r = Math.max(2, (head.radius * w) / 640)
  const cx = Math.round(((head.x + 320) * w) / 640)
  const cy = h / 2 + (head.y * w) / 640
  const span = Math.ceil(3 * r)
  if (cx < span || cx + span >= w) return false
  const floor = 158 - shadow * 36
  let left = 0,
    right = 0,
    outside = 0,
    rows = 0
  for (let y = Math.max(0, Math.floor(cy - 4 * r)); y < cy - 1.5 * r; y++) {
    const before = left + right
    for (let x = -span; x <= span; x++) {
      const i = 4 * (w * y + cx + x)
      const red = pixels[i],
        green = pixels[i + 1],
        blue = pixels[i + 2]
      if (green < floor || green - red < 64 || blue - red < 44 || green < blue - 22) continue
      if (Math.abs(x) > 1.6 * r) outside++
      else if (x < 0) left++
      else right++
    }
    if (left + right > before) rows++
  }
  const area = left + right
  return rows >= 2 && Math.min(left, right) >= Math.max(3, r * r * 0.3) && outside * 4 < area
}

// Some recordings show a tiny white teammate pip instead of the cyan
// marker. Its size is fixed by the HUD, not the distance to the player.
// Limit this to one compact, isolated mark, well away from the crosshair.
function whiteBadge(pixels: Uint8ClampedArray, w: number, h: number, head: Head) {
  const unit = w / 640
  const r = head.radius * unit
  const cx = Math.round((head.x + 320) * unit)
  const cy = h / 2 + head.y * unit
  const span = Math.ceil(1.6 * r)
  const first = Math.max(2, Math.floor(cy - Math.min(42 * unit, 6 * r)))
  const last = Math.floor(cy - Math.max(9 * unit, 2.2 * r))
  if (last <= first || cx < span || cx + span >= w) return false
  let count = 0,
    left = w,
    right = 0,
    top = h,
    bottom = 0
  const cap = Math.ceil(6 * unit * unit)
  for (let y = first; y <= last; y++) {
    for (let x = cx - span; x <= cx + span; x++) {
      const i = 4 * (y * w + x)
      if (pixels[i] < 211 || pixels[i + 1] < 211 || pixels[i + 2] < 211) continue
      if (++count > cap) return false
      left = Math.min(left, x)
      right = Math.max(right, x)
      top = Math.min(top, y)
      bottom = y
    }
  }
  if (count < Math.max(2, unit * unit) || right - left >= 3 * unit || bottom - top >= 3 * unit)
    return false
  if (Math.abs(left + right - w) < 20 * unit && Math.abs(top + bottom - h) < 20 * unit) return false
  // A white line crossing the search boundary can leave just two
  // bright pixels inside the window. Check the actual surround too.
  const pad = Math.max(2, Math.ceil(2 * unit))
  if (left < pad || right + pad >= w || top < pad) return false
  for (let y = top - pad; y <= bottom + pad; y++) {
    for (let x = left - pad; x <= right + pad; x++) {
      if (x > left - pad && x < right + pad && y > top - pad && y < bottom + pad) continue
      const i = 4 * (y * w + x)
      if (pixels[i + 1] > 183) return false
    }
  }
  return true
}

// Downsample only *after* checking chroma so thin, brightly colored contours
// survive. A 2px cell also bridges small holes left by video compression.
export class Outlines {
  private readonly search = new HeadSearch()
  private readonly calibration = new OutlineCalibration()
  readonly friendlies: Head[] = []
  obscured = false
  private cells = new Uint8Array(0)
  private core = new Uint8Array(0)
  private seeds = new Uint32Array(0)
  private pixelCounts = new Uint16Array(0)
  private yellowCounts = new Uint16Array(0)
  private fadedMask = new Uint8Array(0)
  private fadedCounts = new Uint16Array(0)
  private queue = new Uint32Array(0)
  private rowLeft = new Int32Array(0)
  private rowRight = new Int32Array(0)
  private blocked = new Uint8Array(0)
  private readonly compact: number[] = []
  private size = ''
  private readonly ignore: readonly Area[]

  constructor(
    ignore: readonly Area[] = [],
    private readonly person = new PersonFilter(),
  ) {
    this.ignore = ignore
  }

  // Mark every grid cell that touches an area the player asked to skip.
  private block(w: number, h: number, step: number, cols: number, rows: number) {
    this.blocked = new Uint8Array(rows * cols)
    for (const area of this.ignore) {
      const left = Math.max(0, Math.floor((area.x * w) / step))
      const right = Math.min(cols - 2, Math.ceil(((area.x + area.width) * w) / step))
      const top = Math.max(0, Math.floor((area.y * h) / step))
      const bottom = Math.min(rows - 2, Math.ceil(((area.y + area.height) * h) / step))
      for (let y = top; y < bottom; y++)
        this.blocked.fill(1, (y + 1) * cols + 1 + left, (y + 1) * cols + 1 + Math.max(left, right))
    }
  }

  detect(
    t: number,
    rgba: Uint8ClampedArray,
    w: number,
    h: number,
    color: Color,
    candidates?: Uint8Array,
  ): Head[] {
    this.friendlies.length = 0
    this.compact.length = 0
    const step = Math.max(1, Math.round(w / 320))
    const cols = Math.ceil(w / step) + 2
    const rows = Math.ceil(h / step) + 2
    if (this.cells.length !== rows * cols) {
      this.cells = new Uint8Array(rows * cols)
      this.core = new Uint8Array(rows * cols)
      this.seeds = new Uint32Array(rows * cols)
      this.pixelCounts = new Uint16Array(rows * cols)
      this.queue = new Uint32Array(rows * cols)
    }
    if (this.rowLeft.length !== rows) {
      this.rowLeft = new Int32Array(rows)
      this.rowRight = new Int32Array(rows)
    }
    if (this.size !== w + 'x' + h) {
      this.size = w + 'x' + h
      this.block(w, h, step, cols, rows)
    }
    const yellow = color === 'yellow'
    if (yellow && this.yellowCounts.length !== rows * cols) {
      this.yellowCounts = new Uint16Array(rows * cols)
      this.fadedMask = new Uint8Array(rows * cols)
      this.fadedCounts = new Uint16Array(rows * cols)
    }
    const { cells, core, seeds, pixelCounts, yellowCounts, blocked } = this
    const profile = this.calibration
    this.obscured = profile.obscured(t, rgba, w, h, blocked, step, cols)
    if (this.obscured) return []
    // The GPU only discards pixels outside the widest of these limits.
    // Preserve the original hue tests and keep washed-out map colors
    // from becoming red seeds simply because the scene is dark.
    const shade = profile.shadow
    const faded = profile.attenuation
    const floor = yellow ? 54 : color === 'red' ? 90 - 14 * shade : 90 - 18 * shade
    const purpleFloor = 130 - 34 * shade
    const redLight = 155 - 30 * shade - 19 * faded
    const redChroma = 70 - 14 * faded
    const purpleLight = 150 - 36 * shade - 16 * faded
    const purpleRed = 125 - 29 * shade - 18 * faded
    const yellowChroma = 27 - 5 * faded
    let starts = 0
    cells.fill(0)
    if (color !== 'purple') core.fill(0)
    if (yellow) {
      yellowCounts.fill(0)
      this.fadedMask.fill(0)
      this.fadedCounts.fill(0)
    }
    pixelCounts.fill(0)
    const x0 = Math.floor(0.08 * w),
      y0 = Math.floor(0.13 * h),
      y1 = Math.ceil(0.84 * h)
    let count = 0,
      vivid = 0,
      faint = 0,
      weak = 0,
      yellowAnchors = 0,
      yellowPixels = 0,
      fadedPixels = 0
    for (let y = y0; y < y1; y++) {
      const row = (Math.floor(y / step) + 1) * cols + 1
      for (let x = x0, i = (y * w + x0) * 4; x < w - x0; x++, i += 4) {
        // Each bit in this optional GPU mask covers one pixel.
        if (candidates && !(candidates[(i >> 2) >> 3] & (1 << (x & 7)))) continue
        const r = rgba[i],
          g = rgba[i + 1],
          b = rgba[i + 2]
        if (r < floor || rgba[i + 3] < 128) continue
        if (yellow) {
          // Keep the bright contour independent. Weak yellow can blend into
          // a tan wall, or disappear entirely under fixed RGB cutoffs after
          // chroma subsampling. For a second mask restrict hue in proportion
          // to the surviving chroma, even in shadows.
          const light = Math.min(r, g)
          const chroma = light - b
          if (light < 54 || chroma < 16) continue
          const skew = Math.abs(r - g)
          const bright = r >= 90 && g >= 110 && chroma > 40 && skew < 68
          const narrow = skew < 0.8 * chroma
          if (!bright && !narrow) continue
          const index = row + Math.floor(x / step)
          if (blocked[index]) continue
          const strong = bright && light >= 125 && chroma > 54
          const anchor = narrow && chroma >= yellowChroma && skew < 0.36 * chroma
          if (strong || (chroma >= 27 && anchor)) vivid++
          else if (chroma >= 22 && skew < 0.36 * chroma) faint++
          if ((strong || anchor) && !((cells[index] | core[index]) & 2)) seeds[starts++] = index
          if (bright) {
            cells[index] |= strong ? 3 : 1
            pixelCounts[index]++
            if (strong) count++
          }
          // Separate faint connections from the compact contour. Otherwise
          // a tan wall can shift the crown or merge it with another shape.
          if (narrow) {
            const bits = anchor ? 3 : 1
            this.fadedMask[index] |= bits
            this.fadedCounts[index]++
            fadedPixels++
            if (chroma >= yellowChroma) {
              core[index] |= bits
              yellowCounts[index]++
              yellowPixels++
              if (anchor) yellowAnchors++
            }
          }
          continue
        }
        const matches =
          color === 'red'
            ? r - g > 27 && r - b > 16 && Math.abs(g - b) < 85
            : b >= purpleFloor && r - g > 32 && b - g > 50
        if (matches) {
          const index = row + Math.floor(x / step)
          if (blocked[index]) continue
          // Keep weak boundary pixels connected after compression, but require
          // some distinctly colored outline within each component. Raising the
          // threshold on every pixel fragments large skins into small targets.
          let strong: boolean
          if (color === 'red') {
            const other = Math.max(g, b)
            const chroma = r - other
            const bright = (r >= 155 && chroma >= 70) || (r >= 110 && chroma >= 59 && r > 2 * other)
            const saturated = chroma >= 0.42 * r && chroma >= 48
            if (bright) vivid++
            else if (saturated) faint++
            strong =
              bright ||
              (saturated &&
                ((r >= redLight && chroma >= redChroma) ||
                  (r >= 110 - 28 * shade && chroma >= 59 - 10 * faded && r > 2 * other)))
          } else {
            if (r >= 125 && b >= 150 && r - g > 35 && b - g > 54) vivid++
            else faint++
            strong = r >= purpleRed && b >= purpleLight && r - g > 35 && b - g > 54
          }
          if (strong && !(cells[index] & 2)) seeds[starts++] = index
          cells[index] |= strong ? 3 : 1
          // On warm scenery a thin enemy outline can merge with an entire
          // wall. Save a narrower component mask during the same pixel pass.
          if (color === 'red' && r - g > 55 && r - b > 48) core[index] |= strong ? 3 : 1
          pixelCounts[index]++
          if (strong) count++
          else weak++
        }
      }
    }
    // A full-screen flash or tint cannot yield reliable positions.
    const limit = w * h * 0.12
    if (count > limit) {
      this.obscured = true
      return []
    }
    profile.observeEdges(faint, vivid, w * h)
    if (count < 6 && yellowAnchors < 6) return []

    const heads: Head[] = []
    if (count >= 6) this.components(heads, starts, rgba, w, h, color, t, step, cols, cells, false)
    if (color === 'red' || (yellowAnchors >= 6 && yellowPixels <= limit))
      this.components(heads, starts, rgba, w, h, color, t, step, cols, core, true)
    // Only use the broader mask to recover unresolved, washed-out players.
    // It must not displace a compact head estimate from either previous pass.
    if (yellowAnchors >= 6 && fadedPixels > yellowPixels && fadedPixels <= limit) {
      const recovered: Head[] = []
      this.components(recovered, starts, rgba, w, h, color, t, step, cols, this.fadedMask, true)
      for (const head of recovered)
        if (!heads.some((other) => distance(other, head) < 3 * Math.max(other.radius, head.radius)))
          heads.push(head)
    }
    // Recover interrupted red contours using a second, local head model.
    // Flat, saturated contours are already well resolved. A handful of
    // compression artifacts must not switch the model on and off at the
    // crosshair. Bound work on effects with thousands of colored cells.
    if (
      color === 'red' &&
      weak >= Math.max(6, count / 8) &&
      starts >= 3 &&
      starts < 1000 &&
      this.person instanceof PersonFilter
    ) {
      this.refine(heads, rgba, w, h, step, cols, starts, t)
    }
    if (this.compact.length && this.person instanceof PersonFilter)
      this.recoverCompact(heads, rgba, w, h, t)
    if (yellow) {
      // A hit flash can be brighter than the entire distant player and
      // merge with its rim. Avoid tracking the flash as it rises.
      for (let i = heads.length - 1; i >= 0; i--) {
        const head = heads[i]
        if (head.radius > 3.5) continue
        const cx = Math.round(((head.x + 320) * w) / 640)
        const cy = Math.round((head.y * w) / 640 + h / 2)
        let orange = 0,
          white = 0
        for (let y = Math.max(0, cy - 5); y < Math.min(h, cy + 3); y++) {
          const end = (y * w + Math.min(w, cx + 6)) * 4
          for (let k = (y * w + Math.max(0, cx - 6)) * 4; k < end; k += 4) {
            const r = rgba[k],
              g = rgba[k + 1]
            if (r > 170 && r - g > 46) orange++
            if (r > 236 && g > 208) white++
          }
        }
        if (orange >= 5 && white >= 8) heads.splice(i, 1)
      }
    }
    // Apply to both contour estimates and independent head-model proposals.
    for (let i = heads.length - 1; i >= 0; i--) {
      if (
        !friendlyMarker(rgba, w, h, heads[i], shade) &&
        !(color === 'red' && whiteBadge(rgba, w, h, heads[i]))
      )
        continue
      this.friendlies.push(heads[i])
      heads.splice(i, 1)
    }

    // A head can be centered inside an ignored area even when its visible
    // outline lies completely outside. Check again after merging estimates.
    if (this.ignore.length) {
      for (let i = heads.length - 1; i >= 0; i--) {
        const x = Math.floor(((heads[i].x + 320) * w) / 640 / step)
        const y = Math.floor(((heads[i].y * w) / 640 + h / 2) / step)
        if (blocked[(y + 1) * cols + 1 + x]) heads.splice(i, 1)
      }
    }
    // Broken legs and torso seams can form their own smaller component.
    // Suppress only a much weaker estimate inside a well-supported body.
    if (heads.length < 2) return heads
    return heads.filter(
      (h) =>
        !heads.some((other) => {
          const dy = h.y - other.y
          return (
            dy > other.radius * 3 &&
            dy < other.radius * 11 &&
            Math.abs(h.x - other.x) < other.radius * 2.4 &&
            h.radius < other.radius * 0.95 &&
            (other.score ?? 0) > (h.score ?? 0) + 2.5
          )
        }),
    )
  }

  // A muzzle flash may break up the silhouette while the outline remains
  // visible. Reuse the current frame's color counts near the last head and
  // torso. These pixels can only support a short replay interpolation. They
  // never create or extend a track, add a new detection, or score a flick.
  visibleAt(last: Head, width: number, height: number, color: Color) {
    const step = Math.max(1, Math.round(width / 320))
    const cols = Math.ceil(width / step) + 2
    const rows = Math.ceil(height / step) + 2
    const unit = width / (640 * step)
    const x = (last.x + 320) * unit + 1
    const y = last.y * unit + height / (2 * step) + 1
    const r = Math.max(1, last.radius * unit)
    const counts = color === 'yellow' ? this.yellowCounts : this.pixelCounts
    let crown = 0,
      torso = 0
    for (
      let j = Math.max(1, Math.floor(y - 2 * r));
      j <= Math.min(rows - 2, Math.floor(y + 7 * r));
      j++
    ) {
      const top = j < y + 1.5 * r
      const half = (top ? 2 : 3) * r
      for (
        let i = Math.max(1, Math.floor(x - half));
        i <= Math.min(cols - 2, Math.floor(x + half));
        i++
      ) {
        if (top) crown += counts[j * cols + i]
        else torso += counts[j * cols + i]
      }
      if (crown >= 2 * r && torso >= 4 * r) return true
    }
    return false
  }

  private refine(
    heads: Head[],
    rgba: Uint8ClampedArray,
    w: number,
    h: number,
    step: number,
    cols: number,
    starts: number,
    t: number,
  ) {
    const scale = 640 / w
    this.search.prepare(rgba, w, h, true)
    const peaks = this.search.find(w, h, this.seeds, starts, cols, step, -1.3)
    const votes: Head[] = []
    const tried: typeof peaks = []
    for (const peak of peaks) {
      if (peak.score < 1.2 || tried.length >= 6) break
      if (tried.some((m) => Math.hypot(m.x - peak.x, m.y - peak.y) < 2.2 * Math.max(m.r, peak.r)))
        continue
      tried.push(peak)
      // Combine nearby windows instead of snapping the ring to the strongest grid point.
      let total = 0,
        x = 0,
        y = 0,
        r = 0,
        n = 0
      for (const a of peaks) {
        if (
          a.score < peak.score - 3 ||
          Math.hypot(a.x - peak.x, a.y - peak.y) > (peak.score < 3 ? 2.7 : 1.8) * Math.max(a.r, peak.r)
        )
          continue
        const weight = Math.exp((a.score - peak.score) * 0.65)
        total += weight
        x += a.x * weight
        y += a.y * weight
        r += a.r * weight
        n++
      }
      if (n < 2) continue
      x /= total
      y /= total
      r /= total
      if (this.blocked[(1 + Math.floor(y / step)) * cols + 1 + Math.floor(x / step)]) continue
      // Require independent support from the body filter. A small bright
      // ornament can resemble a face but lacks arms, legs and shoulders.
      let body = -Infinity,
        height = 0,
        signature
      const evaluate = (center: number, top = y) => {
        for (const factor of [11, 14, 17, 20]) {
          const size = r * factor
          if (size * scale > 240) continue
          const score = this.person.score(rgba, w, h, 'red', center, top - size * 0.1, size)
          if (score > body) {
            body = score
            height = size
            signature = this.person.signature()
          }
        }
      }
      evaluate(x)
      if (peak.score < 3 && n >= 5 && body + peak.score < 5.2) {
        // A player leaning around cover can have a displaced body axis.
        const position = x
        for (const dir of [-1, 1]) {
          const center = position + dir * r
          const prev = body
          evaluate(center)
          evaluate(center, y - r)
          evaluate(center, y - 2 * r)
          if (body > prev) x = position + dir * r * 0.3
        }
      }
      if (
        body < 1.15 ||
        peak.score + body < 5.2 ||
        (height * scale < 28 && body < 4.5 && peak.score < 4)
      )
        continue
      votes.push({
        x: x * scale - 320,
        y: (y - h / 2) * scale,
        radius: (r * 0.7 + height * 0.073 * 0.3) * scale,
        score: peak.score + body * 0.35,
        t,
        signature,
      })
    }
    votes.sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
    for (let i = heads.length - 1; i >= 0; i--) {
      const a = heads[i]
      if (
        (a.score ?? 0) < 2.25 &&
        !votes.some((v) => distance(v, a) < 3.5 * Math.max(a.radius, v.radius))
      )
        heads.splice(i, 1)
    }
    const kept: Head[] = []
    for (const v of votes) {
      if (
        kept.some(
          (a) =>
            distance(a, v) < 3.5 * Math.max(a.radius, v.radius) ||
            (v.y > a.y && v.y < a.y + a.radius * 15 && Math.abs(v.x - a.x) < a.radius * 3.5),
        )
      )
        continue
      kept.push(v)
      let same = -1,
        nearest = 3.5
      for (let i = 0; i < heads.length; i++) {
        const d = distance(heads[i], v) / Math.max(heads[i].radius, v.radius)
        if (d < nearest) {
          same = i
          nearest = d
        }
      }
      if (same < 0) heads.push(v)
      else {
        const a = heads[same]
        if (v.radius < a.radius * 0.62) continue
        const w =
          nearest < 1.5 || (nearest < 2 && a.radius < 4)
            ? 0.55
            : (v.score ?? 0) > (a.score ?? 0) + 1
              ? 1
              : 0.25
        heads[same] = {
          ...v,
          x: a.x * (1 - w) + v.x * w,
          y: a.y * (1 - w) + v.y * w,
          radius: a.radius * (1 - w) + v.radius * w,
          score: Math.max(a.score ?? 0, v.score ?? 0),
        }
      }
    }
  }

  private recoverCompact(heads: Head[], pixels: Uint8ClampedArray, w: number, h: number, t: number) {
    const scale = 640 / w
    const step = Math.max(1, Math.round(1 / scale))
    for (let j = 0; j < this.compact.length; j += 4) {
      const x = this.compact[j],
        y = this.compact[j + 1]
      const width = this.compact[j + 2],
        height = this.compact[j + 3]
      if (
        heads.some((head) => {
          const dy = (y - h / 2) * scale - head.y
          return (
            Math.abs(head.x + 320 - x * scale) < Math.max(width, 4 * head.radius) &&
            dy >= -height &&
            dy <= Math.max(10, 15 * head.radius)
          )
        })
      )
        continue

      let body = -Infinity,
        cx = x,
        top = y,
        size = 0
      for (const factor of [1, 1.25, 1.55]) {
        const crop = (height * factor) / scale
        if (crop * scale < 15 || y + crop >= h * 0.84) continue
        for (const center of [x, x - step, x + step]) {
          for (const start of [y, y - step * 2]) {
            const score = this.person.score(pixels, w, h, 'red', center, start, crop)
            if (score > body) {
              body = score
              cx = center
              top = start
              size = crop
            }
          }
        }
      }
      if (body < 3.5) continue
      // Check the dark silhouette inside the colored rim. Use a local
      // background estimate for washed-out clips. Allow lighter armor
      // only with strong shape support from the body filter.
      const side = Math.round(size * 0.35),
        half = Math.ceil(size * 0.22)
      let dark = 0
      for (let row = 0; row < size; row++) {
        const at = ((top + row) * w + cx) * 4 + 1
        const background = (pixels[at - side * 4] + pixels[at + side * 4]) / 2
        for (let i = at - half * 4; i <= at + half * 4; i += 4)
          if (pixels[i] < 65 || pixels[i] + 35 < background) dark++
      }
      if (dark < (body < 4.5 ? 0.35 : 0.2) * (2 * half + 1) * Math.ceil(size)) continue
      this.person.describe(pixels, w, h, 'red', cx, top, size)
      heads.push({
        x: cx * scale - 320,
        y: (top + size * 0.1 - h / 2) * scale,
        radius: size * scale * 0.073,
        t,
        score: body,
        signature: this.person.signature(),
      })
    }
  }

  private distantYellow(
    pixels: Uint8ClampedArray,
    w: number,
    h: number,
    x: number,
    y: number,
    width: number,
    height: number,
    t: number,
  ): Head | undefined {
    const scale = 640 / w
    // The colored upper body usually extends down to the knees. Include
    // some horizontal extent to allow for a wider crouched stance.
    const estimate = Math.min(36, Math.max(16, Math.round(0.7 * height + 0.1 * width) * 2))
    const size = Math.round(estimate / scale)
    const half = Math.round(size * 0.4)
    if (y + size > h * 0.84 || x <= half || x + half >= w) return
    // Check for a bright upper outline with a darker lower silhouette. A
    // floating yellow effect or a dropped weapon usually lacks one or both.
    let hot = 0,
      rim = 0,
      legs = 0,
      spill = 0
    for (let j = 0; j < size; j++) {
      const at = ((y + j) * w + x) * 4
      const side = 4 * half
      const background = (pixels[at - side + 1] + pixels[at + side + 1]) / 2
      let dark = 0
      for (let i = at - side + 8; i < at + side - 4; i += 4) {
        if (pixels[i + 3] < 128) continue
        const r = pixels[i],
          g = pixels[i + 1],
          b = pixels[i + 2]
        const chroma = Math.min(r, g) - b
        const light = (r + 2 * g + b) * 0.25
        if (j < size * 0.55) {
          if (chroma > 65) hot++
          if (chroma > 30 && light > background + 20) rim++
        } else if (chroma > 48) spill++
        // Lifted shadows in a bright recording may never reach absolute black.
        if (light < 38 || (light < 105 && light + 55 < background)) dark++
      }
      if (j > size * 0.45 && dark >= 2) legs++
    }
    if (hot < 4 || rim < size * 0.4 || legs < Math.round(size * 0.2) || spill > height * 0.6) return
    const threshold = height <= 12 || legs < size * 0.2 ? 3 : 2
    let match: Head | undefined
    // Compensate for a crown lost to compression or a one-pixel shift
    // from quantizing a narrow outline. Keep the winning crop coordinates.
    const step = Math.max(1, Math.round(1 / scale))
    for (const center of [x, x - step, x + step]) {
      for (const top of [y, y - Math.round(2 / scale)]) {
        for (const body of [estimate, estimate + 4, estimate - 4]) {
          const score = this.person.score(pixels, w, h, 'yellow', center, top, body / scale)
          if (score < threshold || (match && score <= (match.score ?? 0))) continue
          match = {
            score,
            signature: this.person.signature?.(),
            t,
            x: center * scale - 320,
            // A recovered crown is only known to within one sampling cell.
            // Use the midpoint of the best crop's top pixel for that edge.
            y: (top + (top < y ? 0.5 : 0) - h / 2) * scale + body * 0.1,
            radius: body * 0.073,
          }
        }
      }
    }
    return match
  }

  private retain(heads: Head[], candidate: Head) {
    const same = heads.findIndex(
      (other) => distance(other, candidate) < 3 * Math.max(other.radius, candidate.radius),
    )
    if (same < 0) heads.push(candidate)
    else if ((candidate.score ?? 0) > (heads[same].score ?? 0)) heads[same] = candidate
  }

  private components(
    heads: Head[],
    starts: number,
    rgba: Uint8ClampedArray,
    w: number,
    h: number,
    color: Color,
    t: number,
    step: number,
    cols: number,
    cells: Uint8Array,
    strict: boolean,
  ) {
    const { seeds, queue } = this
    const narrowYellow = color === 'yellow' && strict
    const faded = cells === this.fadedMask
    const pixelCounts = faded ? this.fadedCounts : narrowYellow ? this.yellowCounts : this.pixelCounts
    const rows = cells.length / cols
    const scale = 640 / w
    const unit = step * scale
    const neighbors = [-cols - 1, -cols, -cols + 1, -1, 1, cols - 1, cols, cols + 1]
    // A compressed outline can disappear briefly along an arm or shoulder.
    // Only bridge narrow gaps so nearby targets stay separate.
    const links = neighbors.slice()
    for (let k = 2; k <= 3; k++) {
      for (let dx = -1; dx <= 1; dx++) links.push(-k * cols + dx, k * cols + dx)
    }
    // Bright backgrounds can wash out the yellow outline between the
    // crown and both shoulders. Try longer links only in the same column.
    if (color === 'yellow') links.push(-4 * cols, 4 * cols, -5 * cols, 5 * cols)
    if (!strict || narrowYellow) links.push(-2, 2)
    for (let id = 0; id < starts; id++) {
      const index = seeds[id]
      // Only a strong pixel can start a search. Clear the unvisited bit
      // while keeping the strength bit for center estimation below.
      if (cells[index] !== 3) continue
      let strongCells = 1
      cells[index] = 2
      queue[0] = index
      let n = 1,
        left = cols,
        right = 0,
        top = rows,
        bottom = 0
      for (let j = 0; j < n; j++) {
        const cell = queue[j],
          x = cell % cols,
          y = Math.floor(cell / cols)
        left = Math.min(left, x)
        right = Math.max(right, x)
        top = Math.min(top, y)
        bottom = Math.max(bottom, y)
        for (const delta of links) {
          const next = cell + delta
          if (cells[next] & 1) {
            if (Math.abs(delta) > 3 * cols + 1) {
              // Require a weak cap at least two rows deep and two cells wide.
              const cap = Math.min(cell, next)
              const onLeft = pixelCounts[cap - 1] && pixelCounts[cap - cols - 1]
              const onRight = pixelCounts[cap + 1] && pixelCounts[cap - cols + 1]
              if (cells[cap] & 2 || !pixelCounts[cap - cols] || !(onLeft || onRight)) continue
            }
            strongCells += cells[next] >> 1
            cells[next] &= 2
            queue[n++] = next
          }
        }
      }
      const width = (right - left + 1) * unit,
        height = (bottom - top + 1) * unit
      // At long range red outlines often end at the knees, and their
      // crown can occupy a single cell. Keep a few intact fragments for
      // a second pass if no normal-sized player accounts for them.
      if (
        color === 'red' &&
        strict &&
        height >= 10 &&
        height <= 32 &&
        width >= 4 &&
        width <= height * 0.75 &&
        strongCells >= 2 &&
        n >= 6 &&
        this.compact.length < 4 * 4
      ) {
        let sum = 0,
          count = 0
        for (let j = 0; j < n; j++) {
          if (Math.floor(queue[j] / cols) > top + 1) continue
          sum += (queue[j] % cols) - 0.5
          count++
        }
        this.compact.push(Math.round((sum * step) / count), (top - 1) * step, width, height)
      }
      // At a distance even a thin strip of yellow flooring can connect
      // both feet to the scenery. Only consider a compact, well-resolved
      // upright section above a sudden expansion to a much wider shelf.
      if (
        color === 'yellow' &&
        !strict &&
        height >= 24 &&
        height <= 60 &&
        width > height &&
        width <= 180 &&
        strongCells >= 6 &&
        n < 300
      ) {
        const { rowLeft, rowRight } = this
        rowLeft.fill(cols, top, bottom + 1)
        rowRight.fill(0, top, bottom + 1)
        for (let j = 0; j < n; j++) {
          const row = Math.floor(queue[j] / cols)
          const x = queue[j] % cols
          rowLeft[row] = Math.min(rowLeft[row], x)
          rowRight[row] = Math.max(rowRight[row], x)
        }
        let l = cols,
          r = 0,
          occupied = 0
        for (let row = top; row < bottom; row++) {
          const size = (row - top) * unit
          const spread = (rowRight[row] - rowLeft[row] + 1) * unit
          const bodyWidth = (r - l + 1) * unit
          if (spread > 20 && spread > 2 * bodyWidth) {
            if (
              size < 16 ||
              size > 34 ||
              bodyWidth < size * 0.2 ||
              bodyWidth > size * 0.6 ||
              occupied * unit < size * 0.8
            )
              break
            const center = ((rowLeft[top] + rowRight[top] - 1) * step) / 2
            if (Math.abs(center * scale - ((l + r - 1) * unit) / 2) > size * 0.15) break
            const y = (top - 1) * step
            for (const x of [center, center - 1, center + 1]) {
              const score = this.person.score(rgba, w, h, color, x, y, size / scale, 18)
              if (score < 4) continue
              this.retain(heads, {
                score: score - 2,
                signature: this.person.signature?.(),
                x: x * scale - 320,
                y: (y - h / 2) * scale + 0.1 * size,
                radius: 0.073 * size,
                t,
              })
            }
            break
          }
          if (spread > 0) occupied++
          l = Math.min(l, rowLeft[row])
          r = Math.max(r, rowRight[row])
        }
      }
      // At a distance the yellow rim often ends at the knees. A bright
      // segment alone is unresolved. Check the full body below it before
      // accepting a head smaller than the normal two-pixel radius.
      if (
        color === 'yellow' &&
        !faded &&
        height < unit / 0.073 &&
        height >= 10 &&
        width <= height &&
        // A peek can expose just two columns of cells. Require a dense
        // bright contour before spending time on the body check.
        ((width >= 6 && n >= 7 && strongCells >= 3) || (width >= 4 && n >= 6 && strongCells >= 5))
      ) {
        let sum = 0,
          count = 0
        for (let j = 0; j < n; j++) {
          if (Math.floor(queue[j] / cols) > top + 1) continue
          sum += (queue[j] % cols) - 0.5
          count++
        }
        const x = Math.round((sum * step) / count)
        const candidate = this.distantYellow(rgba, w, h, x, (top - 1) * step, width, height, t)
        // A weak contour alone needs stronger evidence from the body crop
        // than a bright rim, especially around small effects.
        if (candidate && (!narrowYellow || (candidate.score ?? 0) >= 6)) this.retain(heads, candidate)
        continue
      }
      if (
        n < 7 ||
        strongCells < 2 ||
        // A chain of faint wall pixels must not grow a few yellow seeds
        // into a player, especially on the cropped edge of the HUD.
        (narrowYellow &&
          (strongCells < n * 0.16 ||
            width < height * 0.2 ||
            width > height * 0.65 ||
            (top - 1) * step <= h * 0.13 + step * 2)) ||
        width < 4 ||
        height < (color === 'red' ? 18 : unit / 0.073) ||
        height > 220 ||
        width < 0.14 * height ||
        width > (color === 'red' ? 1.1 : 0.9) * height
      )
        continue

      // Spectator X-rays can show filled silhouettes behind walls. Count
      // cells surrounded by solid color in all eight directions. Thin outlines
      // have little or no such interior. Skip very small, unresolved shapes.
      if (n >= 40) {
        let interior = 0
        const full = step * step
        for (let j = 0; j < n && interior * 4 < n; j++) {
          const cell = queue[j]
          if (pixelCounts[cell] !== full) continue
          let k = 0
          while (k < neighbors.length && pixelCounts[cell + neighbors[k]] === full) k++
          if (k === neighbors.length) interior++
        }
        if (interior * 4 >= n) continue
      }

      // Plain sign frames, poles and glowing rings can be tall and hollow.
      // A person's head and legs rarely mirror each other this closely.
      let unmatched = 0
      for (let j = 0; j < n && unmatched * 12 <= n; j++) {
        const cell = queue[j]
        const reflected = cell + (top + bottom - 2 * Math.floor(cell / cols)) * cols
        if (!pixelCounts[reflected]) unmatched++
      }
      if (unmatched * 12 <= n) continue

      // Locate the head from the top strip, so a weapon extending sideways
      // below the shoulders does not shift the estimate toward the weapon.
      let crownSum = 0,
        crownCount = 0,
        first = cols,
        last = 0,
        strongLeft = cols,
        strongRight = 0,
        shaftLeft = cols,
        shaftRight = 0,
        shaftBands = 0,
        waistLeft = cols,
        waistRight = 0,
        baseLeft = cols,
        baseRight = 0
      const { rowLeft, rowRight } = this
      rowLeft.fill(cols, top, bottom + 1)
      rowRight.fill(0, top, bottom + 1)
      for (let j = 0; j < n; j++) {
        const cell = queue[j]
        const row = Math.floor(cell / cols)
        const depth = (row - top) / (bottom - top)
        const x = cell % cols
        rowLeft[row] = Math.min(rowLeft[row], x)
        rowRight[row] = Math.max(rowRight[row], x)
        if (depth >= 0.35 && depth <= 0.7) {
          waistLeft = Math.min(waistLeft, x)
          waistRight = Math.max(waistRight, x)
        }
        if (depth >= 0.85) {
          baseLeft = Math.min(baseLeft, x)
          baseRight = Math.max(baseRight, x)
        } else if (depth >= 0.35) {
          shaftLeft = Math.min(shaftLeft, x)
          shaftRight = Math.max(shaftRight, x)
          shaftBands |= 1 << Math.floor((depth - 0.35) * 8)
        }
        if (depth > (narrowYellow ? 0.09 : 0.16)) continue
        crownSum += x
        crownCount++
        first = Math.min(first, x)
        last = Math.max(last, x)
        if (cells[cell] & 2) {
          strongLeft = Math.min(strongLeft, x)
          strongRight = Math.max(strongRight, x)
        }
      }
      // Lamps and signposts have a narrow shaft between two wider ends.
      // Require pixels in all four bands along its length to spare broken outlines.
      const shaft = shaftRight - shaftLeft + 1
      const crown = last - first + 1
      const base = baseRight - baseLeft + 1
      const waist = waistRight - waistLeft + 1
      if (height >= 40) {
        // A deployable can have a box that resembles a head and shoulders
        // above a narrow stalk and a wide foot. Its stalk can be missed if
        // the whole lower body is summarized as just one bounding box.
        let stalk = 0,
          longest = 0,
          panels = 0,
          rails = 0,
          crossbar = false
        const depth = bottom - top
        for (let y = top + Math.ceil(depth * 0.35); y < bottom; y++) {
          const span = rowRight[y] - rowLeft[y] + 1
          if (span > 0 && span * unit <= height * 0.16 && span * 2 <= Math.min(waist, base))
            longest = Math.max(longest, ++stalk)
          else stalk = 0
          // Stacked panels have a full-width horizontal divider between
          // long hollow sides. Allow a one-cell step at the join. A player
          // can have a belt, but usually has a seam between the legs below it.
          if (rowLeft[y] > left + 1 || rowRight[y] < right - 1) continue
          let filled = 0
          for (let x = rowLeft[y] + 2; x <= rowRight[y] - 2; x++) if (pixelCounts[y * cols + x]) filled++
          if (!filled && rowLeft[y] === left && rowRight[y] === right) panels++
          if (span < 7) continue
          if (!filled) rails++
          if (filled === span - 4 && y < bottom - depth * 0.18) crossbar = true
        }
        if (
          longest >= depth * 0.18 ||
          (crossbar && rails >= depth * 0.43) ||
          (panels >= depth * 0.53 && crown * unit >= height * 0.2 && crown * unit >= width * 0.62)
        )
          continue
      }
      if (
        shaftBands === 0b1111 &&
        ((shaft * unit <= height * 0.14 && crown >= shaft * 1.6 && base >= shaft * 1.6) ||
          // A heavy flat cap with no shoulder expansion, a single centered
          // post, or a horizontal outline spreading along the floor.
          (height >= 40 && crown * unit > 0.32 * height && crown >= shaft && crown >= base) ||
          (height >= 40 &&
            base * unit < 0.19 * height &&
            base * 2 <= waist &&
            Math.abs(baseLeft + baseRight - waistLeft - waistRight) <= 1) ||
          (base * unit > height * 0.75 && base > waist * 1.6))
      )
        continue
      // Average the narrow crown so a single pale fragment on a shoulder
      // cannot pull the ring sideways by half a head.
      const center = narrowYellow
        ? (crownSum / crownCount - 0.5) * step
        : ((first + last - 1) * step) / 2
      // A halo on one side of a compressed outline can shift the ring.
      // Refine only when the strong edge spans most of the head.
      const headX =
        !narrowYellow && strongRight > strongLeft && strongRight - strongLeft >= (last - first) * 0.6
          ? ((strongLeft + strongRight - 1) * unit) / 2
          : center * scale
      // Legs can disappear against the floor. Test a longer crop against
      // actual pixels, requiring stronger evidence than a complete contour.
      // A short fragment alone never qualifies as a resolved head.
      for (const factor of color === 'red' ? [1, 1.3, 1.6] : [1]) {
        const size = height * factor
        if (size * 0.073 < unit || size > 220 || (factor > 1 && (top - 1) * unit + size > h * scale))
          continue
        const raw = this.person.score(
          rgba,
          w,
          h,
          color,
          color === 'red' ? headX / scale : center,
          (top - 1) * step,
          size / scale,
          narrowYellow ? 18 : undefined,
        )
        const partial = factor !== 1
        const threshold = narrowYellow || partial ? 3 : strict ? 2 : color === 'yellow' ? 1.75 : 0
        if (raw < threshold) continue
        const score = raw - (partial ? 1 : 0) - (strict ? 0.8 : 0)
        const candidate: Head = {
          score,
          signature: this.person.signature?.(),
          x: headX - 320,
          y: (top - 1) * unit + size * 0.1 - (h * scale) / 2,
          radius: size * 0.073,
          t,
        }
        this.retain(heads, candidate)
      }
    }
  }
}

function followUp(path: Head[], stop: number) {
  const land = path[stop]
  let hits = 0,
    count = 0,
    jitter = 0,
    corrections = 0
  let pivot = land,
    moving = false,
    dx = 0,
    dy = 0
  for (let i = stop; i < path.length && path[i].t - land.t <= FOLLOW_UP + TIME_EPSILON; i++) {
    const p = path[i]
    hits += Number(offset(p) <= p.radius)
    count++
    if (i >= stop + 2) {
      const a = path[i - 2],
        b = path[i - 1]
      const fraction = (b.t - a.t) / (p.t - a.t)
      jitter +=
        Math.hypot(b.x - a.x - (p.x - a.x) * fraction, b.y - a.y - (p.y - a.y) * fraction) / p.radius
    }
    const sx = p.x - pivot.x,
      sy = p.y - pivot.y
    if (Math.hypot(sx, sy) > Math.max(2, p.radius * 0.45)) {
      if (!moving || sx * dx + sy * dy < 0) corrections++
      moving = true
      dx = sx
      dy = sy
      pivot = p
    } else if (p.t - pivot.t > 0.07 + TIME_EPSILON) {
      moving = false
    }
  }
  return {
    tracking: Math.round((100 * hits) / count),
    jitter: Math.min(100, Math.round((100 * jitter) / Math.max(1, count - 2))),
    corrections,
  }
}

const TRACE_BEFORE = 0.6
const TRACE_AFTER = 0.45
const SPRAY_AFTER = 1.5
const MAX_TRACE_GAP = 0.075 + TIME_EPSILON
const MAX_FLICK = 0.45

// Keep real detections on either side of the landing, including the endpoints.
// At most 64 samples per event, even in very high frame-rate recordings.
function replayTrace(path: Head[], stop: number, frameHeight: number, duels: boolean): HeadSample[] {
  const time = path[stop].t
  let first = stop,
    last = stop
  while (first > 0 && time - path[first - 1].t <= TRACE_BEFORE + TIME_EPSILON) first--
  while (last + 1 < path.length && path[last + 1].t - time <= TRACE_AFTER + TIME_EPSILON) last++

  // Work with references. Allocate normalized samples only for the retained frames.
  const trace: Head[] = []
  const before = Math.min(36, stop - first)
  const after = Math.min(27, last - stop)
  for (let i = 0; i < before; i++) trace.push(path[first + Math.round((i * (stop - first)) / before)])
  trace.push(path[stop])
  for (let i = 1; i <= after; i++) trace.push(path[stop + Math.round((i * (last - stop)) / after)])

  // Keep following the same visible body beyond the short replay window.
  // A lost outline, sudden jump or different silhouette ends the spray trace.
  for (
    let i = last + 1;
    duels && i < path.length && path[i].t - time <= SPRAY_AFTER + TIME_EPSILON;
    i++
  ) {
    const prev = path[i - 1]
    const next = path[i]
    if (
      next.t - prev.t > MAX_TRACE_GAP ||
      distance(next, prev) > Math.max(10, 3 * prev.radius) ||
      !bodyMatches(prev, next)
    )
      break
    trace.push(next)
  }
  // Spend spare room first. Thin the tail from the end only as needed,
  // keeping the replay endpoint and every pre-landing sample. Never create
  // a gap that would strand a shot outside the interpolation window.
  let excess = trace.length - 64
  if (excess > 0) {
    let keep = trace.length - 1
    for (let i = keep - 1; i > before; i--) {
      if (excess && i !== before + after && trace[keep].t - trace[i - 1].t <= MAX_TRACE_GAP) {
        excess--
      } else trace[--keep] = trace[i]
    }
    trace.splice(before + 1, keep - before - 1)
    if (trace.length > 64) trace.length = 64
  }
  // Preserve a known disappearance even if the trace budget dropped the
  // first measurement after it. Track samples are references into path.
  let index = path.indexOf(trace[0], first)
  return trace.map((p) => {
    let visible: boolean | undefined
    while (path[index] !== p) {
      const evidence = path[++index].outlineVisible
      if (visible !== false && evidence !== undefined) visible = evidence
    }
    return {
      time: p.t,
      x: 0.5 + p.x / 640,
      y: 0.5 + p.y / frameHeight,
      radius: p.radius / 640,
      ...(visible !== undefined && { outlineVisible: visible }),
    }
  })
}

// Find the first pause or reversal in a rapid approach to center. A later
// correction must not hide an initial overshoot. Ignore lone jumps (cuts).
function measure(
  path: Head[],
  start: number,
  frameHeight: number,
  appeared: boolean,
  track: Track,
  duels: boolean,
): DetectedEvent | null {
  const a = path[start]
  const initial = offset(a)
  if (initial < Math.max(24, 3 * a.radius)) return null
  // A recoil kick can drift sideways before returning to an aligned head.
  // Allow three frames at 20 fps for the rise and one for a later start
  // on the return. A new target above or below center has no prior hold.
  if (Math.abs(a.x) < initial * 0.4 && initial <= 56) {
    for (let i = start - 1; i > 0 && a.t - path[i].t <= 0.2 + TIME_EPSILON; i--) {
      const prior = path[i]
      if (Math.abs(prior.x - path[i + 1].x) > Math.max(8, 2 * a.radius)) break
      if (
        offset(prior) <= Math.max(5, prior.radius) &&
        offset(path[i - 1]) <= Math.max(5, path[i - 1].radius)
      )
        return null
    }
  }
  let travel = 0,
    knownTravel = 0,
    cameraTravel = 0,
    largest = 0,
    peak = 0,
    secondPeak = 0
  for (let i = start + 1; i < path.length - 1; i++) {
    const prev = path[i - 1],
      p = path[i],
      dt = p.t - a.t
    if (dt > MAX_FLICK + TIME_EPSILON) return null
    const step = distance(prev, p)
    travel += step
    if (p.cameraShare !== undefined) {
      knownTravel += step
      cameraTravel += step * p.cameraShare
    }
    largest = Math.max(largest, step)
    const speed = step / (p.t - prev.t)
    secondPeak = Math.max(secondPeak, Math.min(speed, peak))
    peak = Math.max(peak, speed)
    // Look ahead at least 25ms when possible to tolerate pixel quantization
    // at high frame rates and avoid counting one identical frame as a stop.
    let j = i + 1
    while (j < path.length - 1 && path[j].t - p.t < 0.025 - TIME_EPSILON) j++
    const ahead = path[j]
    const approach = ((p.x - ahead.x) * a.x + (p.y - ahead.y) * a.y) / initial
    const next = path[i + 1]
    const immediate = ((p.x - next.x) * a.x + (p.y - next.y) * a.y) / initial
    // Some recorders repeat each frame twice. Compare the resumed motion
    // with the peak over the same number of moving intervals.
    const duplicate = distance(next, p) < 1.5
    const approachTime = ahead.t - (duplicate && j > i + 1 ? next.t : p.t)
    // A sweep that turns across the crosshair can lose all forward speed
    // without stopping. Allow a head radius of sideways noise.
    const lateral = ((p.x - next.x) * a.y - (p.y - next.y) * a.x) / initial
    if (
      Math.abs(lateral) > Math.max(p.radius, Math.abs(immediate), peak * (next.t - p.t) * 0.4) ||
      immediate > 2 ||
      approach / approachTime > peak * 0.13 ||
      immediate / (next.t - p.t) > peak * 0.13
    )
      continue

    // Compression can repeat a frame even as a sweep passes through center.
    // Before center, one resumed approach step suffices. At a crossing or
    // bend, require two fast steps in the same direction. Keep reversals.
    const resume = path[i + 2]
    if (duplicate && immediate >= -1 && resume && resume.t - p.t <= 0.105 + TIME_EPSILON) {
      const dx = next.x - resume.x,
        dy = next.y - resume.y
      const forward = (dx * a.x + dy * a.y) / initial
      const threshold = Math.max(p.radius, peak * (resume.t - next.t) * 0.45)
      if (offset(p) > p.radius && p.x * a.x + p.y * a.y > 0 && forward > threshold) continue
      const follow = path[i + 3]
      const resumedStep = Math.hypot(dx, dy)
      if (
        follow &&
        forward >= -1 &&
        resumedStep > threshold &&
        ((resume.x - follow.x) * dx + (resume.y - follow.y) * dy) / resumedStep >
          Math.max(p.radius, peak * (follow.t - resume.t) * 0.45)
      )
        continue
    }
    const displacement = distance(a, p)
    const along = (p.x * a.x + p.y * a.y) / initial
    const across = (p.x * a.y - p.y * a.x) / initial
    if (knownTravel >= travel * 0.68 && cameraTravel < knownTravel * 0.4) {
      track.rejection = 'Background motion was too small or opposed the approach'
      return null
    }
    if (
      dt < 0.035 - TIME_EPSILON ||
      largest > 0.85 * displacement ||
      // A cut can have a few pixels of drift on either side. Compare
      // velocities so a missed frame isn't itself evidence of a cut.
      (largest > 0.6 * displacement && peak > 4 * secondPeak) ||
      displacement < 18 ||
      displacement / dt < 90 ||
      offset(p) > Math.min(0.65 * initial, Math.max(26, 5 * p.radius)) ||
      Math.abs(across) > Math.max(1.5 * p.radius, Math.abs(along))
    )
      return null

    // After a long glide exceeds MAX_FLICK, later starts on the same
    // approach must not turn its final fraction into a flick. A new burst
    // can still qualify if the player pauses or accelerates from tracking.
    let before = start
    while (before > 0 && a.t - path[before].t < 0.065 - TIME_EPSILON) before--
    const prior = path[before]
    const leadIn = offset(prior) - initial
    if (leadIn > Math.max(2, ((a.t - prior.t) * displacement * 0.55) / dt)) return null
    if (!verifiedBody(path, i, start)) {
      track.rejection = 'Body shape or scale did not hold across frames'
      return null
    }

    const delay = Math.round((a.t - path[0].t) * 1000)
    // These are evidence bands, not calibrated probabilities. A weak silhouette,
    // missing observations and an abrupt scale change all lower confidence.
    const segment = path.slice(start, j + 1)
    const mean = segment.reduce((sum, h) => sum + (h.score ?? 0), 0) / segment.length
    const unstable = segment.some(
      (h, k) =>
        k > 0 &&
        (h.t - segment[k - 1].t > 0.085 || Math.abs(h.radius - segment[k - 1].radius) > p.radius * 0.45),
    )
    const confidence =
      mean < 0.25 || (unstable && mean < 0.85)
        ? 'low'
        : mean >= 1.25 && !unstable && segment.length >= 5
          ? 'high'
          : 'medium'
    return {
      confidence,
      signature: p.signature,
      ...(confidence === 'low' && { ignored: true }),
      time: p.t,
      outcome: offset(p) <= p.radius ? 'accurate' : along < 0 ? 'over' : 'under',
      direction: flickDirection(a.x, a.y),
      x: -p.x / 640,
      y: -p.y / frameHeight,
      reactionMs: appeared && delay >= 50 && delay <= 1000 ? delay : null,
      flickMs: Math.round(dt * 1000),
      smoothness: Math.min(100, Math.round((100 * displacement) / travel)),
      placement: (Math.abs(a.y) * 100) / frameHeight,
      trace: replayTrace(path, i, frameHeight, duels),
      ...followUp(path, i),
    }
  }
  return null
}

interface Track {
  // While unmatched, require local outline evidence on every skipped frame.
  outlineVisible?: boolean
  path: Head[]
  closest: Head
  frames: number
  start: number
  measured?: boolean
  rejection?: string
  appeared: boolean
  nextStart: number
  still: number
  edges: { x: SceneEdges; y: SceneEdges }
}

const MAX_TARGETS = 8
const STILL_X = 1
const STILL_Y = 2

// Sample the same edges at small displacements. Subtracting the paired
// intensities cancels brightness changes from flashes. A few moving pixels
// on one side of the screen cannot establish camera motion on their own.
class SceneEdges {
  private index = new Uint32Array(24 * 12)
  private contrast = new Int16Array(24 * 12)
  private count = 0
  private left = 0

  add(index: number, contrast: number, left: boolean) {
    this.index[this.count] = index
    this.contrast[this.count++] = contrast
    if (left) this.left++
  }

  cameraShare(pixels: Uint8ClampedArray, w: number, dx: number, dy: number) {
    const horizontal = Math.abs(dx) >= Math.abs(dy)
    const step = Math.max(Math.abs(dx), Math.abs(dy))
    if (
      // At 60 fps a three-pixel step is already 180 px/s. Check it against
      // the scene, leaving one- and two-pixel outline jitter unmeasured.
      step < 3 ||
      Math.abs(dx) > 54 ||
      Math.abs(dy) > (pixels.length * 24) / (w * w) ||
      this.count < 24 ||
      this.left < 6 ||
      this.count - this.left < 6
    )
      return
    const gap = 4 * Math.max(1, Math.round(w / 160)) * (horizontal ? 1 : w)
    const luma = (i: number) => (pixels[i] + 2 * pixels[i + 1] + pixels[i + 2]) >> 2
    const agreement = (x: number, y: number) => {
      const shift = 4 * (Math.round(x) + w * Math.round(y))
      let matches = 0
      for (let i = 0; i < this.count; i++) {
        const a = this.index[i] + shift
        if (Math.abs(luma(a) - luma(a + gap) - this.contrast[i]) <= 16) matches++
      }
      return matches / this.count
    }
    const scale = w / 640
    // Estimate how much of the observed approach is explained by the
    // camera. Probe both directions and include diagonal and axis-only pans.
    // Repeating scenery can match at several offsets. In a tie allow the
    // displacement closest to the target, or abstain on weak texture.
    const full = agreement(dx * scale, dy * scale)
    if (full >= 0.8) return 1
    const length = step * scale
    const samples = Math.min(28, Math.ceil(length))
    let best = full,
      share = 1
    for (let i = -samples; i < samples; i++) {
      const k = i / samples
      const sx = dx * k * scale,
        sy = dy * k * scale
      let score = agreement(sx, sy)
      if (Math.abs(horizontal ? sy : sx) >= 1)
        score = Math.max(score, agreement(horizontal ? sx : 0, horizontal ? 0 : sy))
      if (score > best || (score === best && k > share)) {
        best = score
        share = k
      }
    }
    return best >= 0.74 && (share > 0.4 || best > full + 0.12) ? share : undefined
  }
}

function matchCost(path: Head[], p: Head) {
  const last = path[path.length - 1]
  const elapsed = p.t - last.t
  const size = Math.abs(Math.log(p.radius / last.radius))
  const jump = distance(p, last)
  // Dense recordings can resolve a short fast swipe. Permit the extra
  // speed only between close observations, keeping the long-gap limit.
  const travelLimit = Math.max(elapsed * 2000, Math.min(96, elapsed * 3200))
  if (size > 0.48 || jump > travelLimit + last.radius) return Infinity
  // During a pan scale changes gradually. A sudden jump to a differently
  // sized contour is more likely to join two separate people into a flick.
  if (size > 0.32 && jump > 3 * Math.max(p.radius, last.radius)) return Infinity
  const prev = path[path.length - 2]
  if (!prev) return jump + 32 * size
  // Favor continuing the motion of an existing outline when two pass nearby.
  const ratio = Math.min(1.5, elapsed / (last.t - prev.t))
  const predicted = Math.hypot(
    p.x - last.x - (last.x - prev.x) * ratio,
    p.y - last.y - (last.y - prev.y) * ratio,
  )
  return 0.4 * jump + 0.6 * predicted + 32 * size
}

/** Consumes ordered, decoded RGBA frames. Only target coordinates are retained. */
export class Analyzer {
  private readonly color: Color
  private readonly outlines: Outlines
  private readonly events: { event: DetectedEvent; distance: number; decision?: DetectionDecision }[] =
    []
  private tracks: Track[] = []
  private height = 0
  private lastTime = -Infinity
  private texture = new Uint8Array(24 * 12 * 3)

  // Follow contrast on both sides of the screen. When the scene contains
  // enough stable edges, a target walking to center isn't a camera flick.
  // A row of horizontal stripes, for example, can only rule out a vertical
  // pan. Sparse or flat backgrounds give no evidence either way.
  private sceneStill(pixels: Uint8ClampedArray, w: number, h: number, edges: Track['edges']) {
    let edgesX = 0,
      edgesY = 0,
      changedX = 0,
      changedY = 0,
      index = 0
    const gap = Math.max(1, Math.round(w / 160))
    const luma = (i: number) => (pixels[i] + 2 * pixels[i + 1] + pixels[i + 2]) >> 2
    for (let y = 0; y < 12; y++) {
      const row = Math.floor(h * (0.24 + y * 0.034))
      for (let x = 0; x < 24; x++) {
        const col = Math.floor(w * ((x < 12 ? 0.12 : 0.62) + (x % 12) * 0.024))
        const a = luma(4 * (row * w + col))
        const b = luma(4 * (row * w + Math.min(w - 1, col + gap)))
        const c = luma(4 * (Math.min(h - 1, row + gap) * w + col))
        const prevA = this.texture[index],
          prevB = this.texture[index + 1],
          prevC = this.texture[index + 2]
        if (Math.abs(prevA - prevB) >= 22) {
          edgesX++
          if (Math.abs(prevA - a) + Math.abs(prevB - b) > 18) changedX++
        }
        if (Math.abs(prevA - prevC) >= 22) {
          edgesY++
          if (Math.abs(prevA - a) + Math.abs(prevC - c) > 18) changedY++
        }
        if (Math.abs(a - b) >= 22) edges.x.add(4 * (row * w + col), a - b, x < 12)
        if (Math.abs(a - c) >= 22) edges.y.add(4 * (row * w + col), a - c, x < 12)
        this.texture[index++] = a
        this.texture[index++] = b
        this.texture[index++] = c
      }
    }
    const horizontal = edgesX >= 24 && changedX <= edgesX * 0.18
    const vertical = edgesY >= 24 && changedY <= edgesY * 0.18
    return (horizontal ? STILL_X : 0) | (vertical ? STILL_Y : 0)
  }

  private readonly near: Encounter[] = []
  private verifiedHolds = 0

  /** Drop old holds that cannot reach a shot. Only revisit the unconfirmed
   * tail on the next pass. Out-of-order track endings can append earlier
   * targets, so search the sorted cue timestamps independently for each.
   * The worker provides every confirmed cue through the current scan. */
  pruneEncounters(cues: readonly number[]) {
    let pending = this.verifiedHolds
    let kept = pending
    for (let i = pending; i < this.near.length; i++) {
      const hold = this.near[i]
      // One more frame can confirm a drop up to 80 ms in the past.
      if (hold.time + 0.3 + 0.08 >= this.lastTime) {
        this.near[kept++] = hold
        continue
      }
      let lo = 0,
        hi = cues.length
      while (lo < hi) {
        const mid = (lo + hi) >>> 1
        if (cues[mid] < hold.time - 0.3) lo = mid + 1
        else hi = mid
      }
      if (lo === cues.length || cues[lo] > hold.time + 0.3) continue
      if (pending < kept) this.near[kept] = this.near[pending]
      this.near[pending++] = hold
      kept++
    }
    this.near.length = kept
    this.verifiedHolds = pending
  }

  constructor(
    color: Color,
    ignore: readonly Area[] = [],
    private readonly collectEncounters = false,
    private readonly audit?: (entry: DetectionDecision) => void,
  ) {
    this.color = color
    this.outlines = new Outlines(ignore)
  }

  push(
    timeSeconds: number,
    pixels: Uint8ClampedArray,
    width: number,
    height: number,
    candidates?: Uint8Array,
  ) {
    if (width <= 0 || height <= 0 || pixels.length !== width * height * 4) {
      throw new Error('Expected a complete RGBA frame.')
    }
    if (!Number.isFinite(timeSeconds) || timeSeconds <= this.lastTime) return 0
    const continuous =
      timeSeconds - this.lastTime <= MAX_TRACK_GAP && this.height === (640 * height) / width
    this.lastTime = timeSeconds
    this.tracks = this.tracks.filter((track) => {
      const last = track.path[track.path.length - 1]
      if (continuous && timeSeconds - last.t <= MAX_TRACK_GAP) return true
      this.flush(track)
      return false
    })
    this.height = (640 * height) / width

    // Track multiple outlines so a stationary distractor cannot monopolize
    // the detector. Limit candidate pairs even for a very noisy frame.
    const heads = this.outlines.detect(timeSeconds, pixels, width, height, this.color, candidates)
    // A flash or sudden loss of contrast is not a dropped video frame.
    // There is no way to verify identity across that discontinuity.
    if (this.outlines.obscured) {
      for (const track of this.tracks) {
        track.rejection = 'Flash, smoke or scene wash interrupted the track'
        this.flush(track)
      }
      this.tracks = []
      return 0
    }
    if (!heads.length && !this.tracks.length) return 0
    const edges = { x: new SceneEdges(), y: new SceneEdges() }
    const still = this.sceneStill(pixels, width, height, edges)
    if (heads.length > MAX_TARGETS) {
      heads.sort((a, b) => offset(a) - offset(b))
      heads.length = MAX_TARGETS
    }
    const pairs: { cost: number; track: Track; head: Head }[] = []
    for (const track of this.tracks) {
      // Across a gap in the outline, only count an axis as stationary
      // if it stayed that way on every intervening frame.
      track.still &= still
      for (const head of heads) {
        const cost = matchCost(track.path, head)
        if (Number.isFinite(cost)) pairs.push({ cost, track, head })
      }
    }
    pairs.sort((a, b) => a.cost - b.cost)
    const taken = new Set<Head>()
    for (const { track, head } of pairs) {
      const path = track.path
      const last = path[path.length - 1]
      if (taken.has(head) || last.t === timeSeconds) continue
      taken.add(head)
      const dx = head.x - last.x,
        dy = head.y - last.y
      const axis = Math.abs(dx) >= Math.abs(dy) ? STILL_X : STILL_Y
      const prior = axis === STILL_X ? track.edges.x : track.edges.y
      head.cameraShare = track.still & axis ? 0 : prior.cameraShare(pixels, width, dx, dy)
      track.edges = edges
      track.still = STILL_X | STILL_Y
      if (track.outlineVisible !== undefined) {
        head.outlineVisible =
          track.outlineVisible &&
          distance(last, head) <= 2 * Math.max(last.radius, head.radius) &&
          bodyMatches(last, head)
        track.outlineVisible = undefined
      }
      path.push(head)
      track.frames++
      if (offset(head) < offset(track.closest)) track.closest = head
      // Bound memory even if a target remains visible for an entire match.
      // Keep enough lookahead for a full flick and its follow-up movements.
      if (timeSeconds - path[0].t > 4)
        this.flush(track, timeSeconds - MAX_FLICK - (this.collectEncounters ? SPRAY_AFTER : TRACE_AFTER))
    }
    // A visible ally badge contradicts the track, unlike a missing frame.
    // Give visible enemies priority, then end only the closest matching
    // unmatched track per badge. Never join across a flickering badge.
    for (const ally of this.outlines.friendlies) {
      let index = -1,
        best = Infinity
      for (const [i, track] of this.tracks.entries()) {
        const last = track.path[track.path.length - 1]
        if (last.t === timeSeconds) continue
        const cost = matchCost(track.path, ally)
        if (cost >= best || !bodyMatches(last, ally)) continue
        index = i
        best = cost
      }
      if (index < 0) continue
      const [track] = this.tracks.splice(index, 1)
      track.rejection = 'Teammate marker interrupted the track'
      this.flush(track)
    }
    for (const track of this.tracks) {
      const last = track.path[track.path.length - 1]
      if (last.t !== timeSeconds && track.outlineVisible !== false)
        track.outlineVisible =
          timeSeconds - last.t < MAX_TRACE_GAP &&
          this.outlines.visibleAt(last, width, height, this.color)
    }
    // Reserve space for every new head. Matched tracks have the current
    // timestamp and sort last. Since heads is capped, only unmatched tracks
    // can be evicted. Keep the nearer ones when they were last seen together.
    const excess = this.tracks.length + heads.length - taken.size - MAX_TARGETS
    if (excess > 0) {
      this.tracks.sort((a, b) => {
        const lastA = a.path[a.path.length - 1]
        const lastB = b.path[b.path.length - 1]
        return lastA.t - lastB.t || offset(lastB) - offset(lastA)
      })
      for (const track of this.tracks.splice(0, excess)) this.flush(track)
    }
    for (const head of heads) {
      if (!taken.has(head)) {
        this.tracks.push({
          path: [head],
          start: head.t,
          closest: head,
          frames: 1,
          edges,
          appeared: continuous,
          nextStart: -Infinity,
          still: STILL_X | STILL_Y,
        })
      }
    }
    return heads.length
  }

  private decision(track: Track, p: Head, accepted: boolean, reason: string): DetectionDecision {
    return {
      time: p.t,
      start: track.start,
      end: track.path[track.path.length - 1].t,
      frames: track.frames,
      x: 0.5 + p.x / 640,
      y: 0.5 + p.y / this.height,
      signature: p.signature,
      accepted,
      reason,
    }
  }

  private flush(track: Track, before = Infinity) {
    const path = track.path
    // Angle holds can have an excellent view of a target but too little
    // travel to measure a flick. Keep a bounded trace for separate review.
    // Keep local minima during a long hold. An earlier, equally good
    // alignment must not hide the target at the time of a later shot.
    if (this.collectEncounters && path.length >= 2) {
      let best = -1
      let closest = 24
      let windowStart = path[0].t
      const keep = () => {
        if (best < 0 || this.near.length >= 10000) return
        const p = path[best]
        this.near.push({
          time: p.t,
          x: -p.x / 640,
          y: -p.y / this.height,
          trace: replayTrace(path, best, this.height, true),
        })
      }
      for (let i = 0; i < path.length && path[i].t < before; i++) {
        if (path[i].t - windowStart >= 0.25) {
          keep()
          windowStart = path[i].t
          best = -1
          closest = 24
        }
        const p = path[i]
        const gap = offset(p)
        if (gap >= closest || (p.score ?? 0) < 0.25) continue
        const supported = (q?: Head) =>
          q &&
          Math.abs(q.t - p.t) <= 0.105 &&
          distance(p, q) <= Math.max(14, 4 * p.radius) &&
          (q.score ?? 0) >= 0.25 &&
          bodyMatches(p, q)
        if (!supported(path[i - 1]) && !supported(path[i + 1])) continue
        best = i
        closest = gap
      }
      keep()
    }
    let i = 0
    for (; i < path.length - 2 && path[i].t < before - TIME_EPSILON; i++) {
      const a = path[i],
        b = path[i + 1]
      if (a.t < track.nextStart - TIME_EPSILON || offset(a) - offset(b) < Math.max(1, (b.t - a.t) * 70))
        continue
      const event = measure(
        path,
        i,
        this.height,
        track.appeared && track.nextStart === -Infinity,
        track,
        this.collectEncounters,
      )
      if (event) {
        // Compare distances in reference pixels. Stored x and y offsets use
        // different denominators, and the aspect ratio can change later.
        const decision =
          this.audit &&
          this.decision(
            track,
            path.find((p) => p.t === event.time)!,
            !event.ignored,
            event.ignored
              ? 'Low confidence, held for review'
              : 'Consistent body and rapid approach with a landing',
          )
        this.events.push({ event, decision, distance: Math.hypot(event.x * 640, event.y * this.height) })
        track.measured = true
        track.nextStart = event.time + FOLLOW_UP
      }
    }
    if (before === Infinity && !track.measured && this.audit) {
      const reason =
        track.rejection ??
        (track.frames < 4
          ? 'Too few observations to verify a flick'
          : offset(track.closest) > 26
            ? 'Target stayed away from the crosshair'
            : 'No distinct fast approach and stop')
      this.audit(this.decision(track, track.closest, false, reason))
    }
    if (before !== Infinity) {
      // The next event may need earlier observations for its replay. Retain
      // only that context, and never evaluate those starts a second time.
      track.nextStart = Math.max(track.nextStart, before)
      while (i > 0 && before - path[i - 1].t <= TRACE_BEFORE + TIME_EPSILON) i--
      path.splice(0, i)
      track.appeared = false
    }
  }

  /** Call after finish. Require independent evidence of firing near the
   * track. Skip isolated outlines and moments already scored as flicks. */
  encounters(events: DetectedEvent[], cues: number[]): Encounter[] {
    const encounters: Encounter[] = []
    // Use one separation window for both flicks and unscored encounters so
    // the tail of the same spray does not reappear as a second target.
    const separation = 0.7
    let shot = 0,
      flick = 0
    for (const target of this.near.sort((a, b) => a.time - b.time)) {
      while (cues[shot] < target.time - 0.3) shot++
      if (shot >= cues.length) break
      if (cues[shot] > target.time + 0.3) continue
      while (events[flick] && events[flick].time < target.time - separation) flick++
      if (events[flick] && events[flick].time <= target.time + separation) continue
      const prev = encounters.at(-1)
      if (prev && target.time - prev.time <= separation) {
        const gap = (e: Encounter) => Math.hypot(e.x * 640, e.y * this.height)
        if (
          gap(target) < gap(prev) ||
          (gap(target) === gap(prev) && target.trace.length > prev.trace.length)
        )
          encounters[encounters.length - 1] = target
      } else encounters.push(target)
    }
    return encounters
  }

  finish(): DetectedEvent[] {
    for (const track of this.tracks) this.flush(track)
    this.tracks = []
    this.events.sort((a, b) => a.event.time - b.event.time)
    // Several outlines can move toward center together during a camera pan.
    // Only retain the nearest landing for a single movement.
    const result: typeof this.events = []
    for (const landing of this.events) {
      const latest = result.at(-1)
      if (!latest || landing.event.time - latest.event.time > 0.18 + TIME_EPSILON) {
        result.push(landing)
      } else if (landing.distance < latest.distance) {
        result[result.length - 1] = landing
      }
    }
    if (this.audit) {
      const kept = new Set(result)
      for (const landing of this.events) {
        if (!landing.decision) continue
        this.audit(
          kept.has(landing)
            ? landing.decision
            : {
                ...landing.decision,
                accepted: false,
                reason: 'Another track landed closer during this movement',
              },
        )
        landing.decision = undefined
      }
    }
    return result.map(({ event }) => event)
  }
}
