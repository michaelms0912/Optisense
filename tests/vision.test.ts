import assert from 'node:assert/strict'
import test from 'node:test'
import { shotHead } from '../src/duelLogic'
import { Analyzer, Outlines } from '../src/vision'
import type { Area, Color } from '../src/types'

const rgb: Record<Color, number[]> = {
  red: [241, 31, 48, 255],
  purple: [187, 85, 237, 255],
  yellow: [243, 221, 42, 255],
}

function recording(
  color: Color = 'red',
  hz = 20,
  width = 640,
  filled = false,
  ignore: Area[] = [],
  duels = false,
) {
  const detector = new Analyzer(color, ignore, duels)
  const height = (width * 9) / 16
  const rgba = new Uint8ClampedArray(width * height * 4)
  let frame = 0

  function feed(x?: number | number[], y: number | number[] = 0, outline = color) {
    rgba.fill(0)
    const positions = x === undefined ? [] : [x].flat()
    for (const [index, offset] of positions.entries()) {
      const vertical = Array.isArray(y) ? y[index] : y
      // An upright contour with a narrower crown, shoulders and torso.
      for (let j = 0; j < 54; j++) {
        const half = j < 10 ? 4 : 10
        for (let i = -half; i < half; i++) {
          if (!filled && j !== 0 && j !== 10 && j !== 53 && i > -half && i < half - 1) continue
          const X = Math.floor(((320 + offset + i) * width) / 640)
          const Y = Math.floor(((180 + vertical - 5 + j) * width) / 640)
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

test('ignores a filled spectator silhouette following the same path as a thin red outline', () => {
  for (const filled of [false, true]) {
    const { detector, flick } = recording('red', 60, 640, filled)
    flick(-80, 10)
    assert.equal(detector.finish().length, filled ? 0 : 1)
  }
})

test('a small red shape with an unresolved head cannot become a scored flick', () => {
  const detector = new Analyzer('red')
  for (const [i, x] of [80, 80, 60, 40, 20, 0, 0, 0].entries()) {
    const pixels = new Uint8ClampedArray(640 * 360 * 4)
    for (let y = 178; y < 198; y++) {
      for (let col = 316 + x; col < 324 + x; col++) {
        if (y === 178 || y === 197 || col === 316 + x || col === 323 + x)
          pixels.set(rgb.red, 4 * (y * 640 + col))
      }
    }
    detector.push(i / 20, pixels, 640, 360)
  }
  assert.deepEqual(detector.finish(), [])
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

test('a target turning across the crosshair at full speed has no landing', () => {
  for (const turn of [0, 20]) {
    const { detector, feed } = recording()
    for (let x = 80; x >= turn; x -= 20) feed(x)
    for (const y of [20, 40, 60]) feed(turn, y)
    assert.deepEqual(detector.finish(), [])
  }
})

test('follows moving outlines despite a distractor and counts a pan once', () => {
  const { detector, feed } = recording()
  for (const x of [80, 80, 80, 60, 40, 20, 0, 0, 0, 0]) feed([x, x + 24, -35])
  const events = detector.finish()
  assert.equal(events.length, 1)
  assert.equal(events[0].outcome, 'accurate')
  assert.equal(events[0].direction, 'right')
})

test('a pan across two targets uses pixel distance to pick the closer landing', () => {
  const { detector, feed } = recording()
  for (const x of [56, 56, 38, 20, 2, -16, -16, -16]) feed([x, x + 26], [0, 10])
  const events = detector.finish()
  // A 10 px horizontal and 10 px vertical error is closer than 16 px horizontally.
  assert.equal(events.length, 1)
  assert.equal(events[0].outcome, 'under')
  assert.equal(events[0].x, -10 / 640)
})

test('the 120 ms tracking limit is independent of the clip start time', () => {
  for (const hz of [25, 24]) {
    for (const padding of [0, 1]) {
      const { detector, feed } = recording('red', hz)
      if (padding) feed()
      // Two missing frames separate the detections by 120 ms at 25 Hz or 125 ms at 24 Hz.
      for (const x of [80, 60, undefined, undefined, 20, 0, 0, 0]) feed(x)
      assert.equal(detector.finish().length, hz === 25 ? 1 : 0)
    }
  }
})

test('a 450 ms flick keeps its full duration and never invents a reaction delay', () => {
  for (const padding of [1, 2]) {
    const { detector, feed } = recording()
    for (let i = 0; i < padding; i++) feed()
    for (const x of [90, 80, 70, 60, 50, 40, 30, 20, 10, 0, 0, 0]) feed(x)
    const [event] = detector.finish()
    assert.equal(event.flickMs, 450)
    assert.equal(event.reactionMs, null)
  }
})

test('corrections exactly 350 ms after landing count regardless of clip start time', () => {
  for (const padding of [0, 1]) {
    const { detector, feed } = recording()
    if (padding) feed()
    for (const x of [80, 60, 40, 20, 0, 0, 0, 0, 0, 0, 0, 14]) feed(x)
    const [event] = detector.finish()
    assert.equal(event.corrections, 1)
    assert.equal(event.tracking, 88)
  }
})

test('a full tracker admits a new target immediately and keeps the previous landing', () => {
  const { detector, feed } = recording()
  const scenery = [-250, -220, -190, -160, -130, -100, 230]
  for (const x of [-70, -70, -50, -30, -10, 0, 0]) feed([...scenery, x])
  // The old target vanishes. The new one is too far away to continue its track.
  for (const x of [130, 130, 130, 110, 90, 70, 50, 30, 10, 0, 0]) feed([...scenery, x])
  const events = detector.finish()
  assert.deepEqual(
    events.map((e) => e.direction),
    ['left', 'right'],
  )
  assert.equal(events[0].trace!.at(-1)!.time, 6 / 20)
  assert.equal(events[1].trace![0].time, 7 / 20)
  assert.equal(events[1].reactionMs, 100)
})

test('capacity pressure preserves a nearer track across a one-frame gap', () => {
  const { detector, feed } = recording()
  const scenery = [-210, -180, -150, -120, -90, -60]
  feed([...scenery, -240, -30])
  feed([...scenery, 140])
  for (const x of [-30, -30, -20, -10, 0, 0]) feed([...scenery, 140, x])
  const [event] = detector.finish()
  assert.deepEqual(
    event.trace!.slice(0, 2).map((p) => p.time),
    [0, 2 / 20],
  )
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

test('head trace follows the chosen outline from approach through landing and corrections', () => {
  const { detector, feed } = recording()
  // A second, stationary outline stays visible while the tracked one moves.
  const positions = [80, 80, 80, 60, 40, 20, -8, -8, -8, -2, 0, 0]
  for (const x of positions) feed([x, -70])
  const [event] = detector.finish()
  const trace = event.trace!
  assert.equal(trace.length, positions.length)
  for (const [index, p] of trace.entries()) {
    assert.equal(p.time, index / 20)
    assert.equal(p.x, 0.5 + positions[index] / 640)
    assert.ok(Math.abs(p.y - 0.5) < 1 / 360)
    assert.ok(p.radius > 3 / 640 && p.radius < 5 / 640)
  }
  const landing = trace.find((p) => p.time === event.time)!
  assert.equal(landing.x, 0.5 - event.x)
  assert.equal(landing.y, 0.5 - event.y)
})

test('head trace is bounded to measured timestamps and retains its landing at 120 fps', () => {
  const { detector, feed } = recording('red', 120)
  for (let i = 0; i < 120; i++) feed(-80)
  for (let i = 1; i <= 24; i++) feed(-80 + (90 * i) / 24)
  for (let i = 0; i < 80; i++) feed(10)
  const [event] = detector.finish()
  const trace = event.trace!
  assert.equal(trace.length, 64)
  assert.equal(trace.filter((p) => p.time === event.time).length, 1)
  assert.ok(Math.abs(trace[0].time - (event.time - 0.6)) < 1e-8)
  assert.ok(Math.abs(trace.at(-1)!.time - (event.time + 0.45)) < 1e-8)
  for (const [i, p] of trace.entries()) {
    assert.ok(i === 0 || p.time > trace[i - 1].time)
    assert.ok(Math.abs(Math.round(p.time * 120) - p.time * 120) < 1e-8)
  }
})

test('duel traces cover sustained fire without changing the flick or its approach', () => {
  for (const fps of [20, 30, 60, 120]) {
    function review(duels: boolean) {
      const { detector, flick, feed } = recording('red', fps, 640, false, [], duels)
      flick(80, 0)
      for (let i = 0; i < 1.3 * fps; i++) feed(0)
      return detector.finish()[0]
    }
    const baseline = review(false)
    const event = review(true)
    const trace = event.trace!
    assert.deepEqual({ ...event, trace: undefined }, { ...baseline, trace: undefined })
    const approach = (p: { time: number }) => p.time <= event.time
    assert.deepEqual(trace.filter(approach), baseline.trace!.filter(approach))
    assert.ok(trace.length <= 64)
    assert.ok(trace.some((p) => p.time === baseline.trace!.at(-1)!.time))
    assert.ok(Math.abs(trace.at(-1)!.time - event.time - 1.5) < 1e-8)
    for (const [i, p] of trace.entries()) {
      assert.ok(Math.abs(Math.round(p.time * fps) - p.time * fps) < 1e-8)
      if (i) assert.ok(p.time > trace[i - 1].time && p.time - trace[i - 1].time <= 0.075000001)
    }
    for (let shot = 0; shot < 15; shot++) assert.ok(shotHead(event, event.time + 0.05 + shot / 10))
  }
})

test('a missing outline or abrupt target change ends the extended spray track', () => {
  for (const jump of [undefined, 35]) {
    const { detector, flick, feed } = recording('red', 20, 640, false, [], true)
    flick(80, 0)
    feed(0)
    feed(jump)
    for (let i = 0; i < 20; i++) feed(jump ?? 0)
    const [event] = detector.finish()
    assert.ok(Math.abs(event.trace!.at(-1)!.time - event.time - 0.45) < 1e-8)
    assert.equal(shotHead(event, event.time + 0.65), undefined)
  }
})

test('long angle holds retain post-shot observations without becoming flicks', () => {
  const { detector, feed } = recording('red', 20, 640, false, [], true)
  for (let i = 0; i < 120; i++) feed(0)
  const events = detector.finish()
  assert.equal(events.length, 0)
  const [hold] = detector.encounters(events, [3.1, 3.2, 3.3, 3.4])
  assert.ok(shotHead(hold, 3.1))
  assert.ok(shotHead(hold, 4.25))
})

test('discarding old holds during a scan preserves late shot confirmations and long sprays', () => {
  function analyze(trim: boolean) {
    const { detector, feed } = recording('red', 20, 640, false, [], true)
    const shots = [0.45, 0.6, 4.95, 5.05, 9.2, 9.35]
    for (let i = 0; i < 200; i++) {
      feed(i % 15 < 11 ? 0 : undefined)
      if (trim && i % 10 === 0) detector.pruneEncounters(shots.filter((t) => t <= i / 20 - 0.08))
    }
    const events = detector.finish()
    return detector.encounters(events, shots)
  }
  const full = analyze(false)
  assert.ok(full.length >= 3)
  assert.deepEqual(analyze(true), full)
})

test('a flick just after a memory trim keeps the whole visible pre-roll without duplicating frames', () => {
  const { detector, feed } = recording()
  for (let i = 0; i < 65; i++) feed(-80)
  for (const x of [-60, -40, -20, 10]) feed(x)
  for (let i = 0; i < 125; i++) feed(10)
  const events = detector.finish()
  assert.equal(events.length, 1)
  const trace = events[0].trace!
  assert.equal(trace.length, 22)
  assert.equal(trace[0].time, 56 / 20)
  assert.equal(trace.at(-1)!.time, 77 / 20)
  assert.deepEqual(
    trace.map((p) => p.time),
    Array.from({ length: 22 }, (_, i) => (56 + i) / 20),
  )
})

test('red detection rejects muted scenery while retaining weak edges linked to red pixels', () => {
  for (const strong of [false, true]) {
    const a = new Analyzer('red')
    let index = 0
    for (const x of [80, 80, 60, 40, 20, 0, 0, 0]) {
      const frame = new Uint8ClampedArray(640 * 360 * 4)
      for (let row = 175; row < 229; row++) {
        const half = row < 185 ? 4 : 10
        for (let col = 320 + x - half; col < 320 + x + half; col++) {
          if (
            row !== 175 &&
            row !== 185 &&
            row !== 228 &&
            col !== 320 + x - half &&
            col !== 319 + x + half
          )
            continue
          const isSeed = strong && row === 175 && col >= 316 + x && col < 324 + x
          frame.set(isSeed ? rgb.red : [151, 90, 95, 255], 4 * (row * 640 + col))
        }
      }
      a.push(index++ / 20, frame, 640, 360)
    }
    assert.equal(a.finish().length, strong ? 1 : 0)
  }
})

test('ignored areas hide overlays without affecting the rest of the frame', () => {
  const run = (ignore: Area[]) => {
    const { detector, flick } = recording('red', 20, 640, false, ignore)
    flick(80, 0)
    return detector.finish().length
  }
  assert.equal(run([]), 1)
  assert.equal(run([{ x: 0.4, y: 0.4, width: 0.3, height: 0.3 }]), 0)
  assert.equal(run([{ x: 0, y: 0, width: 0.3, height: 1 }]), 1)
  assert.equal(run([{ x: 0.9, y: 0.9, width: 0.5, height: 0.5 }]), 1)
})

test('sweeping a glowing object across the sights produces no head ring or scored flick', () => {
  // The old detector accepted even a 20 × 54 rectangular sign with no head.
  const shapes: Record<string, (y: number) => number> = {
    sign: () => 10,
    post: () => 5,
    shard: (y) => 1 + Math.min(y, 53 - y) * 0.45,
    ring: (y) => 12 * Math.sqrt(1 - (y / 26.5 - 1) ** 2),
    beacon: (y) => (y < 18 ? 9 : 3),
  }
  for (const color of ['red', 'purple', 'yellow'] as const) {
    for (const [name, span] of Object.entries(shapes)) {
      const analyzer = new Analyzer(color)
      const preview = new Outlines()
      for (const [i, offset] of [84, 84, 64, 42, 22, 0, 0, 0].entries()) {
        const pixels = new Uint8ClampedArray(640 * 360 * 4)
        for (let y = 0; y < 54; y++) {
          const half = Math.max(1, Math.round(span(y)))
          for (let x = -half; x < half; x++) {
            if (y !== 0 && y !== 53 && x !== -half && x !== half - 1) continue
            pixels.set(rgb[color], ((y + 175) * 640 + 320 + offset + x) * 4)
          }
        }
        assert.deepEqual(preview.detect(i / 20, pixels, 640, 360, color), [], color + ' ' + name)
        analyzer.push(i / 20, pixels, 640, 360)
      }
      assert.deepEqual(analyzer.finish(), [], color + ' ' + name)
    }
  }
})

test('a vertical flick preserves the start direction and first landing', () => {
  for (const sign of [-1, 1]) {
    const { detector, feed } = recording()
    for (const y of [72, 72, 54, 36, 18, -8, -8, -8]) feed(0, sign * y)
    const events = detector.finish()
    assert.equal(events.length, 1)
    assert.equal(events[0].outcome, 'over')
    assert.equal(events[0].direction, sign === 1 ? 'down' : 'up')
    assert.equal(events[0].confidence, 'high')
    assert.match(events[0].signature!, /^[a-f0-9]{40}$/)
  }
})

test('a repeated compressed frame during approach does not become an underflick', () => {
  const { detector, feed } = recording('red', 60)
  for (const x of [74, 74, 60, 46, 32, 18, 18, 8, 0, 0, 0, 0]) feed(x)
  const [event] = detector.finish()
  assert.equal(event.outcome, 'accurate')
  assert.equal(event.flickMs, 117)
})

test('a moving outline over a stationary textured scene is not a camera flick', () => {
  for (const moving of [false, true]) {
    const analyzer = new Analyzer('red')
    for (const [i, x] of [80, 80, 60, 40, 20, 0, 0, 0].entries()) {
      const pixels = new Uint8ClampedArray(640 * 360 * 4)
      for (let y = 0; y < 360; y++) {
        for (let u = 0; u < 640; u++) {
          const shade = (u + (moving ? x : 0)) % 18 < 9 ? 40 : 125
          pixels.set([shade, shade, shade, 255], 4 * (640 * y + u))
        }
      }
      for (let y = 0; y < 54; y++) {
        const span = y < 10 ? 4 : 10
        for (let u = -span; u < span; u++) {
          if (y === 0 || y === 10 || y === 53 || u === -span || u === span - 1)
            pixels.set(rgb.red, ((y + 175) * 640 + 320 + x + u) * 4)
        }
      }
      analyzer.push(i / 20, pixels, 640, 360)
    }
    assert.equal(analyzer.finish().length, Number(moving))
  }
})

test('narrow red mask separates a player from adjoining warm scenery', () => {
  const pixels = new Uint8ClampedArray(640 * 360 * 4)
  for (let y = 150; y < 244; y++) {
    for (let x = 332; x <= 410; x++) pixels.set([138, 105, 108, 255], 4 * (y * 640 + x))
  }
  for (let y = 0; y < 54; y++) {
    const span = y < 10 ? 4 : 10
    for (let u = -span; u < span; u++) {
      if (y === 0 || y === 10 || y === 53 || u === -span || u === span - 1)
        pixels.set(rgb.red, 4 * ((175 + y) * 640 + 320 + u))
    }
  }
  const heads = new Outlines().detect(0, pixels, 640, 360, 'red')
  assert.equal(heads.length, 1)
  assert.ok(Math.hypot(heads[0].x, heads[0].y) < 2)
})

test('dense recordings can resolve a fast swipe without treating one jump as a flick', () => {
  const { detector, feed } = recording('red', 120)
  for (const x of [150, 150, 125, 100, 75, 50, 25, 0, 0, 0, 0, 0]) feed(x)
  const events = detector.finish()
  assert.equal(events.length, 1)
  assert.equal(events[0].flickMs, 50)
  assert.equal(events[0].outcome, 'accurate')
})
