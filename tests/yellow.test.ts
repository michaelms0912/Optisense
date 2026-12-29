import assert from 'node:assert/strict'
import test from 'node:test'
import { Analyzer, Outlines } from '../src/vision'

function scene(outline: readonly number[], border: number) {
  const frame = new Uint8ClampedArray(640 * 360 * 4)
  const detector = new Outlines()
  function paint(x: number, y: number, w: number, h: number, rgb: readonly number[]) {
    for (let r = y; r < y + h; r++) {
      for (let c = x; c < x + w; c++) frame.set(rgb, 4 * (640 * r + c))
    }
  }
  function panel(x: number, y: number, w: number, h: number) {
    paint(x, y, w, h, outline)
    paint(x + border, y + border, w - 2 * border, h - 2 * border, [64, 52, 49, 255])
  }
  paint(270, 140, 100, 122, [75, 79, 74, 255])
  return { frame, paint, panel, detect: () => detector.detect(0, frame, 640, 360, 'yellow') }
}

test('a distant yellow outline needs a visible lower body below the rim', () => {
  const tone = [210, 205, 78, 255]
  const { paint, panel, detect } = scene(tone, 1)
  panel(318, 178, 4, 4)
  panel(315, 182, 10, 10)
  for (const x of [316, 321]) paint(x, 192, 1, 4, tone)
  assert.deepEqual(detect(), [], 'a floating bright shape has no lower silhouette')
  for (const x of [316, 321]) paint(x + 1, 192, 2, 8, [15, 17, 20, 255])
  const [head, extra] = detect()
  assert.ok(head && !extra)
  assert.ok(Math.hypot(head.x, head.y) < head.radius)
  paint(314, 177, 12, 6, [240, 118, 65, 255])
  paint(317, 177, 6, 5, [255, 244, 211, 255])
  assert.deepEqual(detect(), [], 'a hit flash obscures the head')
})

test('shadow and desaturation preserve a narrow yellow outline but reject orange scenery', () => {
  for (const [tone, expected] of [
    [[104, 100, 56, 255], 1],
    [[202, 198, 154, 255], 1],
    [[210, 133, 100, 255], 0],
  ] as const) {
    const { panel, detect } = scene(tone, 2)
    panel(315, 175, 10, 11)
    panel(311, 186, 18, 21)
    panel(312, 207, 7, 22)
    panel(321, 207, 7, 22)
    const heads = detect()
    assert.equal(heads.length, expected, String(tone))
    if (heads.length) assert.ok(Math.hypot(heads[0].x, heads[0].y) < 2)
  }
})

test('a late shot on a held angle stays reviewable without turning it into a flick', () => {
  const { frame, panel } = scene([202, 198, 154, 255], 2)
  panel(315, 175, 10, 11)
  panel(311, 186, 18, 21)
  panel(312, 207, 7, 22)
  panel(321, 207, 7, 22)
  const motion = new Analyzer('yellow', [], true)
  for (let i = 0; i < 22; i++) motion.push(i / 20, frame, 640, 360)
  const flicks = motion.finish()
  assert.deepEqual(flicks, [])
  assert.deepEqual(motion.encounters(flicks, []), [])
  const encounters = motion.encounters(flicks, [0.8, 0.9, 1])
  assert.equal(encounters.length, 1)
  assert.ok(encounters[0].trace.some((p) => p.time === 0.8))
})

test('faint wall color cannot extend the crown of a stronger yellow outline', () => {
  const { panel, paint, detect } = scene([104, 100, 56, 255], 2)
  panel(315, 175, 10, 11)
  panel(311, 186, 18, 21)
  panel(312, 207, 7, 22)
  panel(321, 207, 7, 22)
  paint(310, 163, 16, 12, [134, 131, 111, 255])
  const [head, duplicate] = detect()
  assert.ok(head && !duplicate)
  assert.ok(Math.hypot(head.x, head.y) < 2)
})

test('faded yellow shoulders can still join a fragmented head and legs', () => {
  const { panel, paint, detect } = scene([104, 100, 56, 255], 2)
  panel(315, 175, 10, 11)
  panel(311, 186, 18, 21)
  panel(312, 207, 7, 22)
  panel(321, 207, 7, 22)
  for (const x of [311, 327]) paint(x, 191, 2, 13, [104, 100, 80, 255])
  const [head, duplicate] = detect()
  assert.ok(head && !duplicate)
  assert.ok(Math.hypot(head.x, head.y) < 2)
})
