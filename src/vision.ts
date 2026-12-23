import { flickDirection } from './fixes'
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
    let count = 0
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
        }
      }
    }
    // A full-screen flash or tint cannot yield reliable positions.
    if (count < 6 || count > w * h * 0.12) return []

    const heads: Head[] = []
    this.components(heads, starts, rgba, w, h, color, t, step, cols, cells, false)
    if (color === 'red') this.components(heads, starts, rgba, w, h, color, t, step, cols, core, true)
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
            h.radius < other.radius * 0.7 &&
            (other.score ?? 0) > (h.score ?? 0) + 3
          )
        }),
    )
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
        strongRight = 0
      for (let j = 0; j < n; j++) {
        const cell = queue[j]
        if (Math.floor(cell / cols) - top > (bottom - top) * 0.16) continue
        const x = cell % cols
        first = Math.min(first, x)
        last = Math.max(last, x)
        if (cells[cell] & 2) {
          strongLeft = Math.min(strongLeft, x)
          strongRight = Math.max(strongRight, x)
        }
      }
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
    peak = 0
  for (let i = start + 1; i < path.length - 1; i++) {
    const prev = path[i - 1],
      p = path[i],
      dt = p.t - a.t
    if (dt > MAX_FLICK + TIME_EPSILON) return null
    const step = distance(prev, p)
    travel += step
    if (p.staticScene && p.t - prev.t <= 0.065) stillTravel += step
    largest = Math.max(largest, step)
    peak = Math.max(peak, step / (p.t - prev.t))
    // Look ahead at least 25ms when possible to tolerate pixel quantization
    // at high frame rates and avoid counting one identical frame as a stop.
    let j = i + 1
    while (j < path.length - 1 && path[j].t - p.t < 0.025 - TIME_EPSILON) j++
    const ahead = path[j]
    const approach = ((p.x - ahead.x) * a.x + (p.y - ahead.y) * a.y) / initial
    const next = path[i + 1]
    const immediate = ((p.x - next.x) * a.x + (p.y - next.y) * a.y) / initial
    // A sweep that turns across the crosshair can lose all forward speed
    // without stopping. Allow a head radius of sideways noise.
    const lateral = ((p.x - next.x) * a.y - (p.y - next.y) * a.x) / initial
    if (
      Math.abs(lateral) > Math.max(p.radius, Math.abs(immediate), peak * (next.t - p.t) * 0.4) ||
      immediate > 2 ||
      approach / (ahead.t - p.t) > peak * 0.13 ||
      immediate / (next.t - p.t) > peak * 0.13
    )
      continue

    // A short duplicate frame before the crosshair reaches a target is
    // common in compressed clips. Look for a continuation of the approach,
    // never skip a reversal or an actual center crossing.
    if (offset(p) > p.radius && p.x * a.x + p.y * a.y > 0 && immediate >= -1) {
      const resume = path[j + 1]
      if (
        resume &&
        resume.t - p.t <= 0.065 + TIME_EPSILON &&
        offset(resume) < offset(p) - Math.max(p.radius, peak * 0.01)
      )
        continue
    }
    const displacement = distance(a, p)
    const along = (p.x * a.x + p.y * a.y) / initial
    const across = (p.x * a.y - p.y * a.x) / initial
    if (
      dt < 0.035 - TIME_EPSILON ||
      largest > 0.85 * displacement ||
      stillTravel > travel * 0.8 ||
      displacement < 18 ||
      displacement / dt < 90 ||
      offset(p) > Math.min(0.65 * initial, Math.max(26, 5 * p.radius)) ||
      Math.abs(across) > Math.max(1.5 * p.radius, Math.abs(along))
    )
      return null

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
}

const MAX_TARGETS = 8

function matchCost(path: Head[], p: Head) {
  const last = path[path.length - 1]
  const elapsed = p.t - last.t
  const size = Math.abs(Math.log(p.radius / last.radius))
  const jump = distance(p, last)
  // Dense recordings can resolve a short fast swipe. Permit the extra
  // speed only between close observations, keeping the long-gap limit.
  const travelLimit = Math.max(elapsed * 2000, Math.min(96, elapsed * 3200))
  if (size > 0.48 || jump > travelLimit + last.radius) return Infinity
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
  private texture = new Uint8Array(24 * 12 * 2)

  // Follow contrast on both sides of the screen. When the scene contains
  // enough stable edges, a target walking to center isn't a camera flick.
  // Sparse or flat backgrounds give no evidence either way.
  private sceneStill(pixels: Uint8ClampedArray, w: number, h: number) {
    let edges = 0,
      changed = 0,
      index = 0
    for (let y = 0; y < 12; y++) {
      const row = Math.floor(h * (0.24 + y * 0.034)) * w
      for (let x = 0; x < 24; x++) {
        const col = Math.floor(w * ((x < 12 ? 0.12 : 0.62) + (x % 12) * 0.024))
        const pos = 4 * (row + col)
        const next = 4 * (row + Math.min(w - 1, col + Math.max(1, Math.round(w / 160))))
        const a = (pixels[pos] + 2 * pixels[pos + 1] + pixels[pos + 2]) >> 2
        const b = (pixels[next] + 2 * pixels[next + 1] + pixels[next + 2]) >> 2
        const prevA = this.texture[index],
          prevB = this.texture[index + 1]
        if (Math.abs(prevA - prevB) >= 22) {
          edges++
          if (Math.abs(prevA - a) + Math.abs(prevB - b) > 18) changed++
        }
        this.texture[index++] = a
        this.texture[index++] = b
      }
    }
    return edges >= 24 && changed <= edges * 0.09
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
    if (heads.length || this.tracks.length) {
      const still = this.sceneStill(pixels, width, height)
      if (continuous && still) for (const head of heads) head.staticScene = true
    }
    if (heads.length > MAX_TARGETS) {
      heads.sort((a, b) => offset(a) - offset(b))
      heads.length = MAX_TARGETS
    }
    const pairs: { cost: number; track: Track; head: Head }[] = []
    for (const track of this.tracks) {
      for (const head of heads) {
        const cost = matchCost(track.path, head)
        if (Number.isFinite(cost)) pairs.push({ cost, track, head })
      }
    }
    pairs.sort((a, b) => a.cost - b.cost)
    const taken = new Set<Head>()
    for (const { track, head } of pairs) {
      const path = track.path
      if (taken.has(head) || path[path.length - 1].t === timeSeconds) continue
      taken.add(head)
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
        this.tracks.push({ path: [head], appeared: continuous, nextStart: -Infinity })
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
