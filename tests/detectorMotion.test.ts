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

// Move the background with the target horizontally, so these tests reach
// landing detection rather than the stationary-camera rejection.
type Point = [number, number]
function sweep(fps: number, path: Point[]) {
  const analyzer = new Analyzer('red')
  for (const [i, [x, y]] of path.entries()) analyzer.push(i / fps, scene('red', x, y, x, 0), 640, 360)
  return analyzer.finish()
}

for (const fps of [60, 120]) {
  test(`three-pixel approaches distinguish camera drift from real movement at ${fps} fps`, () => {
    function scan(background: (i: number, x: number) => number, outlineJitter = 0) {
      const analyzer = new Analyzer('red')
      for (let i = 0; i < 16; i++) {
        const x = Math.max(0, (12 - i) * 3)
        const outline = x + (i % 2) * outlineJitter
        analyzer.push(i / fps, scene('red', outline, 0, background(i, x), 0), 640, 360)
      }
      return analyzer.finish()
    }
    // A one-pixel drift is too slow even when it helps the approach.
    assert.deepEqual(
      scan((i) => -i),
      [],
    )
    assert.deepEqual(
      scan((i) => i),
      [],
    )
    for (const [outline, camera] of [
      [0, 0],
      [0, 1],
      [0, 2],
      [1, 0],
      [2, 0],
    ]) {
      const events = scan((i, x) => x + (i % 2) * camera, outline)
      assert.equal(events.length, 1)
      assert.equal(events[0].outcome, 'accurate')
      assert.equal(events[0].time, 12 / fps)
    }
  })
}

for (const fps of [20, 30, 60]) {
  test(`a repeated frame during a crossing or a turn is not a landing at ${fps} fps`, () => {
    const approach = [80, 64, 48, 32, 16, 0].map<Point>((x) => [x, 0])
    const through = [-16, -32, -48, -64].map<Point>((x) => [x, 0])
    const bend = [16, 32, 48, 64].map<Point>((y) => [0, y])
    assert.deepEqual(sweep(fps, [...approach, [0, 0], ...through]), [])
    assert.deepEqual(sweep(fps, [...approach, [0, 0], ...bend]), [])
    assert.deepEqual(sweep(fps, [...approach, [-16, 0], ...through]), [])

    const stop = sweep(fps, [...approach, [0, 0], [0, 0]])
    assert.equal(stop.length, 1)
    assert.equal(stop[0].outcome, 'accurate')
    const correction = sweep(fps, [...approach, [-16, 0], [-16, 0], [-4, 0], [8, 0], [8, 0]])
    assert.equal(correction.length, 1)
    assert.equal(correction[0].outcome, 'over')
    assert.equal(correction[0].time, 6 / fps)
  })

  test(`a kick with sideways drift needs a prior hold to count as recoil at ${fps} fps`, () => {
    const hold: Point[] = [
      [0, 0],
      [0, 0],
      [0, 0],
    ]
    for (const drift of [0, 1, -1]) {
      const rise: Point[] = [
        [6 * drift, 18],
        [12 * drift, 32],
        [16 * drift, 48],
      ]
      const fall: Point[] = [[12 * drift, 38], [6 * drift, 22], ...hold]
      assert.deepEqual(sweep(fps, [...hold, ...rise, ...fall]), [])
      const acquired = sweep(fps, [rise[2], rise[2], rise[2], ...fall])
      assert.equal(acquired.length, 1)
      assert.equal(acquired[0].direction, 'down')
      assert.equal(acquired[0].outcome, 'accurate')
    }
  })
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
