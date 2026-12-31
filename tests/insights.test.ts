import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Curve, Readiness } from '../src/insights'
import { conditionsDiffer, missPatterns, readinessGroups, readinessNote } from '../src/insightLogic'
import { compare, recommend, summarize } from '../src/optimizer'
import { makeCsv } from '../src/backup'
import { flick, session } from './helpers'
import type { AimEvent, Session } from '../src/types'

const run = (hits: number, misses: number, miss: Partial<AimEvent> = {}) =>
  Array.from({ length: hits + misses }, (_, i) =>
    flick(i, {
      direction: i % 2 ? 'left' : 'right',
      ...(i < hits ? {} : { outcome: 'over' as const, ...miss }),
    }),
  )

test('an intermediate test stays between two opposing settings and respects the step limit', () => {
  const high = session(1, { events: run(10, 30) })
  const low = session(2, { sensitivity: 0.3, events: run(10, 30, { outcome: 'under' }) })
  for (const current of [high, low]) {
    const advice = recommend(current, [low, high])
    assert.equal(advice.sensitivity, 0.31)
    assert.equal(advice.range, null)
    assert.match(advice.reason, /intermediate/)
  }
  assert.equal(recommend(high, [{ ...low, sensitivity: 0.319 }]).adjustment, 0)
  assert.equal(recommend(high, [{ ...low, sensitivity: 0.1 }]).sensitivity, 0.296)
  assert.equal(recommend(high, [{ ...low, events: low.events.slice(0, 25) }]).sensitivity, 0.296)
  assert.equal(recommend(high, [{ ...low, reviewOnly: true }]).sensitivity, 0.296)
})

test('a manual reaction correction reaches recommendations, summary and CSV without changing the detection', () => {
  const events = run(20, 20, { reactionMs: 390 })
  assert.equal(missPatterns(events)[0].name, 'Reaction time')
  for (const event of events)
    if (event.outcome !== 'accurate') event.duel = { appeared: event.time - 0.2, responded: event.time }
  assert.deepEqual(missPatterns(events), [])
  assert.equal(summarize(events).reactionMs, 200)
  const csv = makeCsv([session(1, { events })])
    .trimEnd()
    .split('\r\n')
  const column = csv[0].split(',').indexOf('reaction_ms')
  assert.equal(csv.at(-1)!.split(',')[column], '200')
  assert.equal(events.at(-1)!.reactionMs, 390)
})
test('an imbalance linked to placement, movement or response warrants another drill', () => {
  for (const [name, symptom] of [
    ['Crosshair placement', { placement: 5 }],
    ['Movement control', { smoothness: 54 }],
    ['Reaction time', { reactionMs: 390 }],
  ] as const) {
    const s = session(1, { events: run(20, 20, symptom) })
    const recommendation = recommend(s, [])
    assert.equal(recommendation.adjustment, 0)
    assert.match(recommendation.reason, new RegExp(name))
    assert.equal(missPatterns(s.events)[0].drop, 100)
    assert.equal(missPatterns(s.events.slice(0, 26)).length, 0)
  }
  const unknown = run(20, 20, { reactionMs: 400 }).map((e) =>
    e.outcome === 'accurate' ? { ...e, reactionMs: null } : e,
  )
  assert.deepEqual(missPatterns(unknown), [])
  assert.equal(recommend(session(1, { events: unknown }), []).sensitivity, 0.296)
  const stillBiased = [...run(20, 15), ...run(0, 15, { placement: 5 })]
  assert.ok(recommend(session(1, { events: stillBiased }), []).adjustment < 0)
})

test('warm-up groups weight each qualifying clip once and preserve zero-minute entries', () => {
  const clips = [
    session(1, { warmupMinutes: 0, events: run(40, 0) }),
    session(2, { warmupMinutes: 0, events: run(0, 20) }),
    session(3, { warmupMinutes: 2 }),
    session(4, { warmupMinutes: 5 }),
    session(5, { warmupMinutes: 11, events: run(10, 0) }),
    session(6),
    session(7, { warmupMinutes: 6 }),
  ]
  const bands = readinessGroups(clips, 'warmupMinutes')
  assert.deepEqual(
    bands.map((b) => b.label),
    ['No warm-up', '1–5 min', '6–10 min'],
  )
  assert.equal(bands[0].accuracy, 50)
  assert.equal(bands[0].repeated, true)
  assert.equal(bands[2].repeated, false)
  assert.match(readinessNote(bands, 'warmupMinutes')!, /100% \(1–5 min\)/)
  assert.equal(readinessNote(bands.slice(1), 'warmupMinutes'), undefined)
})

