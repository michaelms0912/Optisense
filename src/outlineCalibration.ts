// A recording owns one profile. Estimate exposure on a sparse grid and
// attenuation from the existing contour pass, without storing video frames.
// Do not let a flash, a solid wall or a single weak frame retune the clip.
export class OutlineCalibration {
  private light?: number
  private contrast?: number
  private hazeUntil = -Infinity
  private faintFrames = 0

  get shadow() {
    return Math.max(0, Math.min(1, (96 - (this.light ?? 96)) / 52))
  }

  get attenuation() {
    return Math.min(1, this.faintFrames / 2)
  }

  observeEdges(faint: number, vivid: number, area: number) {
    if (faint + vivid < 12 || faint + vivid > area * 0.012) return
    this.faintFrames = Math.min(4, Math.max(0, this.faintFrames + (faint > vivid * 3 ? 1 : -1)))
  }

  obscured(
    t: number,
    rgba: Uint8ClampedArray,
    w: number,
    h: number,
    blocked: Uint8Array,
    step: number,
    cols: number,
  ) {
    let total = 0,
      sum = 0,
      squares = 0,
      white = 0
    for (let y = 0; y < 24; y++) {
      const row = Math.floor(h * (0.16 + y * 0.028))
      const start = (Math.floor(row / step) + 1) * cols + 1
      for (let x = 0; x < 48; x++) {
        const col = Math.floor(w * (0.1 + x / 60))
        const i = (row * w + col) * 4
        if (rgba[i + 3] < 128 || blocked[start + Math.floor(col / step)]) continue
        const r = rgba[i],
          g = rgba[i + 1],
          b = rgba[i + 2]
        const l = (r + g * 2 + b) >> 2
        sum += l
        squares += l * l
        if (l >= 241 && Math.min(r, g, b) >= 220) white++
        total++
      }
    }
    if (total < 128) return false
    const mean = sum / total
    const contrast = Math.sqrt(Math.max(0, squares / total - mean * mean))
    if (white > total * 0.72) return true
    // Smoke can wipe out the background in a few frames while leaving
    // colored strokes in front. A uniformly lit practice room by itself
    // supplies no evidence of an occlusion.
    if (contrast < 8 && (this.contrast ?? 0) >= 32 && Math.abs(mean - this.light!) >= 34) {
      this.hazeUntil = t + 0.5
      this.contrast = contrast
    }
    if (contrast < 10 && t < this.hazeUntil) return true
    this.hazeUntil = -Infinity
    this.light = (this.light ?? mean) * 0.94 + mean * 0.06
    this.contrast = (this.contrast ?? contrast) * 0.8 + contrast * 0.2
    return false
  }
}
