import assert from 'node:assert/strict'
import test from 'node:test'
import { compare, recommend, summarize } from '../src/optimizer'
import type { AimEvent, Session } from '../src/types'

function flicks(accurate: number, over = 0, under = 0): AimEvent[] {
  return Array.from({ length: accurate + over + under }, (_, index) => ({
    outcome: index < accurate ? 'accurate' : index < accurate + over ? 'over' : 'under',
    direction: index % 2 ? 'left' : 'right',
    time: index * 4,
    x: 0,
    y: 0,
    reactionMs: null,
    flickMs: 180,
    smoothness: 80,
    jitter: 10,
    placement: 2,
    corrections: 1,
    tracking: 60,
  }))
}

function trial(id: string, events: AimEvent[], changes: Partial<Session> = {}): Session {
  return {
    id,
    name: id,
    date: 1000,
    duration: events.length * 4,
    events,
    dpi: 800,
    sensitivity: 0.32,
    width: 1920,
    height: 1080,
    polling: 1000,
    color: 'red',
    mode: 'Practice range',
    quality: 'eco',
    ...changes,
  }
}

test('empty recordings yield no evidence, undefined signals stay missing', () => {
  const clip = trial('empty', [])
  const advice = recommend(clip, [clip])
  assert.equal(advice.sensitivity, clip.sensitivity)
  assert.equal(advice.confidence, 0)
  assert.equal(summarize([]).score, 0)
  assert.equal(summarize([]).left, null)
  assert.equal(summarize([]).reactionMs, null)
  assert.deepEqual(compare(clip, [clip]), [])
})

test('summary uses percentage rates and excludes missing response times', () => {
  const events = flicks(48, 38, 14)
  events[0]!.reactionMs = 100
  events[2]!.reactionMs = 200
  const stats = summarize(events)
  assert.deepEqual([stats.accurate, stats.over, stats.under], [48, 38, 14])
  assert.equal(stats.reactionMs, 150)
  assert.equal(stats.right, 48)
  assert.equal(stats.left, 48)
})

test('bilateral bias recommends modest changes in the expected direction', () => {
  for (const [over, under, expected] of [
    [38, 14, 0.296],
    [14, 38, 0.344],
  ] as const) {
    const clip = trial('current', flicks(48, over, under))
    const advice = recommend(clip, [clip])
    assert.equal(advice.sensitivity, expected)
    assert.equal(Math.abs(advice.adjustment), 7.5)
    assert.ok(advice.confidence < 70)
    assert.equal(advice.range, null)
  }
})

test('illustrative 347-flick profile suggests a 7.5% reduction', () => {
  const clip = trial('sample', flicks(167, 132, 48))
  const stats = summarize(clip.events)
  assert.deepEqual([stats.accurate, stats.over, stats.under], [48, 38, 14])
  const advice = recommend(clip, [clip])
  assert.equal(advice.sensitivity, 0.296)
  assert.equal(advice.adjustment, -7.5)
})

test('an exact 15-point imbalance is evaluated consistently in both directions', () => {
  for (const [over, under, expected] of [
    [11, 2, 0.304],
    [2, 11, 0.336],
  ] as const) {
    const clip = trial('threshold', flicks(47, over, under))
    assert.equal(recommend(clip, []).sensitivity, expected)
  }
})

test('an adjustment of one sensitivity unit cannot display as zero percent', () => {
  const clip = trial('near-ceiling', flicks(0, 0, 50), { sensitivity: 9.999 })
  const advice = recommend(clip, [])
  assert.equal(advice.sensitivity, 10)
  assert.equal(advice.adjustment, 0.01)
})

test('sensitivity step stays within the available range and cap after rounding', () => {
  for (const sensitivity of [0.001, 0.007, 0.025, 0.317, 9.999, 10]) {
    for (const events of [flicks(0, 30), flicks(0, 0, 30)]) {
      const clip = trial('clip', events, { sensitivity })
      const target = recommend(clip, [clip]).sensitivity
      assert.ok(Math.abs(target / sensitivity - 1) <= 0.075 + 1e-9)
      assert.ok(target >= 0.001 && target <= 10)
    }
  }
})

