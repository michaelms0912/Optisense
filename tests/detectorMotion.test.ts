import assert from 'node:assert/strict'
import test from 'node:test'
import { Analyzer, Outlines } from '../src/vision'
import type { Color } from '../src/types'

const colors = {
  red: [245, 35, 48, 255],
  yellow: [247, 223, 51, 255],
  purple: [190, 85, 240, 255],
}

function scene(color: Color, x: number, y: number, shift: number, light: number) {
  const frame = new Uint8ClampedArray(640 * 360 * 4)
  for (let v = 0; v < 360; v++) {
    for (let u = 0; u < 640; u++) {
      const column = u - shift + 100
      const shade = light + (column % 47 < 8 || column % 31 < 3 ? 54 : 135)
      const p = (v * 640 + u) * 4
      frame[p] = frame[p + 1] = frame[p + 2] = shade
      frame[p + 3] = 255
    }
  }
  for (let j = 0; j < 54; j++) {
    const half = j < 10 ? 4 : 10
    for (let i = -half; i < half; i++) {
      if (j === 0 || j === 10 || j === 53 || i === -half || i === half - 1)
        frame.set(colors[color], 4 * (640 * (175 + j + y) + 320 + x + i))
    }
  }
  return frame
}

for (const color of ['red', 'yellow', 'purple'] as const) {
  test(color + ' enemy motion during a slow strafe or flash is distinct from a camera flick', () => {
    for (const background of ['pan', 'drift', 'flash']) {
      const analyzer = new Analyzer(color)
      for (const [i, x] of [64, 64, 48, 32, 16, 0, 0, 0].entries()) {
        const shift = background === 'pan' ? x : background === 'drift' ? i * 2 : 0
        const light = background === 'flash' ? (i % 2) * 30 : 0
        const pixels = scene(color, x, 0, shift, light)
        analyzer.push(i / 30, pixels, 640, 360)
      }
      assert.equal(analyzer.finish().length, Number(background === 'pan'), background)
    }
  })
  test(color + ' a rapid vertical kick and return to an already aligned head is a correction', () => {
    for (const initial of [0, 40]) {
      const analyzer = new Analyzer(color)
      for (const [i, y] of [initial, initial, initial, 32, 22, 12, 0, 0, 0].entries()) {
        analyzer.push(i / 30, scene(color, 0, y, 0, 0), 640, 360)
      }
      assert.equal(analyzer.finish().length, Number(initial > 0))
    }
  })
}

for (const color of ['red', 'yellow', 'purple'] as const) {
  test(color + ' player checks reject isolated friendly marks and top-heavy or floor shapes', () => {
    const detector = new Outlines()
    const pixels = new Uint8ClampedArray(640 * 360 * 4)
    const box = (dx: number, dy: number, w: number, h: number, marker = false) => {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const edge = Math.min(x, y, w - 1 - x, h - 1 - y) < 2
          pixels.set(
            marker ? [55, 249, 204, 255] : edge ? colors[color] : [58, 69, 98, 255],
            4 * ((175 + dy + y) * 640 + 320 + dx + x),
          )
        }
      }
    }
    const detect = () => detector.detect(0, pixels, 640, 360, color)
    box(-5, 0, 10, 11)
    box(-9, 11, 18, 21)
    box(-8, 32, 7, 22)
    box(1, 32, 7, 22)
    assert.equal(detect().length, 1)
    box(-5, -8, 10, 5, true)
    assert.equal(detect().length, 0)
    // A cyan wall extends to either side of the head.
    box(-20, -8, 40, 5, true)
    assert.equal(detect().length, 1)
    for (const [cap, base, depth] of [
      [24, 18, 20],
      [10, 8, 20],
      [12, 38, 8],
    ]) {
      pixels.fill(0)
      box(-cap / 2, 0, cap, 12)
      box(-10, 12, 20, 22)
      box(-base / 2, 34, base, depth)
      assert.equal(detect().length, 0)
    }
  })
}
