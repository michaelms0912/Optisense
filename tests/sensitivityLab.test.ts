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

test('a shared movement tag cannot hide different flick distances', () => {
  const clips = [run(1, 0.3, 4), run(2, 0.3, 4), run(3, 0.32, 16), run(4, 0.32, 16)]
  for (const clip of clips)
    for (const event of clip.events) {
      event.duel = { movement: 'Wide swing' }
      event.trace![0].x = event.outcome === 'accurate' ? 0.54 : 0.82
    }
  const advice = recommend(clips[0], clips)
  assert.equal(advice.adjustment, 0)
  assert.match(advice.reason, /target distances/)
  assert.equal(advice.retest, true)
})

test('a warm run is not steered by a cold start or a loss of control in an earlier recording', () => {
  const now = run(2, 0.32, 18)
  const cold = { ...run(1, 0.32, 0), warmup: 2 }
  const fatigued = session(3, {
    events: Array.from({ length: 60 }, (_, i) =>
      flick(i * 3, {
        direction: i % 2 ? 'left' : 'right',
        outcome: i < 20 ? 'accurate' : 'over',
        jitter: i < 20 ? 5 : 65,
      }),
    ),
  })
  for (const other of [cold, fatigued]) {
    const result = recommend(now, [other])
    assert.equal(result.adjustment, 0)
    assert.equal(result.retest, true)
    assert.ok(result.confidence <= 35)
  }
  assert.ok(recommend(now, [{ ...cold, warmup: 8 }]).adjustment < 0)
})

test('a higher average within the spread of the current runs calls for a repeat', () => {
  const clips = [run(1, 0.32, 4), run(2, 0.32, 16), run(3, 0.3, 13), run(4, 0.3, 13)]
  const result = recommend(clips[0], clips)
  assert.equal(result.adjustment, 0)
  assert.equal(result.range, null)
  assert.match(result.reason, /vary/)
})

test('avoid repeating a lower-scoring test, even before the comparison qualifies', () => {
  const now = session(5, { events: [...run(2, 0.32, 12).events, ...run(3, 0.32, 12).events] })
  const weak = run(1, 0.296, 1)
  assert.equal(recommend(now, []).sensitivity, 0.296)
  const advice = recommend(now, [weak])
  assert.equal(advice.adjustment, 0)
  assert.equal(advice.retest, true)
  assert.match(advice.reason, /already tried 0.296/)
  assert.equal(recommend(now, [{ ...weak, reviewOnly: true }]).sensitivity, 0.296)
  assert.equal(recommend(now, [{ ...weak, events: weak.events.slice(0, 10) }]).sensitivity, 0.296)
})

test('a different share of vertical flicks can explain an apparent lead', () => {
  const clips = [run(1, 0.3, 4), run(2, 0.3, 4), run(3, 0.32, 16), run(4, 0.32, 16)]
  for (const clip of clips)
    for (const event of clip.events) if (event.outcome === 'over') event.direction = 'up'
  const advice = recommend(clips[0], clips)
  assert.equal(advice.adjustment, 0)
  assert.match(advice.reason, /matching flick directions/)
  assert.equal(
    movementComparison(clips.slice(0, 2), clips.slice(2), 'Balanced')?.basis,
    'flick directions',
  )
  for (const clip of clips)
    for (const event of clip.events) event.direction = clip.sensitivity === 0.3 ? 'left' : 'down'
  assert.match(recommend(clips[0], clips).reason, /different flick directions/)
})

test('a global change cannot hide opposite misses on short or vertical flicks', () => {
  for (const kind of ['short', 'vertical']) {
    const clip = run(1, 0.32, 0)
    clip.events.push(...run(2, 0.32, 0).events, ...run(3, 0.32, 0).events)
    for (const event of clip.events.slice(0, 15)) {
      event.outcome = 'under'
      if (kind === 'short') event.trace![0].x = 0.55
      else event.direction = 'down'
    }
    const advice = recommend(clip, [])
    assert.equal(advice.retest, true)
    assert.match(advice.reason, new RegExp('stop short on ' + kind + ' flicks'))
    clip.events.slice(0, 15).forEach((e) => (e.ignored = true))
    assert.equal(recommend(clip, []).sensitivity, 0.296)
  }
})

test('recording-specific coaching uses recorded distances and leaves unknown starts unclassified', () => {
  const clip = run(1, 0.32, 10)
  for (const event of clip.events) event.trace![0].x = event.outcome === 'accurate' ? 0.56 : 0.8
  assert.match(recommend(clip, []).coaching.join(' '), /0% of wide flicks.*100% of short flicks/)
  for (const event of clip.events) event.trace = []
  assert.doesNotMatch(recommend(clip, []).coaching.join(' '), /short flicks|wide flicks/)
  for (const event of clip.events) if (event.outcome === 'over') event.direction = 'up'
  assert.match(
    recommend(clip, []).coaching.join(' '),
    /0% of vertical flicks.*100% of horizontal flicks/,
  )
})

test('an old unusually poor recording cannot drive a new change or inflate its evidence', () => {
  const poor = run(1, 0.32, 0)
  const usual = [run(2, 0.32, 18), run(3, 0.32, 18)]
  const clips = [poor, ...usual]
  const advice = recommend(usual[1], clips)
  assert.equal(advice.adjustment, 0)
  assert.match(advice.reason, /unusually low/)
  assert.equal(compare(usual[1], clips)[0].count, 60)
  const consistent = [run(2, 0.32, 16), run(3, 0.32, 16)]
  const alone = recommend(consistent[1], consistent)
  const together = recommend(consistent[1], [poor, ...consistent])
  assert.equal(together.sensitivity, 0.299)
  assert.equal(together.sensitivity, alone.sensitivity)
  assert.equal(together.confidence, alone.confidence)
})

test('a repeated test must still lead without a low outlier in the baseline', () => {
  const baseline = [run(1, 0.32, 10), run(2, 0.32, 17), run(3, 0.32, 17)]
  const clips = [...baseline, run(4, 0.3, 18), run(5, 0.3, 18)]
  const [other, here] = compare(baseline[2], clips)
  assert.ok(other.score - here.score > 3)
  const result = recommend(baseline[2], clips)
  assert.equal(result.retest, true)
  assert.match(result.reason, /lead disappears/)
})

test('earlier advice is reconstructed before the switch and compared only with later full runs', () => {
  const before = [run(1, 0.32, 10), run(2, 0.32, 10)]
  const after = [run(3, 0.296, 16), run(4, 0.296, 16)]
  const future = run(5, 0.296, 0)
  const history = [future, ...after, ...before]
  const note = recommend(after[1], history).coaching[0]
  assert.match(note, /would suggest 0.296/)
  assert.match(note, /averaged 68 at 0\.320 and 83 across 2 full runs at 0\.296/)
  assert.equal(note, recommend(after[1], [...history].reverse()).coaching[0])
  assert.doesNotMatch(recommend(after[0], history).coaching.join(' '), /would suggest/)
  for (const clip of after) clip.sensitivity = 0.3
  assert.doesNotMatch(recommend(after[1], history).coaching.join(' '), /would suggest/)
  for (const clip of after) clip.sensitivity = 0.296
  after[0].warmup = 1
  assert.doesNotMatch(recommend(after[1], history).coaching.join(' '), /would suggest/)
  after[0].warmup = 9
  before[0].reviewOnly = true
  assert.doesNotMatch(recommend(after[1], history).coaching.join(' '), /would suggest/)
})
