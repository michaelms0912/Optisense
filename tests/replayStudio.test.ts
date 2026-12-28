import assert from 'node:assert/strict'
import test from 'node:test'
import type { AimEvent } from '../src/types'
import { replayBookmarks, replayFrame, replayWindow } from '../src/replayStudio'

const flick: AimEvent = {
  outcome: 'accurate',
  direction: 'right',
  time: 2,
  x: 0,
  y: 0,
  reactionMs: 185,
  flickMs: 60,
  smoothness: 82,
  placement: 2,
  tracking: 70,
  corrections: 1,
  jitter: 11,
  trace: [
    { time: 1.82, x: 0.73, y: 0.49, radius: 0.01 },
    { time: 1.94, x: 0.65, y: 0.48, radius: 0.01 },
    { time: 1.97, x: 0.55, y: 0.49, radius: 0.01 },
    { time: 2, x: 0.5, y: 0.5, radius: 0.01 },
    { time: 2.04, x: 0.51, y: 0.5, radius: 0.01 },
  ],
}

test('trail follows the shown frame and ends at the crosshair, excluding gaps and future samples', () => {
  const frame = replayFrame(flick, 2)
  assert.equal(frame.path.length, 3)
  assert.deepEqual(frame.path.at(-1), { x: 0.5, y: 0.5 })
  assert.ok(Math.abs(frame.path[0].x - 0.35) < 1e-6)
  assert.ok(Math.abs(frame.path[0].y - 0.52) < 1e-6)
  assert.ok(Math.abs(frame.movement!.x - 0.05) < 1e-6)
  assert.ok(Math.abs(frame.movement!.y + 0.01) < 1e-6)
  const between = replayFrame(flick, 1.955)
  assert.equal(between.head?.interpolated, true)
  assert.equal(between.path.length, 2)
  assert.ok(Math.abs(between.path[0].x - 0.45) < 1e-6)
  for (const time of [NaN, 1.9, 2.1]) {
    assert.equal(replayFrame(flick, time).head, undefined)
    assert.equal(replayFrame(flick, time).path.length, 0)
  }
})

test('manual and legacy landings have no invented motion', () => {
  for (const event of [
    { ...flick, added: true },
    { ...flick, trace: undefined },
  ]) {
    assert.equal(replayFrame(event, 1.985).head, undefined)
    const landing = replayFrame(event, event.time)
    assert.equal(landing.head?.interpolated, false)
    assert.equal(landing.movement, undefined)
    assert.deepEqual(landing.path, [])
  }
})

test('reel cuts stay within the recording and include a longer manually marked start', () => {
  assert.deepEqual(replayWindow({ ...flick, time: 0.25 }, 0.6), { start: 0, end: 0.6 })
  assert.deepEqual(replayWindow(flick, 5), { start: 1.4, end: 2.45 })
  const marked = { ...flick, added: true, trace: [{ ...flick.trace![0], time: 1.1 }, flick.trace![3]] }
  assert.deepEqual(replayWindow(marked, 5), { start: 1.1, end: 2.45 })
})

test('bookmarks use included extremes in time order and compare landing error in pixels', () => {
  const over: AimEvent = { ...flick, outcome: 'over', x: 0.055, time: 4 }
  const under: AimEvent = { ...flick, outcome: 'under', y: 0.1, time: 1 }
  const rejected: AimEvent[] = [
    { ...over, time: 0.5, ignored: true, x: 0.45, corrections: 8 },
    { ...flick, time: 1.5, feedback: 'ability', flickMs: 20 },
  ]
  const viewport = { width: 1920, height: 1080 }
  const events = [flick, over, under, { ...over, time: 3, x: 0, y: 0.09 }, ...rejected]
  assert.deepEqual(replayBookmarks({ ...viewport, events }), [
    { event: under, label: 'Largest underflick' },
    { event: flick, label: 'Fastest accurate flick' },
    { event: over, label: 'Largest overflick' },
  ])
  assert.deepEqual(replayBookmarks({ ...viewport, events: rejected }), [])
  assert.equal(events[0], flick)
})