test('sparse, balanced, directional or conflicting data prompts a retest', () => {
  const abundant = trial('full', flicks(0, 100))
  const other = trial('other', flicks(5, 0, 15))
  const directional = trial(
    'imbalanced',
    flicks(0, 60).map((e) => ({
      ...e,
      outcome: e.direction === 'right' ? 'accurate' : 'over',
    })),
  )
  for (const clip of [
    trial('small', flicks(0, 29)),
    trial('balanced', flicks(50, 28, 22)),
    directional,
  ]) {
    assert.equal(recommend(clip, [clip]).adjustment, 0)
  }
  assert.ok(recommend(directional, [directional]).coaching.some((tip) => tip.includes('Left')))
  assert.equal(recommend(abundant, [other, abundant]).adjustment, 0)
})

test('comparison isolates settings, game modes, sample data and duplicate IDs', () => {
  const clip = trial('current', flicks(0, 20))
  const changes: Partial<Session>[] = [
    { mode: 'Competitive' },
    { dpi: 400 },
    { demo: true },
    { quality: 'full' },
    { color: 'purple' },
    { width: 2560 },
    { height: 960 },
    { polling: 500 },
  ]
  const history = [clip, clip, ...changes.map((change, i) => trial(String(i), flicks(0, 80), change))]
  const rows = compare(clip, history)
  assert.equal(rows.length, 1)
  assert.equal(rows[0]!.sessions, 1)
  assert.equal(rows[0]!.count, 20)
  assert.equal(recommend(clip, history).adjustment, 0)
})

test('optimizer favors a reproducible winner and shows comparable tested settings', () => {
  const baseline = trial('base', flicks(10, 10))
  const second = trial('repeat', flicks(10, 10))
  const top = trial('top1', flicks(20), { sensitivity: 0.3 })
  const history = [baseline, second, top]
  assert.equal(recommend(baseline, history).range, null)
  history.push({ ...top, id: 'top2' })
  history.push(...['near1', 'near2'].map((id) => trial(id, flicks(19, 1), { sensitivity: 0.31 })))
  const advice = recommend(baseline, history)
  assert.equal(advice.sensitivity, 0.3)
  assert.deepEqual(advice.range, [0.3, 0.31])
  assert.equal(recommend(history.at(-1)!, history).adjustment, 0)
})

test('mixed trial results do not warrant switching to the group with highest mean score', () => {
  const baseline = trial('base', flicks(10, 10))
  const history = [
    baseline,
    { ...baseline, id: 'repeat' },
    trial('test1', flicks(20), { sensitivity: 0.3 }),
    trial('test2', flicks(8, 12), { sensitivity: 0.3 }),
  ]
  const advice = recommend(baseline, history)
  assert.equal(advice.adjustment, 0)
  assert.equal(advice.range, null)
  assert.equal(advice.retest, true)
})

test('a repeat matching the baseline cannot count as a win because of score rounding', () => {
  const baseline = trial('base', flicks(11, 9))
  const advice = recommend(baseline, [
    { ...baseline, id: 'repeat' },
    trial('top', flicks(20), { sensitivity: 0.3 }),
    trial('tie', flicks(11, 9), { sensitivity: 0.3 }),
  ])
  assert.equal(advice.adjustment, 0)
  assert.equal(advice.range, null)
})

test('a poor tested setting breaks a range and tiny clips cannot overturn a qualified result', () => {
  const good = trial('one', flicks(20), { sensitivity: 0.31 })
  const bad = trial('two', flicks(20, 20), { sensitivity: 0.32 })
  const better = trial('three', flicks(20), { sensitivity: 0.33 })
  const history = [good, bad, better].flatMap((s) => [s, { ...s, id: s.id + '-repeat' }])
  history.push(trial('small', flicks(0, 1), { sensitivity: 0.31 }))
  assert.deepEqual(recommend(bad, history).range, [0.31, 0.31])
  // A tie across a poor middle setting should still support the player's current setting.
  assert.deepEqual(recommend(better, history).range, [0.33, 0.33])
})

