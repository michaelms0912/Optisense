import assert from 'node:assert/strict'
import test from 'node:test'
import { Analyzer, Outlines, type DetectionDecision, type Head } from '../src/vision'
import { verifiedBody } from '../src/bodyEvidence'

const red = [241, 31, 48, 255]
const dim = {
  red: [98, 28, 34, 255],
  purple: [87, 29, 112, 255],
  yellow: [91, 89, 64, 255],
}
const bright = {
  red,
  purple: [187, 85, 237, 255],
  yellow: [243, 221, 42, 255],
}

function image(gray?: number, shift = 0) {
  const pixels = new Uint8ClampedArray(640 * 360 * 4)
  for (let x = 0; x < 640; x++) {
    const u = x - shift + 500
    const v = gray ?? (u % 47 < 13 || u % 31 < 4 ? 28 : 136)
    pixels.set([v, v, v, 255], x * 4)
  }
  for (let y = 1; y < 360; y++) pixels.copyWithin(y * 2560, 0, 2560)
  return pixels
}

function target(pixels: Uint8ClampedArray, dx: number, color = red) {
  for (let y = 0; y < 54; y++) {
    const half = y < 10 ? 4 : 10
    for (let x = -half; x < half; x++) {
      if (y === 0 || y === 10 || y === 53 || x === -half || x === half - 1)
        pixels.set(color, ((175 + y) * 640 + 320 + dx + x) * 4)
    }
  }
}

test('recording-specific exposure and persistent weak chroma restore dim or faded contours', () => {
  for (const color of ['red', 'yellow', 'purple'] as const) {
    const weak = {
      red: [144, 76, 80, 255],
      purple: [109, 53, 136, 255],
      yellow: [135, 134, 110, 255],
    }[color]
    const pixels = image(108)
    target(pixels, 0, weak)
    const outlines = new Outlines()
    const count = (i: number) => outlines.detect(i / 30, pixels, 640, 360, color).length
    assert.deepEqual([count(0), count(1), count(2)], [0, 0, 1], color)
    assert.equal(new Outlines().detect(0, pixels, 640, 360, color).length, 0)
  }
  const muted = image(40)
  target(muted, 0, [151, 90, 95, 255])
  const profile = new Outlines()
  for (let i = 0; i < 6; i++) assert.deepEqual(profile.detect(i / 30, muted, 640, 360, 'red'), [])
  for (const background of [40, 108]) {
    const pixels = image(background)
    target(pixels, 0, [98, 28, 34, 255])
    assert.equal(new Outlines().detect(0, pixels, 640, 360, 'red').length, Number(background === 40))
  }
})

test('a camera moving against a target or too little to explain its approach is insufficient', () => {
  for (const share of [1, -1, 0.3]) {
    const rows: DetectionDecision[] = []
    const analyzer = new Analyzer('red', [], false, (d) => rows.push(d))
    for (const [i, x] of [80, 80, 60, 40, 20, 0, 0, 0].entries()) {
      const pixels = image(undefined, x * share)
      target(pixels, x)
      analyzer.push(i / 30, pixels, 640, 360)
    }
    assert.equal(analyzer.finish().length, Number(share === 1))
    analyzer.finish()
    assert.equal(rows.length, 1)
    assert.equal(rows[0].accepted, share === 1)
    if (share !== 1) assert.match(rows[0].reason, /Background motion/)
    assert.equal(rows[0].time, 5 / 30)
    assert.equal(rows[0].x, 0.5)
    assert.equal(rows[0].frames, 8)
    assert.equal(rows[0].start, 0)
    assert.equal(rows[0].end, 7 / 30)
    assert.match(rows[0].signature!, /^[0-9a-f]{40}$/)
  }
})

test('missing detections can be bridged while a bright flash or a sudden haze breaks identity', () => {
  for (const wash of [undefined, 255, 165]) {
    const rows: DetectionDecision[] = []
    const analyzer = new Analyzer('red', [], false, (d) => rows.push(d))
    for (const [i, x] of [80, 80, 60, 40, 20, 0, 0, 0].entries()) {
      const pixels = image(i === 3 ? wash : undefined, x)
      if (i !== 3 || wash !== undefined) target(pixels, x)
      analyzer.push(i / 30, pixels, 640, 360)
    }
    assert.equal(analyzer.finish().length, Number(wash === undefined))
    if (wash !== undefined) assert.match(rows[0].reason, /Flash, smoke/)
  }
})

test('a post with a top box and broad foot or stacked signs cannot supply a body', () => {
  for (const pieces of [
    [
      [12, 14],
      [22, 14],
      [6, 16],
      [24, 10],
    ],
    [
      [14, 10],
      [20, 22],
      [20, 22],
    ],
  ]) {
    for (const color of ['red', 'yellow', 'purple'] as const) {
      for (const tones of [dim, bright])
        for (const dx of [0, 1]) {
          const pixels = image(40)
          let top = 175
          for (const [width, height] of pieces) {
            for (let y = 0; y < height; y++)
              for (let x = 0; x < width; x++)
                if (x === 0 || y === 0 || x === width - 1 || y === height - 1)
                  pixels.set(tones[color], 4 * ((top + y) * 640 + 320 + dx - width / 2 + x))
            top += height
          }
          const outlines = new Outlines()
          for (let i = 0; i < 4; i++)
            assert.deepEqual(outlines.detect(i / 30, pixels, 640, 360, color), [], color + ' ' + dx)
        }
    }
  }
})

test('a landing needs a similar torso and lower body on approach and in a third frame', () => {
  const pixels = image(80)
  target(pixels, 0)
  const [first] = new Outlines().detect(0, pixels, 640, 360, 'red')
  const path: Head[] = [40, 20, 0, 0].map((x, i) => ({ ...first, t: i / 30, x }))
  assert.equal(verifiedBody(path, 2), true)
  path[0].signature = path[1].signature = first.signature!.slice(0, 8).padEnd(40, '0')
  assert.equal(verifiedBody(path, 2), false)
  path[1].signature = first.signature
  assert.equal(verifiedBody(path, 2), true)
  path[3].radius *= 1.5
  assert.equal(verifiedBody(path, 2), false)
})

test('the audit distinguishes a duplicate landing from an isolated shape and the retained flick', () => {
  const rows: DetectionDecision[] = []
  const detector = new Analyzer('red', [], false, (d) => rows.push(d))
  for (const [i, x] of [56, 56, 38, 20, 2, -16, -16, -16].entries()) {
    const pixels = image(80)
    target(pixels, x)
    target(pixels, x + 26)
    if (!i) target(pixels, -170)
    detector.push(i / 20, pixels, 640, 360)
  }
  assert.equal(detector.finish().length, 1)
  assert.equal(rows.length, 3)
  assert.equal(rows.filter((d) => d.accepted).length, 1)
  assert.equal(rows.find((d) => d.accepted)?.x, 0.5 + 10 / 640)
  assert.match(rows.find((d) => d.frames === 1)!.reason, /Too few/)
  assert.match(rows.find((d) => d.frames > 1 && !d.accepted)!.reason, /closer/)
})
