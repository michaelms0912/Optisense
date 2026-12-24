import { flickDirection } from './fixes'
import { HeadSearch } from './headSearch'
import { PersonFilter } from './person'
import type { Area, Color, DetectedEvent, HeadSample } from './types'

// Subtracting fractional frame timestamps can move an exact boundary by a
// few ulps, e.g. 0.55 - 0.2 > 0.35. One nanosecond is below decoder precision.
const TIME_EPSILON = 1e-9
export const MAX_TRACK_GAP = 0.12 + TIME_EPSILON
const FOLLOW_UP = 0.35

// Distances in the detector are expressed in a 640-pixel-wide reference frame.
export interface Head {
  staticScene?: boolean
  score?: number
  signature?: string
  x: number
  y: number
  radius: number
  t: number
}

function distance(a: Head, b: Head): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

function offset(a: Head): number {
  return Math.hypot(a.x, a.y)
}

// Downsample only *after* checking chroma so thin, brightly colored contours
// survive. A 2px cell also bridges small holes left by video compression.
export class Outlines {
  private readonly search = new HeadSearch()
  private cells = new Uint8Array(0)
  private core = new Uint8Array(0)
  private seeds = new Uint32Array(0)
  private pixelCounts = new Uint16Array(0)
  private queue = new Uint32Array(0)
  private blocked = new Uint8Array(0)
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

