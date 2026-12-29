import assert from 'node:assert/strict'
import test from 'node:test'
import { compare, recommend } from '../src/optimizer'
import { movementComparison } from '../src/sensitivity'
import { estimate, estimateIntervals, observations } from '../src/sensitivityLab'
import type { Session } from '../src/types'
import { flick, session } from './helpers'

function run(n: number, sensitivity: number, hits: number, day = 1) {
  return session(n, {
    sensitivity,
    recorded: new Date(2026, 3, day, 12, 0, n).getTime(),
    events: Array.from({ length: 20 }, (_, i) =>
      flick(i + 1, { direction: i % 2 ? 'left' : 'right', outcome: i < hits ? 'accurate' : 'over' }),
    ),
  })
}

test('a lead due only to easier movement types prompts a retest', () => {
  const clips = [run(1, 0.3, 4), run(2, 0.3, 4), run(3, 0.32, 16), run(4, 0.32, 16)]
  assert.equal(recommend(clips[0], clips).sensitivity, 0.32)
  for (const clip of clips)
    for (const e of clip.events)
      e.duel = { movement: e.outcome === 'accurate' ? 'Stationary hold' : 'Wide swing' }
  const movement = movementComparison(clips.slice(0, 2), clips.slice(2), 'Balanced')
  assert.equal(movement?.groups.length, 2)
  assert.equal(movement?.scores?.first, movement?.scores?.second)
  const advice = recommend(clips[0], clips)
  assert.equal(advice.sensitivity, 0.3)
  assert.equal(advice.range, null)
  assert.match(advice.reason, /tagged movements/)
  for (const clip of clips)
    for (const e of clip.events)
      e.duel = { movement: clip.sensitivity === 0.3 ? 'Close peek' : 'Wide swing' }
  assert.match(recommend(clips[0], clips).reason, /different tagged movements/)
})

test('daily consistency follows recording days and short clips cannot change the result', () => {
  const clips = [run(1, 0.3, 20), run(2, 0.3, 20), run(3, 0.3, 0, 2)]
  const tiny = run(4, 0.3, 20, 3)
  tiny.events.length = 14
  const [row] = compare(clips[0], [tiny, ...clips.reverse()])
  assert.deepEqual(
    row.daily.days.map((d) => d.runs),
    [2, 1],
  )
  assert.equal(row.daily.consistency, 50)
  assert.equal(compare(clips[2], clips.slice(1))[0].daily.consistency, null)
  assert.ok(row.daily.score! < row.score)
})

test('a single anomalous game or rapid switches pause advice without changing a guided pair', () => {
  const clips = [run(1, 0.3, 12), run(2, 0.3, 12), run(3, 0.3, 0)]
  const result = recommend(clips[2], [...clips].reverse())
  assert.equal(result.adjustment, 0)
  assert.match(result.reason, /one bad game/)
  const switches = [0.3, 0.32, 0.31, 0.3].map((s, i) => run(i, s, 0))
  assert.match(recommend(switches[3], switches).reason, /changed sensitivity/)
  assert.doesNotMatch(recommend(run(6, 0.3, 0), switches).reason, /changed sensitivity/)
  const trial = [0.3, 0.32, 0.3, 0.32].map((s, i) => run(i, s, s === 0.3 ? 20 : 0))
  assert.equal(recommend(trial[3], trial).sensitivity, 0.3)
})

function intervals(history: Session[]) {
  const ordered = compare(history[0], history).sort((a, b) => a.sensitivity - b.sensitivity)
  return estimateIntervals(
    ordered,
    observations(history[0], history, 'Balanced'),
    'Balanced',
    'accurate',
  )
}

test('interpolation exposes uncertainty, excludes measured settings and never extrapolates', () => {
  const history = [0.3, 0.32, 0.34].flatMap((s, i) => [run(i * 2, s, i * 8), run(i * 2 + 1, s, i * 8)])
  const supported = intervals(history)
  assert.equal(supported.length, 2)
  assert.deepEqual(estimate(supported, 0.31, 'accurate'), {
    low: 0.3,
    high: 0.32,
    value: 20,
    lower: 15,
    upper: 25,
  })
  for (const value of [0.299, 0.3, 0.32, 0.34, 0.35])
    assert.equal(estimate(supported, value, 'accurate'), undefined)
  assert.deepEqual(intervals(history.slice(0, -1)), [])
  assert.deepEqual(intervals([...history, run(12, 0.315, 20)]), [])
  assert.deepEqual(intervals(history.map((s) => ({ ...s, warmup: s.sensitivity === 0.3 ? 2 : 9 }))), [])
  history[1].events.forEach((e) => (e.ignored = true))
  assert.deepEqual(intervals(history), [])
})

test('a day with many recordings cannot force a switch when the daily means are even', () => {
  const clips = [
    run(1, 0.3, 20),
    run(2, 0.3, 0, 2),
    run(3, 0.3, 0, 2),
    run(4, 0.3, 0, 2),
    run(5, 0.32, 10),
    run(6, 0.32, 10, 2),
  ]
  const [other, baseline] = compare(clips[0], clips)
  assert.ok(other.score - baseline.score > 3)
  assert.equal(other.daily.score, baseline.daily.score)
  assert.match(recommend(clips[0], clips).reason, /each day counts once/)
})

test('the adaptive range stops at a setting with different tagged movements', () => {
  const clips = [0.3, 0.32, 0.34].flatMap((s, i) => [run(i * 2, s, 14), run(i * 2 + 1, s, 14)])
  assert.deepEqual(recommend(clips[0], clips).range, [0.3, 0.34])
  for (const c of clips)
    for (const e of c.events)
      e.duel = { movement: c.sensitivity === 0.34 ? 'Crouch spray' : 'Stationary hold' }
  assert.deepEqual(recommend(clips[0], clips).range, [0.3, 0.32])
  assert.deepEqual(intervals(clips), [])
})
