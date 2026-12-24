import { base, forest as model } from './headWeights'
import { layers } from './headRank'

// Unpack signed int8 weights once, without loading an inference runtime.
const network = layers.map(({ bias, scale, weights }) => {
  const codes = atob(weights)
  const width = codes.length / bias.length
  const flat = Float32Array.from(codes, (c, i) => {
    const value = c.charCodeAt(0)
    return (value < 128 ? value : value - 256) * scale[Math.floor(i / width)]
  })
  return { bias, flat }
})
const forest = Int32Array.from(model)
const votes = Float32Array.from(model)

// A scale is expressed in head radii. Probe the background above the crown,
// both sides of the face and the upper body. All offsets are in source pixels.
const radii = [2.25, 3, 4, 5.5, 7.5, 10, 13.5, 18]
export function probes(radius: number, width: number) {
  const result = []
  for (let y = -2; y <= 9; y++)
    for (let x = -4; x <= 4; x++)
      for (let c = 0; c < 4; c++)
        result.push((Math.round(y * radius) * width + Math.round(x * radius)) * 4 + c)
  return Int32Array.from(result)
}

export interface Peak {
  x: number
  y: number
  r: number
  score: number
}

export class HeadSearch {
  field = new Uint8Array(0)
  private active = new Uint8Array(0)
  private offsets: Int32Array[] = []
  private width = 0
  private known = new Uint8Array(0)
  private input = new Float32Array(432)
  private hidden = network.map(({ bias }) => new Float32Array(bias.length))
  private source: Uint8ClampedArray = new Uint8ClampedArray(0)

  prepare(rgba: Uint8ClampedArray, w: number, h: number, sparse = false) {
    if (this.width !== w || this.field.length !== rgba.length) {
      this.width = w
      this.field = new Uint8Array(rgba.length)
      this.active = new Uint8Array(w * h)
      this.known = new Uint8Array(w * h)
      this.offsets = radii.map((r) => probes((r * w) / 640, w))
    }
    this.source = rgba
    if (sparse) {
      this.known.fill(0)
      return
    }
    for (let j = 1; j < h; j++) for (let x = 1; x < w; x++) this.sample((j * w + x) * 4)
  }

  private sample(i: number) {
    // Store 2x2 means at the pixel boundary. A single bright pixel in a
    // compressed frame should not dominate a window.
    const { field, source: rgba } = this
    const a = i - this.width * 4
    this.known[i >> 2] = 1
    const r = (rgba[i] + rgba[i - 4] + rgba[a] + rgba[a - 4]) >> 2
    const g = (rgba[i + 1] + rgba[i - 3] + rgba[a + 1] + rgba[a - 3]) >> 2
    const b = (rgba[i + 2] + rgba[i - 2] + rgba[a + 2] + rgba[a - 2]) >> 2
    field[i] = Math.max(0, r - Math.max(g, b))
    field[i + 1] = (r + g + g + b) >> 2
    field[i + 2] = (b - g + 256) >> 1
    field[i + 3] = (Math.abs(rgba[i + 1] - rgba[a - 3]) + Math.abs(rgba[i - 3] - rgba[a + 1])) >> 1
  }

  // Only the top proposals reach the small network. Center the brightness
  // channel so a dark room and a bright wall have a comparable scale.
  private rank(p: Peak) {
    const offsets = this.offsets[radii.findIndex((r) => (r * this.width) / 640 === p.r)]
    const { input, field } = this
    const origin = 4 * (p.y * this.width + p.x)
    let sum = 0
    for (let i = 0; i < input.length; i += 4) {
      const q = origin + offsets[i]
      if (!this.known[q >> 2]) this.sample(q)
      input[i] = Math.min(1, field[q] / 100)
      input[i + 1] = field[q + 1]
      sum += field[q + 1]
      input[i + 2] = (field[q + 2] - 128) / 32
      input[i + 3] = Math.min(1, field[q + 3] / 60)
    }
    for (let i = 1; i < input.length; i += 4) input[i] = (input[i] - sum / 108) / 80
    let signal = input
    for (let k = 0; k < network.length; k++) {
      const { bias, flat } = network[k]
      const result = this.hidden[k]
      let j = 0
      for (let i = 0; i < bias.length; i++) {
        let z = bias[i]
        for (let v = 0; v < signal.length; v++) z += signal[v] * flat[j++]
        result[i] = k === network.length - 1 ? z : Math.max(0, z)
      }
      signal = result
    }
    return signal[0]
  }

  private scan(
    w: number,
    h: number,
    seeds: Uint32Array,
    starts: number,
    cols: number,
    step: number,
    visit: (x: number, y: number, r: number, i: number, offsets: Int32Array) => void,
  ) {
    const { active } = this
    // Each anchor is a distinct strongly colored cell. Offer a narrow set
    // of possible head centers above it at each scale, once per location.
    active.fill(0)
    for (let k = 0; k < radii.length; k++) {
      const r = (radii[k] * w) / 640
      const dx = Math.max(1, Math.round(r * 0.8))
      const minY = Math.max(Math.floor(h * 0.13), Math.ceil(2 * r) + 1)
      const maxY = Math.min(Math.ceil(h * 0.84), h - Math.ceil(9 * r) - 1)
      const margin = Math.max(Math.floor(w * 0.08), Math.ceil(4 * r) + 1)
      const offsets = this.offsets[k]
      for (let j = 0; j < starts; j++) {
        const seed = seeds[j]
        const cx = ((seed % cols) - 0.5) * step
        const cy = (Math.floor(seed / cols) - 0.5) * step
        const x0 = Math.ceil(Math.max(cx - 1.9 * r, margin) / dx) * dx
        const x1 = Math.min(cx + 1.9 * r, w - margin)
        const y0 = Math.ceil(Math.max(cy - 4 * r, minY) / dx) * dx
        const y1 = Math.min(cy + r, maxY)
        for (let y = y0; y <= y1; y += dx) {
          for (let x = x0, i = y * w + x; x <= x1; x += dx, i += dx) {
            if (active[i] === k + 1) continue
            active[i] = k + 1
            visit(x, y, r, 4 * i, offsets)
          }
        }
      }
    }
  }

  find(
    w: number,
    h: number,
    seeds: Uint32Array,
    starts: number,
    cols: number,
    step: number,
    limit: number,
    mine = false,
  ) {
    const peaks: Peak[] = []
    const { field } = this
    this.scan(w, h, seeds, starts, cols, step, (x, y, r, i, offsets) => {
      let score = base
      let node = 0
      while (node < forest.length) {
        const feature = forest[node]
        if (feature < 0) {
          score += votes[node + 1]
          if (mine ? score < -6 : score < -1.8 || (node > 650 && score < -1.2)) return
          node = forest[node + 2]
        } else {
          const q = i + offsets[feature]
          if (!this.known[q >> 2]) this.sample(q & ~3)
          node = field[q] <= forest[node + 1] ? node + 3 : forest[node + 2]
        }
      }
      if (score >= limit) peaks.push({ x, y, r, score })
    })
    peaks.sort((a, b) => b.score - a.score)
    if (!mine) {
      if (peaks.length > 48) peaks.length = 48
      for (const p of peaks) p.score = (p.score + 0.5 * this.rank(p)) / 1.5
      peaks.sort((a, b) => b.score - a.score)
    }
    this.source = new Uint8ClampedArray(0)
    return peaks
  }
}
