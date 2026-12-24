import assert from 'node:assert/strict'
import test from 'node:test'
import { Analyzer } from '../src/vision'

interface Clip {
  fps?: number
  vertical?: boolean
  background?: 'stationary' | 'pan'
  missingFrame?: number
  switchTargetAt?: number
}

// Keep the same target path and vary a single property of the recording.
function analyze(
  positions: number[],
  { fps = 20, vertical, background, missingFrame, switchTargetAt }: Clip = {},
) {
  const analyzer = new Analyzer('red')
  const frame = new Uint8ClampedArray(640 * 360 * 4)
  for (const [i, position] of positions.entries()) {
    if (background) {
      const shift = background === 'pan' ? position : 0
      for (let y = 0; y < 360; y++) {
        for (let x = 0; x < 640; x++) {
          const shade = ((vertical ? y : x) + shift) % 18 < 9 ? 40 : 125
          const p = 4 * (640 * y + x)
          frame[p] = frame[p + 1] = frame[p + 2] = shade
          frame[p + 3] = 255
        }
      }
    } else frame.fill(0)
    if (i !== missingFrame) {
      const tall = switchTargetAt !== undefined && i >= switchTargetAt
      const height = tall ? 84 : 54
      const crown = tall ? 16 : 10
      const left = 320 + (vertical ? 0 : position)
      const top = 180 + (vertical ? position : 0) - crown / 2
      for (let y = 0; y < height; y++) {
        const half = y < crown ? (tall ? 6 : 4) : tall ? 16 : 10
        for (let x = -half; x < half; x++) {
          if (y === 0 || y === crown || y === height - 1 || x === -half || x === half - 1)
            frame.set([241, 31, 48, 255], 4 * (640 * (top + y) + left + x))
        }
      }
    }
    analyzer.push(i / fps, frame, 640, 360)
  }
  return analyzer.finish()
}

test('a long steady glide cannot be scored again from a later starting frame', () => {
  for (const fps of [20, 30, 60]) {
    const glide = Array.from({ length: fps + 1 }, (_, i) => Math.round(120 * (1 - i / fps)))
    assert.deepEqual(analyze([...glide, 0, 0, 0], { fps }), [])
  }
  // A new burst after tracking should still count.
  const tracking = Array.from({ length: 16 }, (_, i) => 176 - i * 6)
  assert.equal(analyze([...tracking, 80, 80, 60, 40, 20, 0, 0, 0])[0]?.outcome, 'accurate')
})

test('stationary edges distinguish target movement from a pan across a missed detection', () => {
  for (const vertical of [false, true]) {
    for (const fps of [15, 30]) {
      const clip = [60, 60, 40, 20, 0, 0, 0]
      const options = { fps, vertical, missingFrame: fps === 30 ? 3 : undefined }
      assert.deepEqual(analyze(clip, { ...options, background: 'stationary' }), [])
      assert.equal(analyze(clip, { ...options, background: 'pan' })[0]?.outcome, 'accurate')
    }
  }
})

test('one repeated frame before a fast continuation differs from a stop followed by a correction', () => {
  for (const fps of [20, 30]) {
    const approach = [80, 80, 60, 40, 20, 20]
    const results = analyze([...approach, 0, 0, 0], { fps })
    assert.deepEqual(
      results.map((e) => e.outcome),
      ['accurate'],
    )
    assert.equal(results[0].time, 6 / fps)
    assert.equal(analyze([...approach, 16, 10, 0, 0, 0], { fps })[0]?.outcome, 'under')
  }
})

test('doubling every recorded frame preserves deceleration through the center', () => {
  for (const stop of [0, -6]) {
    const positions = [80, 80, 60, 30, stop + 6, stop, stop, stop]
    const original = analyze(positions, { fps: 30 })
    const doubled = analyze(
      positions.flatMap((x) => [x, x]),
      { fps: 60 },
    )
    for (const result of [original, doubled]) {
      assert.equal(result.length, 1)
      assert.equal(result[0].time, 5 / 30)
      assert.equal(result[0].outcome, stop === 0 ? 'accurate' : 'over')
    }
  }
})

test('an isolated cut with drift or a jump to a larger target cannot complete a flick', () => {
  assert.deepEqual(analyze([80, 80, 74, 68, 8, 4, 0, 0]), [])
  const approach = [80, 80, 72, 52, 0, 0, 0]
  assert.equal(analyze(approach)[0]?.outcome, 'accurate')
  assert.deepEqual(analyze(approach, { switchTargetAt: 4 }), [])
})
