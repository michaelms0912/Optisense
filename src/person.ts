import type { Color } from './types'
import { bias, weights } from './personWeights'

// A small histogram of oriented gradients. Each cell covers 1/10 of the
// candidate's height. Normalize the whole window so contrast alone can't
// turn a bright effect into a stronger match.
const W = 32
const H = 40
const BINS = 6
export class PersonFilter {
  private light = new Float32Array((W + 2) * (H + 2))
  private outline = new Float32Array((W + 2) * (H + 2))
  private features = new Float32Array((W / 4) * (H / 4) * BINS)

  // Coordinates are source pixels. The returned buffer is reused on the next call.
  describe(
    rgba: Uint8ClampedArray,
    w: number,
    h: number,
    color: Color,
    center: number,
    top: number,
    height: number,
    outlineFloor = 30,
  ) {
    const { light, outline, features } = this
    const stride = W + 2
    const step = height / H
    let p = 0
    for (let j = -1; j <= H; j++) {
      const y = Math.min(h - 1, Math.max(0, Math.floor(top + (j + 0.5) * step)))
      for (let i = -1; i <= W; i++) {
        const x = Math.min(w - 1, Math.max(0, Math.floor(center + (i + 0.5 - W / 2) * step)))
        const at = (y * w + x) * 4
        const r = rgba[at],
          g = rgba[at + 1],
          b = rgba[at + 2]
        light[p] = (r + g * 2 + b) * 0.25
        const strength =
          color === 'red'
            ? Math.min(r - g, r - b)
            : color === 'yellow'
              ? Math.min(r, g) - b
              : Math.min(r, b) - g
        outline[p++] = Math.min(100, Math.max(0, strength - outlineFloor))
      }
    }
    features.fill(0)
    for (let j = 0; j < H; j++) {
      for (let i = 0; i < W; i++) {
        const cell = ((j >> 2) * (W / 4) + (i >> 2)) * BINS
        p = (j + 1) * stride + i + 1
        const dx = light[p + 1] - light[p - 1]
        const dy = light[p + stride] - light[p - stride]
        const x = Math.abs(dx),
          y = Math.abs(dy)
        features[cell + (x > 2 * y ? 0 : y > 2 * x ? 1 : dx * dy > 0 ? 2 : 3)] += Math.min(120, x + y)
        features[cell + 4] += outline[p]
        features[cell + 5] +=
          Math.abs(outline[p + 1] - outline[p - 1]) + Math.abs(outline[p + stride] - outline[p - stride])
      }
    }
    let norm = 0
    for (let i = 0; i < features.length; i++) norm += features[i] * features[i]
    const scale = 1 / Math.sqrt(norm + 1)
    for (let i = 0; i < features.length; i++) features[i] *= scale
    return features
  }

  // Compress the last scored window into 20 cells of edge and outline strength.
  // Keep enough shape information for a conservative local similarity check.
  signature() {
    let key = ''
    for (let y = 0; y < 10; y += 2)
      for (let x = 0; x < 8; x += 2) {
        let edge = 0,
          color = 0
        for (const offset of [0, 1, 8, 9]) {
          const i = (y * 8 + x + offset) * BINS
          for (let b = 0; b < 4; b++) edge += this.features[i + b]
          color += this.features[i + 4] + this.features[i + 5]
        }
        key += Math.min(15, Math.round(edge * 11)).toString(16)
        key += Math.min(15, Math.round(color * 17)).toString(16)
      }
    return key
  }

  score(...args: Parameters<PersonFilter['describe']>) {
    const features = this.describe(...args)
    let result: number = bias
    for (let i = 0; i < features.length; i++) result += features[i] * weights[i]
    return result
  }
}
