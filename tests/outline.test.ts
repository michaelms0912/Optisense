import assert from 'node:assert/strict'
import test from 'node:test'
import { Outlines } from '../src/vision'
import type { Color } from '../src/types'

const colors: Record<Color, number[]> = {
  red: [245, 35, 48, 255],
  yellow: [247, 223, 51, 255],
  purple: [190, 85, 240, 255],
}

function scene(color: Color) {
  const frame = new Uint8ClampedArray(640 * 360 * 4)
  function paint(x: number, y: number, w: number, h: number, rgb: number[]) {
    for (let row = y; row < y + h; row++)
      for (let col = x; col < x + w; col++) frame.set(rgb, (row * 640 + col) * 4)
  }
  function panel(x: number, y: number, w: number, h: number) {
    paint(x, y, w, h, colors[color])
    paint(x + 2, y + 2, w - 4, h - 4, [58, 69, 98, 255])
  }
  return { paint, panel, detect: () => new Outlines().detect(0, frame, 640, 360, color) }
}

test('a wide lamp and base joined by a thin stem do not form a person', () => {
  for (const color of ['red', 'purple', 'yellow'] as const) {
    for (const dx of [0, 1]) {
      const { paint, panel, detect } = scene(color)
      paint(270, 145, 100, 110, [160, 170, 180, 255])
      // Subdued red scenery also enables the learned search in red mode.
      paint(280, 155, 12, 8, [142, 102, 107, 255])
      panel(314 + dx, 174, 13, 18)
      panel(318 + dx, 192, 5, 36)
      panel(311 + dx, 228, 19, 6)
      assert.deepEqual(detect(), [], color)
    }
  }
})

test('a washed-out yellow crown can bridge a short gap above the shoulders', () => {
  const { paint, panel, detect } = scene('yellow')
  panel(310, 184, 20, 16)
  panel(310, 200, 8, 30)
  panel(322, 200, 8, 30)
  const pale = [230, 213, 168, 255]
  paint(314, 174, 12, 2, pale)
  assert.deepEqual(detect(), [], 'a single row of cells should not bridge the gap')
  paint(314, 172, 12, 2, pale)
  const heads = detect()
  assert.equal(heads.length, 1)
  assert.ok(Math.hypot(heads[0].x, heads[0].y + 2) < 1)
})

test('the center of a large face cannot fall inside a masked region', () => {
  const frame = new Uint8ClampedArray(640 * 360 * 4)
  const mask = { x: 0.49, y: 0.49, width: 0.02, height: 0.02 }
  for (let row = 0; row < 162; row++) {
    const half = row < 30 ? 12 : 30
    for (let x = -half; x < half; x++) {
      if (row >= 3 && row < 159 && Math.abs(row - 30) >= 3 && x >= -half + 3 && x < half - 3) continue
      frame.set(colors.red, 4 * ((165 + row) * 640 + 320 + x))
    }
  }
  assert.equal(new Outlines().detect(0, frame, 640, 360, 'red').length, 1)
  assert.deepEqual(new Outlines([mask]).detect(0, frame, 640, 360, 'red'), [])
})

test('a few weak pixels cannot erase a well resolved outline at the crosshair', () => {
  const { paint, panel, detect } = scene('red')
  paint(0, 0, 640, 360, [103, 114, 133, 255])
  panel(329, 175, 10, 11)
  panel(325, 186, 18, 21)
  panel(326, 207, 7, 22)
  panel(335, 207, 7, 22)
  const clean = detect()
  assert.equal(clean.length, 1)
  paint(330, 174, 8, 1, [149, 100, 110, 255])
  const compressed = detect()
  assert.equal(compressed.length, 1)
  assert.equal(compressed[0].x, clean[0].x)
  assert.ok(Math.abs(compressed[0].y - clean[0].y) <= 2)
})
