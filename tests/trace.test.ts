import assert from 'node:assert/strict'
import test from 'node:test'
import { adjacentFrame, replayFrame } from '../src/replayStudio'
import { estimateHead, stepTime } from '../src/trace'
import type { AimEvent } from '../src/types'

const sample: AimEvent = {
  time: 10,
  outcome: 'over',
  direction: 'left',
  x: -0.02,
  y: 0.01,
  reactionMs: 210,
  flickMs: 150,
  smoothness: 80,
  tracking: 50,
  corrections: 1,
  jitter: 15,
  placement: 2,
  trace: [
    { time: 9.95, x: 0.42, y: 0.53, radius: 0.01 },
    { time: 10, x: 0.52, y: 0.49, radius: 0.012 },
    { time: 10.075, x: 0.51, y: 0.49, radius: 0.012 },
    { time: 10.17, x: 0.51, y: 0.5, radius: 0.012 },
  ],
}

test('uses recorded estimates at frame timestamps, allowing 1 ms of rounding', () => {
  for (const marker of sample.trace!) {
    for (const delta of [-0.001, 0, 0.001]) {
      assert.deepEqual(estimateHead(sample, marker.time + delta), { ...marker, interpolated: false })
    }
  }
})

test('interpolation uses elapsed time and only bridges short gaps', () => {
  const mid = estimateHead(sample, 9.975)!
  assert.equal(mid.interpolated, true)
  assert.ok(Math.abs(mid.x - 0.47) < 1e-8)
  assert.ok(Math.abs(mid.y - 0.51) < 1e-8)
  assert.ok(Math.abs(mid.radius - 0.011) < 1e-8)
  assert.equal(estimateHead(sample, 10.05)?.interpolated, true)
  for (const time of [9.9, 10.12, 10.18, NaN]) assert.equal(estimateHead(sample, time), undefined)
})

test('stepping follows observed timestamps within the clip and stops at the ends', () => {
  assert.equal(stepTime(sample, 9.99, 1), 10)
  assert.equal(stepTime(sample, 10.001, -1), 9.95)
  assert.equal(stepTime(sample, 10.11, -1), 10.075)
  assert.equal(stepTime(sample, 10.11, 1), 10.17)
  assert.equal(stepTime(sample, 10.17, 1), undefined)
  assert.equal(stepTime(sample, 9.95, -1), undefined)
  const extra = {
    ...sample,
    trace: [9.399, 9.4, 10, 10.45, 10.451].map((time) => ({ ...sample.trace![0], time })),
  }
  assert.equal(stepTime(extra, 10, -1), 9.4)
  assert.equal(stepTime(extra, 10, 1), 10.45)
  assert.equal(stepTime(extra, 9.4, -1), undefined)
  assert.equal(stepTime(extra, 10.45, 1), undefined)
})

test('older sessions without traces show only the landing and have no frame steps', () => {
  const old = { ...sample, trace: undefined }
  assert.deepEqual(estimateHead(old, 10), {
    time: 10,
    x: 0.52,
    y: 0.49,
    radius: 0.009,
    interpolated: false,
  })
  assert.equal(estimateHead(old, 10.01), undefined)
  assert.equal(stepTime(old, 10, 1), undefined)
})

test('a missed sample between regular observations breaks interpolation and the trail', () => {
  const trace = [9.94, 9.96, 10, 10.02].map((time) => ({ ...sample.trace![1], time }))
  const event = { ...sample, trace }
  assert.equal(estimateHead(event, 9.98), undefined)
  assert.equal(estimateHead(event, 9.96)?.interpolated, false)
  assert.deepEqual(replayFrame(event, 10).path, [])
  assert.equal(replayFrame(event, 10.02).path.length, 2)
})

test('a jump to another silhouette does not produce a ring between the two', () => {
  const prior = sample.trace![1]
  for (const change of [{ x: 0.82 }, { radius: 0.023 }]) {
    const next = { ...prior, ...change, time: 10.033 }
    const event = { ...sample, trace: [prior, next] }
    assert.equal(estimateHead(event, 10.016), undefined)
    assert.equal(estimateHead(event, next.time)?.interpolated, false)
    assert.deepEqual(replayFrame(event, next.time).path, [])
  }
})

test('intervening outline evidence distinguishes a brief detection gap from a disappearance', () => {
  const trace = [9.94, 9.96, 10, 10.02].map((time) => ({ ...sample.trace![1], time }))
  const event = { ...sample, trace }
  trace[2].outlineVisible = true
  assert.equal(estimateHead(event, 9.98)?.interpolated, true)
  trace[2].outlineVisible = false
  assert.equal(estimateHead(event, 9.98), undefined)
  assert.equal(estimateHead(event, 10)?.interpolated, false)
  // Evidence from the actual frame takes precedence even at a regular cadence.
  trace[1].outlineVisible = false
  assert.equal(estimateHead(event, 9.95), undefined)
  trace[2].outlineVisible = true
  trace[2].x += 0.4
  assert.equal(estimateHead(event, 9.98), undefined)
})

test('a decelerating head follows the measured slowdown without overshoot or transfer leakage', () => {
  const trace: AimEvent['trace'] = [0.32, 0.41, 0.47, 0.49].map((x, i) => ({
    time: i * 0.04,
    x,
    y: 0.5,
    radius: 0.009,
  }))
  const event = { ...sample, trace }
  const mid = estimateHead(event, 0.06)!
  assert.ok(mid.x > 0.44 && mid.x < 0.47)
  assert.equal(mid.y, 0.5)
  assert.equal(estimateHead(event, 0.06, 0.079), undefined)
  assert.ok(Math.abs(estimateHead(event, 0.06, 0.08)!.x - 0.44) < 1e-9)
  trace[3].outlineVisible = false
  assert.ok(Math.abs(estimateHead(event, 0.06)!.x - 0.44) < 1e-9)
})

test('a reversal never carries an estimated ring beyond the measured turn', () => {
  const trace = [0.5, 0.45, 0.46, 0.38].map((x, i) => ({ time: i * 0.04, x, y: 0.5, radius: 0.009 }))
  for (let ms = 40; ms <= 80; ms++) {
    const head = estimateHead({ ...sample, trace }, ms / 1000)!
    assert.ok(head.x >= 0.45 && head.x <= 0.46)
  }
})

test('stepping back reaches the start of a longer manually marked flick', () => {
  const event = { ...sample, added: true, trace: [{ ...sample.trace![0], time: 9.1 }, sample.trace![1]] }
  assert.equal(stepTime(event, 10, -1), 9.1)
  assert.equal(stepTime(event, 9.1, -1), undefined)
})

test('frame steps use local timestamps, preserve skipped frames and stop at both edges', () => {
  const session = { sourceFps: 30, duration: 1 }
  const trace = [0.5, 0.528, 0.59].map((time) => ({ ...sample.trace![0], time }))
  const event = { ...sample, trace }
  assert.equal(adjacentFrame(0.5, 1, session, event), 0.528)
  assert.equal(adjacentFrame(0.528, -1, session, event), 0.5)
  assert.equal(adjacentFrame(0.528, 1, session, event), 0.528 + 1 / 30)
  assert.equal(adjacentFrame(0, -1, session, event), undefined)
  assert.equal(adjacentFrame(0.97, 1, session, event), undefined)
})
