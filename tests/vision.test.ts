import assert from 'node:assert/strict'
import test from 'node:test'
import { Analyzer } from '../src/vision'
import type { Color } from '../src/types'

const rgb: Record<Color, number[]> = {
  red: [241, 31, 48, 255],
  purple: [187, 85, 237, 255],
  yellow: [243, 221, 42, 255],
}

function recording(color: Color = 'red', hz = 20, width = 640) {
  const detector = new Analyzer(color)
  const height = (width * 9) / 16
  const rgba = new Uint8ClampedArray(width * height * 4)
  let frame = 0

  function feed(x?: number | number[], y = 0, outline = color) {
    rgba.fill(0)
    for (const offset of x === undefined ? [] : [x].flat()) {
      // An upright contour with a narrower crown, shoulders and torso.
      for (let j = 0; j < 54; j++) {
        const half = j < 10 ? 4 : 10
        for (let i = -half; i < half; i++) {
          if (j !== 0 && j !== 10 && j !== 53 && i > -half && i < half - 1) continue
          const X = Math.floor(((320 + offset + i) * width) / 640)
          const Y = Math.floor(((180 + y - 5 + j) * width) / 640)
          rgba.set(rgb[outline], (X + Y * width) * 4)
        }
      }
    }
    detector.push(frame++ / hz, rgba, width, height)
  }

  function flick(from: number, to: number) {
    for (let i = 0; i < hz * 0.2; i++) feed()
    for (let i = 0; i < hz * 0.3; i++) feed(from)
    for (let i = 0; i <= hz * 0.2; i++) feed(from + ((to - from) * i) / (hz * 0.2))
    for (let i = 0; i < hz * 0.4; i++) feed(to)
  }
  return { detector, feed, flick }
}

test('measures first landing with consistent direction, units and chronology', () => {
  const { detector, flick } = recording()
  flick(80, -14)
  flick(-80, -14)
  flick(80, 0)
  const events = detector.finish()
  assert.deepEqual(
    events.map((e) => e.outcome),
    ['over', 'under', 'accurate'],
  )
  assert.deepEqual(
    events.map((e) => e.direction),
    ['right', 'left', 'right'],
  )
  assert.equal(events[0].x, 14 / 640)
  assert.equal(events[0].tracking, 0)
  assert.equal(events[2].tracking, 100)
  for (const e of events) {
    assert.equal(e.flickMs, 200)
    assert.equal(e.reactionMs, 300)
    assert.equal(e.smoothness, 100)
    assert.equal(e.jitter, 0)
    assert.equal(e.corrections, 0)
  }
  assert.deepEqual(detector.finish(), events)
})

test('detects each highlight color at other sample rates and frame sizes', () => {
  for (const [color, rate, width] of [
    ['red', 15, 640],
    ['purple', 30, 320],
    ['yellow', 60, 640],
    ['red', 120, 640],
  ] as const) {
    const { detector, flick } = recording(color, rate, width)
    flick(-80, 10)
    const events = detector.finish()
    assert.equal(events.length, 1)
    assert.equal(events[0].outcome, 'over')
    assert.equal(events[0].x, -10 / 640)
  }
})

test('preserves the overshoot when followed by corrections and jitter', () => {
  const { detector, feed } = recording()
  for (const x of [80, 80, 80, 50, 30, 8, -10, -5, 0, 4, 0, 3, 0, 0]) feed(x)
  const [event] = detector.finish()
  assert.equal(event.outcome, 'over')
  assert.equal(event.reactionMs, null) // already visible at the start
  assert.ok(event.corrections >= 2)
  assert.ok(event.jitter > 0)
  assert.ok(event.tracking > 0 && event.tracking < 100)
})

test('ignores still and distant targets, cuts, slow tracking and the wrong color', () => {
  const { detector, feed, flick } = recording()
  for (const x of [80, 80, 80, 0, 0, 0]) feed(x)
  for (const x of [80, 60, 40, 20, 0, 0]) feed(x, 0, 'purple')
  flick(160, 70)
  for (let x = 70; x >= 0; x -= 2) feed(x)
  for (const x of [0, 0, 0]) feed(x)
  assert.deepEqual(detector.finish(), [])
})

test('follows moving outlines despite a distractor and counts a pan once', () => {
  const { detector, feed } = recording()
  for (const x of [80, 80, 80, 60, 40, 20, 0, 0, 0, 0]) feed([x, x + 24, -35])
  const events = detector.finish()
  assert.equal(events.length, 1)
  assert.equal(events[0].outcome, 'accurate')
  assert.equal(events[0].direction, 'right')
})

test('keeps a continuous track across memory trims without repeating events', () => {
  const { detector, feed } = recording()
  for (let i = 0; i < 79; i++) feed(-80)
  for (const x of [-60, -40, -20, 12, 12, 12, 12]) feed(x)
  for (let i = 0; i < 100; i++) feed(12)
  const events = detector.finish()
  assert.equal(events.length, 1)
  assert.equal(events[0].outcome, 'over')
  assert.equal(events[0].reactionMs, null)
})