  detect(t: number, rgba: Uint8ClampedArray, w: number, h: number, color: Color): Head[] {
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
    if (this.size !== w + 'x' + h) {
      this.size = w + 'x' + h
      this.block(w, h, step, cols, rows)
    }
    const { cells, core, seeds, pixelCounts, blocked } = this
    let starts = 0
    cells.fill(0)
    if (color === 'red') core.fill(0)
    pixelCounts.fill(0)
    const x0 = Math.floor(0.08 * w),
      y0 = Math.floor(0.13 * h),
      y1 = Math.ceil(0.84 * h)
    let count = 0,
      weak = 0
    for (let y = y0; y < y1; y++) {
      const row = (Math.floor(y / step) + 1) * cols + 1
      for (let x = x0, i = (y * w + x0) * 4; x < w - x0; x++, i += 4) {
        const r = rgba[i],
          g = rgba[i + 1],
          b = rgba[i + 2]
        if (r < 90 || rgba[i + 3] < 128) continue
        const matches =
          color === 'red'
            ? r - g > 27 && r - b > 16 && Math.abs(g - b) < 85
            : color === 'purple'
              ? b >= 130 && r - g > 32 && b - g > 50
              : g >= 110 && r - b > 40 && g - b > 40 && Math.abs(r - g) < 68
        if (matches) {
          const index = row + Math.floor(x / step)
          if (blocked[index]) continue
          // Keep weak boundary pixels connected after compression, but require
          // some distinctly colored outline within each component. Raising the
          // threshold on every pixel fragments large skins into small targets.
          const strong =
            color === 'red'
              ? (r >= 155 && r - Math.max(g, b) >= 70) ||
                // A dark but saturated edge survives shadow and compression.
                (r >= 110 && r - Math.max(g, b) >= 59 && r > 2 * Math.max(g, b))
              : color === 'yellow'
                ? r >= 125 && g >= 125 && Math.min(r, g) - b > 54
                : r >= 125 && b >= 150 && r - g > 35 && b - g > 54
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
    if (count < 6 || count > w * h * 0.12) return []

    const heads: Head[] = []
    this.components(heads, starts, rgba, w, h, color, t, step, cols, cells, false)
    if (color === 'red') this.components(heads, starts, rgba, w, h, color, t, step, cols, core, true)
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
    const { seeds, queue, pixelCounts } = this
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
    if (!strict) links.push(-2, 2)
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
      if (
        n < 7 ||
        strongCells < 2 ||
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
      let first = cols,
        last = 0,
        strongLeft = cols,
        strongRight = 0,
        shaftLeft = cols,
        shaftRight = 0,
        shaftBands = 0,
        baseLeft = cols,
        baseRight = 0
      for (let j = 0; j < n; j++) {
        const cell = queue[j]
        const depth = (Math.floor(cell / cols) - top) / (bottom - top)
        const x = cell % cols
        if (depth >= 0.85) {
          baseLeft = Math.min(baseLeft, x)
          baseRight = Math.max(baseRight, x)
        } else if (depth >= 0.35) {
          shaftLeft = Math.min(shaftLeft, x)
          shaftRight = Math.max(shaftRight, x)
          shaftBands |= 1 << Math.floor((depth - 0.35) * 8)
        }
        if (depth > 0.16) continue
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
      if (
        shaftBands === 0b1111 &&
        shaft * unit <= height * 0.14 &&
        last - first + 1 >= shaft * 1.6 &&
        baseRight - baseLeft + 1 >= shaft * 1.6
      )
        continue
      const center = ((first + last - 1) * step) / 2
      // A halo on one side of a compressed outline can shift the ring.
      // Refine only when the strong edge spans most of the head.
      const headX =
        strongRight > strongLeft && strongRight - strongLeft >= (last - first) * 0.6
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
        )
        const partial = factor !== 1
        if (raw < (partial ? 3 : strict ? 2 : 0)) continue
        const score = raw - (partial ? 1 : 0) - (strict ? 0.8 : 0)
        const candidate: Head = {
          score,
          signature: this.person.signature?.(),
          x: headX - 320,
          y: (top - 1) * unit + size * 0.1 - (h * scale) / 2,
          radius: size * 0.073,
          t,
        }
        const same = heads.findIndex(
          (other) => distance(other, candidate) < 3 * Math.max(other.radius, candidate.radius),
        )
        if (same < 0) heads.push(candidate)
        else if (score > (heads[same].score ?? 0)) heads[same] = candidate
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
const MAX_FLICK = 0.45

// Keep real detections on either side of the landing, including the endpoints.
// At most 64 samples per event, even in very high frame-rate recordings.
function replayTrace(path: Head[], stop: number, frameHeight: number): HeadSample[] {
  const time = path[stop].t
  let first = stop,
    last = stop
  while (first > 0 && time - path[first - 1].t <= TRACE_BEFORE + TIME_EPSILON) first--
  while (last + 1 < path.length && path[last + 1].t - time <= TRACE_AFTER + TIME_EPSILON) last++

  const trace: HeadSample[] = []
  function add(p: Head) {
    trace.push({ time: p.t, x: 0.5 + p.x / 640, y: 0.5 + p.y / frameHeight, radius: p.radius / 640 })
  }
  const before = Math.min(36, stop - first)
  const after = Math.min(27, last - stop)
  for (let i = 0; i < before; i++) add(path[first + Math.round((i * (stop - first)) / before)])
  add(path[stop])
  for (let i = 1; i <= after; i++) add(path[stop + Math.round((i * (last - stop)) / after)])
  return trace
}

// Find the first pause or reversal in a rapid approach to center. A later
// correction must not hide an initial overshoot. Ignore lone jumps (cuts).
function measure(
  path: Head[],
  start: number,
  frameHeight: number,
  appeared: boolean,
): DetectedEvent | null {
  const a = path[start]
  const initial = offset(a)
  if (initial < Math.max(24, 3 * a.radius)) return null
  let travel = 0,
    stillTravel = 0,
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
    if (p.staticScene) stillTravel += step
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

    // A short duplicate frame before the crosshair reaches a target is
    // common in compressed clips. Look for a continuation of the approach,
    // never skip a reversal or an actual center crossing.
    if (offset(p) > p.radius && p.x * a.x + p.y * a.y > 0 && immediate >= -1) {
      const resume = path[i + 2]
      if (
        resume &&
        resume.t - p.t <= 0.105 + TIME_EPSILON &&
        duplicate &&
        ((next.x - resume.x) * a.x + (next.y - resume.y) * a.y) / initial >
          Math.max(p.radius, peak * (resume.t - next.t) * 0.45)
      )
        continue
    }
    const displacement = distance(a, p)
    const along = (p.x * a.x + p.y * a.y) / initial
    const across = (p.x * a.y - p.y * a.x) / initial
    if (
      dt < 0.035 - TIME_EPSILON ||
      largest > 0.85 * displacement ||
      // A cut can have a few pixels of drift on either side. Compare
      // velocities so a missed frame isn't itself evidence of a cut.
      (largest > 0.6 * displacement && peak > 4 * secondPeak) ||
      stillTravel > travel * 0.8 ||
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
      trace: replayTrace(path, i, frameHeight),
      ...followUp(path, i),
    }
  }
  return null
}

interface Track {
  path: Head[]
  appeared: boolean
  nextStart: number
  still: number
}

const MAX_TARGETS = 8
const STILL_X = 1
const STILL_Y = 2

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
  private readonly events: { event: DetectedEvent; distance: number }[] = []
  private tracks: Track[] = []
  private height = 0
  private lastTime = -Infinity
  private texture = new Uint8Array(24 * 12 * 3)

  // Follow contrast on both sides of the screen. When the scene contains
  // enough stable edges, a target walking to center isn't a camera flick.
  // A row of horizontal stripes, for example, can only rule out a vertical
  // pan. Sparse or flat backgrounds give no evidence either way.
  private sceneStill(pixels: Uint8ClampedArray, w: number, h: number) {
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
        this.texture[index++] = a
        this.texture[index++] = b
        this.texture[index++] = c
      }
    }
    const horizontal = edgesX >= 24 && changedX <= edgesX * 0.18
    const vertical = edgesY >= 24 && changedY <= edgesY * 0.18
    return (horizontal ? STILL_X : 0) | (vertical ? STILL_Y : 0)
  }

  constructor(color: Color, ignore: readonly Area[] = []) {
    this.color = color
    this.outlines = new Outlines(ignore)
  }

  push(timeSeconds: number, pixels: Uint8ClampedArray, width: number, height: number) {
    if (width <= 0 || height <= 0 || pixels.length !== width * height * 4) {
      throw new Error('Expected a complete RGBA frame.')
    }
    if (!Number.isFinite(timeSeconds) || timeSeconds <= this.lastTime) return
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
    const heads = this.outlines.detect(timeSeconds, pixels, width, height, this.color)
    const still = heads.length || this.tracks.length ? this.sceneStill(pixels, width, height) : 0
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
      if (track.still) {
        const axis = Math.abs(head.x - last.x) >= Math.abs(head.y - last.y) ? STILL_X : STILL_Y
        head.staticScene = !!(track.still & axis)
      }
      track.still = STILL_X | STILL_Y
      path.push(head)
      // Bound memory even if a target remains visible for an entire match.
      // Keep enough lookahead for a full flick and its follow-up movements.
      if (timeSeconds - path[0].t > 4) this.flush(track, timeSeconds - MAX_FLICK - TRACE_AFTER)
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
          appeared: continuous,
          nextStart: -Infinity,
          still: STILL_X | STILL_Y,
        })
      }
    }
  }

  private flush(track: Track, before = Infinity) {
    const path = track.path
    let i = 0
    for (; i < path.length - 2 && path[i].t < before - TIME_EPSILON; i++) {
      const a = path[i],
        b = path[i + 1]
      if (a.t < track.nextStart - TIME_EPSILON || offset(a) - offset(b) < Math.max(1, (b.t - a.t) * 70))
        continue
      const event = measure(path, i, this.height, track.appeared && track.nextStart === -Infinity)
      if (event) {
        // Compare distances in reference pixels. Stored x and y offsets use
        // different denominators, and the aspect ratio can change later.
        this.events.push({ event, distance: Math.hypot(event.x * 640, event.y * this.height) })
        track.nextStart = event.time + FOLLOW_UP
      }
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
    return result.map(({ event }) => event)
  }
}