test('repeated drops later in play defer changes only for affected groups at the same setting', () => {
  const history = [
    session(1, { playedMinutes: 0 }),
    session(2, { playedMinutes: 12 }),
    session(3, { playedMinutes: 90, events: run(12, 12) }),
    session(4, { playedMinutes: 103, events: run(12, 12) }),
  ]
  const bands = readinessGroups(history, 'playedMinutes')
  assert.match(readinessNote(bands, 'playedMinutes')!, /90–119 min averaged 50 points below/)
  assert.match(recommend(history[3], history).reason, /time already played/)
  assert.doesNotMatch(recommend(history[0], history).reason, /time already played/)
  const h = history.map((s) => (s.playedMinutes! < 60 ? { ...s, mode: 'Competitive' as const } : s))
  assert.ok(recommend(h[3], h).adjustment < 0)
})

test('cold starts and imbalanced testing conditions defer a switch without changing measured scores', () => {
  const cold = session(1, { warmup: 2, events: run(10, 30) })
  const warm = { ...cold, warmup: 8 }
  assert.equal(recommend(cold, []).adjustment, 0)
  assert.notEqual(recommend(warm, []).adjustment, 0)
  assert.deepEqual(compare(cold, []), compare(warm, []))
  for (const [field, a, b] of [
    ['warmup', 5, 9],
    ['playedMinutes', 13, 66],
    ['warmupMinutes', 0, 20],
  ] as const) {
    const baseline = [1, 2].map((i) => session(i, { [field]: a, events: run(12, 12) }))
    const better = [3, 4].map((i) => session(i, { [field]: b, sensitivity: 0.3 }))
    assert.ok(conditionsDiffer(baseline, better))
    const result = recommend(baseline[0], [...baseline, ...better])
    assert.equal(result.range, null)
    assert.equal(result.adjustment, 0)
    assert.equal(
      conditionsDiffer(baseline, [better[0], { ...better[1], [field]: undefined }]),
      undefined,
    )
    assert.equal(
      recommend(baseline[0], [...baseline, ...better.map((s) => ({ ...s, [field]: a }))]).sensitivity,
      0.3,
    )
  }
})

test('curve renders one point per tested setting and readiness uses one setup', () => {
  const history: Session[] = [
    session(1, { warmup: 8 }),
    session(2, { warmup: 8 }),
    session(3, { warmup: 4, sensitivity: 0.29 }),
    session(4, { warmup: 3, reviewOnly: true }),
    session(5, { warmup: 6, mode: 'Competitive' }),
    session(6, { warmup: 1, events: run(0, 20, { ignored: true }) }),
  ]
  const props = { session: history[0], history }
  const chart = renderToStaticMarkup(createElement(Curve, props))
  assert.equal((chart.match(/aria-pressed=/g) ?? []).length, 2)
  assert.ok(!chart.includes('NaN'))
  assert.doesNotMatch(chart, /Explore untested settings/)
  const single = { session: session(100), history: [] }
  assert.doesNotMatch(renderToStaticMarkup(createElement(Curve, single)), /Movement-adjusted comparison/)
  assert.doesNotMatch(renderToStaticMarkup(createElement(Readiness, single)), /Warm-up and fatigue/)
  assert.ok(chart.includes('0.290 sensitivity'))
  const readiness = renderToStaticMarkup(createElement(Readiness, props))
  assert.equal((readiness.match(/\/10<\/span>/g) ?? []).length, 1)
  assert.match(readiness, /8\/10/)
  assert.match(readiness, /2 clips · 48 flicks/)
  assert.equal(renderToStaticMarkup(createElement(Curve, { session: history[3], history })), '')
  assert.equal(renderToStaticMarkup(createElement(Readiness, { session: history[3], history })), '')
})
