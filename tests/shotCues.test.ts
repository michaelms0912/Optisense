import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ShotCues } from '../src/shotCues'

// Draw simple strokes in the HUD region. No recording or real glyphs required.
function hud(count: 10 | 11, reserve = true) {
  const frame = new Uint8ClampedArray(640 * 360 * 4)
  function bar(x: number, y: number, w: number, h: number) {
    for (let row = y; row < y + h; row++) {
      const start = (row * 640 + x) * 4
      frame.fill(255, start, start + w * 4)
    }
  }
  if (reserve) bar(485, 339, 8, 6)
  for (const x of [461, 472]) {
    if (x === 461 || count === 11) {
      bar(x + 5, 337, 2, 10)
      bar(x + 3, 337, 2, 2)
    } else {
      bar(x + 1, 337, 8, 1)
      bar(x + 1, 338, 2, 8)
      bar(x + 7, 338, 2, 8)
      bar(x + 1, 346, 8, 1)
    }
  }
  return frame
}

const before = hud(11)
const after = hud(10)
const blank = new Uint8ClampedArray(before.length)
function scan(frames: Uint8ClampedArray[], height = 360, fps = 20) {
  const cues = new ShotCues()
  frames.forEach((frame, i) => cues.push(i / fps, frame, 640, height))
  return cues.finish()
}

test('shot candidates point to the first frame of a confirmed one-round drop', () => {
  assert.deepEqual(scan([before, before, after, after, after, before, before]), [0.1])
  assert.deepEqual(scan([after, after, before, before]), []) // reload
  assert.deepEqual(scan([before, before, after, before, before]), []) // one-frame flicker
  assert.deepEqual(scan([before, before, after]), []) // no confirmation
})

test('shot cues require the standard HUD and neighboring readable frames', () => {
  const frames = [before, before, after, after]
  assert.deepEqual(scan(frames, 480), []) // 4:3
  assert.deepEqual(scan(frames, 360, 5), []) // gap
  assert.deepEqual(scan([before, before, blank, after, after]), [])
  assert.deepEqual(scan([hud(11, false), hud(11, false), hud(10, false), hud(10, false)]), [])
  const hidden = before.slice()
  for (let y = 337; y < 347; y++) {
    const x = (y * 640 + 472) * 4
    hidden.fill(0, x, x + 10 * 4)
  }
  assert.deepEqual(scan([before, before, hidden, hidden]), [])
})