test('late control loss requires enough time on task and pauses changes', () => {
  const clip = trial(
    'long',
    flicks(18, 36).map((e) => (e.time >= 144 ? { ...e, jitter: 75 } : e)),
  )
  assert.equal(summarize(clip.events).fatigue, true)
  assert.equal(summarize(clip.events.map((e) => ({ ...e, time: e.time / 10 }))).fatigue, false)
  assert.equal(recommend(clip, [clip]).adjustment, 0)
})

test('hand-marked thirds provide no evidence of falling control', () => {
  const noPath = { added: true, smoothness: null, jitter: null, corrections: null, tracking: null }
  const events = flicks(18, 36)
  for (const markFirst of [true, false]) {
    const mixed = events.map((e, i) => ((markFirst ? i < 18 : i >= 36) ? { ...e, ...noPath } : e))
    assert.equal(summarize(mixed).fatigue, false)
  }
  const handMarked = trial(
    'manual',
    events.map((e) => ({ ...e, ...noPath })),
  )
  assert.equal(compare(handMarked, [])[0].smoothness, null)
  assert.equal(compare(handMarked, [trial('measured', events)])[0].smoothness, 80)
})

test('local coaching only reports learned patterns repeated on held-out events', () => {
  const events = flicks(30, 30).map((e) => ({ ...e, jitter: e.outcome === 'over' ? 35 : 5 }))
  const current = trial('now', events)
  const previous = trial('prev', events, { date: 500 })
  const noSignal = trial('plain', flicks(30, 30))
  const learned = (session: Session, history: Session[]) =>
    recommend(session, history).coaching.some((tip) => tip.includes('Across repeated sessions'))
  assert.equal(learned(current, [current, previous]), true)
  assert.equal(learned(noSignal, [noSignal, previous]), false)
  assert.equal(learned(current, [current]), false)
  // Import order can differ from the order in which the runs were played.
  assert.equal(learned(current, [{ ...previous, recorded: 2000 }]), false)
  assert.equal(learned(current, [{ ...previous, date: 2000, recorded: 500 }]), true)
})

test('a review-only stream clip cannot steer personal recommendations', () => {
  const mine = trial('me', flicks(20))
  const stream = trial('stream', flicks(0, 120), { reviewOnly: true })
  assert.deepEqual(recommend(mine, [stream]), recommend(mine, []))
  assert.equal(recommend(stream, [mine]).confidence, 0)
  assert.equal(compare(stream, [mine]).length, 0)
  assert.equal(compare(mine, [stream])[0].count, 20)
})

test('discarded detections stay out of trial counts and coaching', () => {
  const clip = trial('review', flicks(20, 80))
  assert.ok(recommend(clip, []).adjustment < 0)
  for (const e of clip.events) if (e.outcome === 'over') e.ignored = true
  assert.equal(recommend(clip, []).adjustment, 0)
  assert.equal(compare(clip, [])[0].count, 20)
  assert.equal(compare(clip, [])[0].accurate, 100)
})

test('a reverse bias at a nearby setting must also hold when rested', () => {
  const here = trial('here', flicks(0, 100))
  const there = trial('there', flicks(0, 0, 100), { sensitivity: 0.3 })
  assert.equal(recommend(here, [there]).sensitivity, 0.31)
  assert.equal(recommend(here, [{ ...there, sensitivity: 0.1, warmup: 1 }]).sensitivity, 0.296)
  const fatigued = trial(
    'tired',
    flicks(18, 0, 36).map((e) => (e.time >= 144 ? { ...e, jitter: 75 } : e)),
    { sensitivity: 0.3 },
  )
  for (const other of [fatigued, { ...there, warmup: 1 }]) {
    const recommendation = recommend(here, [other])
    assert.equal(recommendation.adjustment, 0)
    assert.equal(recommendation.retest, true)
    assert.ok(recommendation.confidence <= 35)
  }
})
