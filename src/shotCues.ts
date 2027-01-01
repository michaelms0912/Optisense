// Coarse digit shapes for the standard white ammo readout. Each number is
// stroke coverage (0–4) across the top, upper left/center/right, middle,
// lower left/center/right and bottom. Diagonals distinguish 1, 2, 4 and 7.
const shapes = [
  [4, 3, 0, 3, 0, 3, 0, 3, 4],
  [3, 1, 3, 0, 2, 0, 3, 0, 2],
  [4, 1, 0, 3, 2, 1, 2, 0, 4],
  [4, 1, 0, 3, 2, 1, 0, 3, 4],
  [2, 0, 3, 0, 2, 3, 2, 3, 1],
  [4, 3, 0, 0, 3, 1, 0, 3, 4],
  [2, 1, 2, 0, 4, 3, 0, 3, 4],
  [4, 1, 0, 3, 2, 0, 3, 0, 2],
  [4, 3, 0, 3, 4, 3, 0, 3, 4],
  [4, 3, 0, 3, 4, 0, 2, 1, 2],
]

function white(pixels: Uint8ClampedArray, x: number, y: number) {
  const i = (640 * y + x) * 4
  return Math.min(pixels[i], pixels[i + 1], pixels[i + 2])
}

function digit(pixels: Uint8ClampedArray, x: number, coverage: Float32Array, range = 130) {
  coverage.fill(0)
  let ink = 0
  for (let y = 0; y < 10; y++) {
    for (let col = 1; col < 10; col++) {
      const value = Math.min(1, Math.max(0, (white(pixels, x + col, 337 + y) - 100) / range))
      ink += value
      if (y === 0 || y === 9 || y === 4 || y === 5) {
        if (col < 3 || col > 7) continue
        if (y === 0 || y === 9) coverage[y === 0 ? 0 : 8] += (value * 4) / 5
        else coverage[4] += (value * 4) / 10
      } else {
        coverage[(y < 4 ? 1 : 5) + Math.floor((col - 1) / 3)] += (value * 4) / 9
      }
    }
  }
  if (ink < 3 && x === 461) return 0 // Only the tens place can be blank.
  if (ink < 16 || ink > 65) return -1
  let best = Infinity
  let second = Infinity
  let winner = -1
  for (let i = 0; i < shapes.length; i++) {
    let cost = 0
    for (let j = 0; j < coverage.length; j++) cost += (shapes[i][j] - coverage[j]) ** 2
    if (cost < best) {
      second = best
      best = cost
      winner = i
    } else if (cost < second) second = cost
  }
  return best < 5 && second - best > 1.5 ? winner : -1
}

// The low-ammo warning tints the last digit pink for several frames. Only
// adapt the contrast while following a known low counter, with a matching
// tint on both the number and reserve icon. Never infer a missing decrement.
function warningDigit(pixels: Uint8ClampedArray, coverage: Float32Array, previous: number) {
  // Check the reserve icon separately so colored scenery behind a white
  // readout cannot turn an uncertain shape into a shot.
  let tint = 0
  for (let y = 339; y <= 344; y++) {
    for (let x = 485; x < 493; x++) {
      const i = (640 * y + x) * 4
      tint += pixels[i] - (pixels[i + 1] + pixels[i + 2]) / 2
    }
  }
  if (tint < 48 * 30) return -1
  let peak = 0
  let pink = 0
  for (let y = 337; y < 347; y++) {
    for (let x = 473; x < 482; x++) {
      const i = (640 * y + x) * 4
      const low = Math.min(pixels[i + 1], pixels[i + 2])
      if (
        pixels[i] < 220 ||
        low < 135 ||
        pixels[i] - low < 25 ||
        Math.abs(pixels[i + 1] - pixels[i + 2]) > 40
      )
        continue
      pink++
      peak = Math.max(peak, low)
    }
  }
  if (pink < 8 || peak < 145) return -1
  // Keep the original ink floor and leave 10 levels of headroom for highlights.
  const value = digit(pixels, 472, coverage, peak - 10 - 100)
  return value === previous || value === previous - 1 ? value : -1
}

/** Only read the known HUD layout. Unknown, hidden or ambiguous counters
 * break the sequence instead of guessing through a reload or camera cut. */
function ammo(pixels: Uint8ClampedArray, coverage: Float32Array, previous: number) {
  // The reserve icon sits beside the units digit. Require contrast against
  // both sides to reject bright scenery and other text in the same area.
  let left = 0,
    right = 0,
    center = 0
  for (let y = 339; y <= 344; y++) {
    left += white(pixels, 484, y)
    right += white(pixels, 493, y)
    for (let x = 485; x < 493; x++) center += white(pixels, x, y)
  }
  if (center / 8 - Math.max(left, right) < 6 * 26) return -1
  const units = digit(pixels, 472, coverage)
  if (units < 0 && (previous < 0 || previous > 10)) return -1
  const tens = digit(pixels, 461, coverage)
  if (units < 0) return tens === 0 ? warningDigit(pixels, coverage, previous) : -1
  return tens < 0 ? -1 : 10 * tens + units
}

/** Suggest a frame only after a visible, one-round decrement is confirmed.
 * Keep these provisional readings separate from user-confirmed shots. */
export class ShotCues {
  private coverage = new Float32Array(9)
  private cues: number[] = []
  private last = -1
  private time = -Infinity
  private stable = false
  private pending = false

  push(time: number, pixels: Uint8ClampedArray, width: number, height: number) {
    const adjacent = time > this.time && time - this.time <= 0.08
    const count =
      width === 640 && height === 360 ? ammo(pixels, this.coverage, adjacent ? this.last : -1) : -1
    const same = adjacent && count >= 0 && count === this.last
    const drop = adjacent && count >= 0 && count === this.last - 1 && this.stable
    if (this.pending && (same || drop) && this.time - (this.cues.at(-1) ?? -Infinity) >= 0.04) {
      this.cues.push(this.time)
    }
    this.stable = same || drop
    this.pending = drop
    this.last = count
    this.time = time
  }

  get confirmed(): readonly number[] {
    return this.cues
  }

  finish() {
    return this.cues
  }
}
