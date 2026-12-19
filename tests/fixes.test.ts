import assert from 'node:assert/strict'
import test from 'node:test'
import {
  addFlick,
  byDistance,
  flickDistance,
  judge,
  landingHead,
  markFlick,
  moveLanding,
  resetFlick,
  setOutcome,
} from '../src/fixes'
import { summarize } from '../src/optimizer'
import { cm360, edpi } from '../src/data'
import { flick, session } from './helpers'

const wide = 16 / 9
const head = (time: number, x: number, y = 0.5) => ({ time, x, y, radius: 0.01 })

test('eDPI and cm/360 match the Valorant yaw', () => {
  const s = { dpi: 800, sensitivity: 0.32 }
  assert.equal(edpi(s), 256)
  assert.ok(Math.abs(cm360(s) - 51.03) < 0.01)
})

test('a corrected landing is scored like a detected one and can be undone', () => {
  const original = flick(10, { x: 0.03, outcome: 'over', trace: [head(9.8, 0.65), head(10, 0.47)] })
  for (const [x, outcome] of [
    [0.505, 'accurate'],
    [0.46, 'over'],
    [0.54, 'under'],
  ] as const) {
    const moved = moveLanding(original, { x, y: 0.5 }, wide)
    assert.equal(moved.outcome, outcome)
    assert.ok(Math.abs(moved.x - (0.5 - x)) < 1e-12)
    assert.ok(Math.abs(landingHead(moved).x - x) < 1e-12)
    assert.ok(Math.abs(moved.trace![1].x - x) < 1e-12)
    assert.equal(moved.trace![0].x, 0.65)
    const again = moveLanding(moved, { x: 0.6, y: 0.5 }, wide)
    assert.deepEqual(again.detected, { x: 0.03, y: 0, outcome: 'over' })
    const reset = resetFlick(again)
    assert.equal(reset.outcome, 'over')
    assert.equal(reset.x, 0.03)
    assert.equal(reset.detected, undefined)
    assert.ok(Math.abs(reset.trace![1].x - 0.47) < 1e-12)
  }
  assert.equal(original.detected, undefined)
})

test('choosing an outcome keeps the position and remembers the detection', () => {
  const event = flick(5)
  assert.equal(setOutcome(event, 'accurate'), event)
  const changed = setOutcome(event, 'under')
  assert.equal(changed.outcome, 'under')
  assert.equal(changed.x, event.x)
  assert.deepEqual(resetFlick(changed).outcome, 'accurate')
})

test('landings without a saved start fall back to the flick direction', () => {
  assert.equal(judge(head(0, 0.45), undefined, 'right', wide), 'over')
  assert.equal(judge(head(0, 0.45), undefined, 'left', wide), 'under')
  // A vertical miss inside the head width must use the frame shape.
  assert.equal(judge(head(0, 0.5, 0.517), undefined, 'left', wide), 'accurate')
  assert.notEqual(judge(head(0, 0.5, 0.519), undefined, 'left', wide), 'accurate')
})

test('a flick marked by hand has an outcome and distance but no path score', () => {
  const event = markFlick(head(4, 0.7, 0.52), head(4.18, 0.48, 0.5), wide)
  assert.equal(event.outcome, 'over')
  assert.equal(event.direction, 'right')
  assert.equal(event.flickMs, 180)
  assert.equal(event.added, true)
  assert.ok(Math.abs(event.placement - 2) < 1e-9)
  assert.ok(Math.abs(flickDistance(event, wide)! - Math.hypot(0.2, 0.02 / wide)) < 1e-9)
  for (const [a, b] of [
    [head(4, 0.7), head(4, 0.5)],
    [head(4, 0.7), head(3.8, 0.5)],
    [head(4, 0.7), head(5.2, 0.5)],
    [head(4, 0.505), head(4.2, 0.5)],
  ])
    assert.throws(() => markFlick(a, b, wide))
  const s = session(1)
  const saved = addFlick(s, event)
  assert.equal(saved.events.length, s.events.length + 1)
  assert.deepEqual(
    saved.events.map((e) => e.time),
    saved.events.map((e) => e.time).sort((a, b) => a - b),
  )
  assert.throws(() => addFlick(saved, event), /already a flick/)
  // Hand-marked flicks count for accuracy without diluting smoothness.
  const stats = summarize(saved.events)
  assert.equal(stats.count, 25)
  assert.equal(stats.measured, 24)
  assert.equal(stats.smoothness, 80)
  assert.equal(stats.jitter, 10)
  const alone = summarize([event])
  assert.equal(alone.measured, 0)
  assert.ok(alone.score >= 0 && alone.score <= 100)
})

test('distance groups cover short, medium and wide flicks and report missing starts', () => {
  const from = (time: number, x: number) =>
    flick(time, { trace: [head(time - 0.2, x), head(time, 0.5)] })
  const events = [
    from(1, 0.55),
    from(2, 0.65),
    from(3, 0.35),
    from(4, 0.9),
    flick(5, { trace: undefined }),
  ]
  const { groups, unknown } = byDistance(session(1, { events }))
  assert.deepEqual(
    groups.map((g) => g.events.length),
    [1, 2, 1],
  )
  assert.equal(unknown, 1)
})
