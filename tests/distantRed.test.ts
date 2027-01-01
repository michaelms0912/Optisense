import assert from 'node:assert/strict'
import test from 'node:test'
import { Outlines } from '../src/vision'

function scene(x = 290, y = 160, sign = false) {
  const pixels = new Uint8ClampedArray(640 * 360 * 4)
  const put = (u: number, v: number, color: number[]) => pixels.set(color, (v * 640 + u) * 4)
  for (let u = 0; u < 640; u++) put(u, 0, [120, 120, 120, 255])
  for (let row = 1; row < 360; row++) pixels.copyWithin(row * 2560, 0, 2560)
  for (let row = 0; row < 16; row++) {
    const half = !sign && row < 3 ? 1 : 3
    for (let i = -half; i < half; i++) {
      const rim = i === -half || i === half - 1 || row === 0 || (!sign && row === 3) || row === 15
      put(x + i, y + row, rim ? [238, 32, 52, 255] : [42, 36, 52, 255])
    }
  }
  const badge = (u: number, v: number, size = 2) => {
    for (let i = 0; i < size; i++) for (let j = 0; j < size; j++) put(u + i, v + j, [252, 252, 252, 255])
  }
  return { pixels, badge }
}

test('a small red player recovers a single crown, respecting the ignored area', () => {
  const { pixels } = scene()
  const detector = new Outlines()
  const heads = detector.detect(0, pixels, 640, 360, 'red')
  assert.equal(heads.length, 1)
  assert.ok(Math.hypot(heads[0].x + 30, heads[0].y + 18) < 1)
  assert.ok(heads[0].radius < 2)
  assert.ok(heads[0].signature)
  const masked = new Outlines([{ x: 280 / 640, y: 150 / 360, width: 20 / 640, height: 40 / 360 }])
  assert.deepEqual(masked.detect(0, pixels, 640, 360, 'red'), [])
})

test('an isolated white ally marker excludes a small red costume but scenery and the crosshair do not', () => {
  const { pixels, badge } = scene()
  const detector = new Outlines()
  badge(290, 152)
  assert.deepEqual(detector.detect(0, pixels, 640, 360, 'red'), [])
  assert.equal(detector.friendlies.length, 1)
  badge(287, 145, 9)
  assert.equal(detector.detect(0.05, pixels, 640, 360, 'red').length, 1)
  assert.equal(detector.friendlies.length, 0)
  const crosshair = scene(320, 188)
  crosshair.badge(320, 180)
  assert.equal(detector.detect(0.1, crosshair.pixels, 640, 360, 'red').length, 1)
})

test('an equally tall hollow sign cannot extend the previous red player track', () => {
  const detector = new Outlines()
  assert.equal(detector.detect(0, scene().pixels, 640, 360, 'red').length, 1)
  assert.deepEqual(detector.detect(0.04, scene(290, 160, true).pixels, 640, 360, 'red'), [])
})
