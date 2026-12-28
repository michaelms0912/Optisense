import assert from 'node:assert/strict'
import test from 'node:test'
import { aimProfile } from '../src/analysis'
import { readDashboard, visibleWidgets } from '../src/dashboardLayout'
import { warmupPlan } from '../src/insightLogic'
import { compare, fatigueTimeline, recommend, summarize } from '../src/optimizer'
import { trialResult } from '../src/trial'
import { flick, session } from './helpers'

const run = (hits: number, ms = 200, count = 20) =>
  Array.from({ length: count }, (_, i) =>
    flick(i * 4, {
      outcome: i < hits ? 'accurate' : 'over',
      direction: i % 2 ? 'left' : 'right',
      flickMs: ms,
    }),
  )

test('stability measures repeatability of full runs at one setting independently of score', () => {
  const current = session(1, { events: run(0) })
  const good = session(2, { events: run(20) })
  assert.equal(compare(current, [])[0].stability, null)
  const same = session(3, { events: run(0) })
  const tiny = session(4, { events: run(10, 200, 10) })
  assert.equal(compare(current, [good])[0].stability, 50)
  assert.equal(compare(current, [good], 'Accuracy')[0].stability, 30)
  const [row] = compare(current, [current, same, tiny, { ...good, dpi: 1600 }])
  assert.equal(row.stability, 100)
  assert.equal(row.fullFlicks, 40)
  assert.equal(row.fullRuns, 2)
  assert.equal(row.count, 50)
  assert.equal(compare(current, [{ ...good, events: run(19, 200, 19) }])[0].stability, null)
})

test('training priority changes repeated comparisons and guided tests on the same scale', () => {
  const history = Array.from({ length: 4 }, (_, i) =>
    session(i + 1, i % 2 ? { events: run(16, 110), sensitivity: 0.3 } : { events: run(20, 430) }),
  )
  const original = summarize(history[0].events).score
  const steps = history.map((session) => ({ sensitivity: session.sensitivity, session }))
  for (const priority of ['Accuracy', 'Speed'] as const) {
    const result = recommend(history[0], history, priority)
    const leader = compare(history[0], history, priority)[0]
    assert.equal(leader.sensitivity, priority === 'Speed' ? 0.3 : 0.32)
    assert.equal(result.sensitivity, leader.sensitivity)
    assert.deepEqual(trialResult(steps, priority), result)
    assert.equal(recommend({ ...history[0], warmup: 1 }, history, priority).adjustment, 0)
  }
  assert.equal(summarize(history[0].events).score, original)
})

test('the profile uses included flicks at one setup and only earlier runs for the baseline', () => {
  const current = session(4, { events: [...run(15), flick(95, { ignored: true })] })
  current.events[0].feedback = 'enemy'
  const history = [
    current,
    session(1, { events: run(10) }),
    session(2, { events: run(10) }),
    session(3, { events: run(0), recorded: current.date + 1 }),
    session(5, { demo: true }),
    session(6, { reviewOnly: true }),
    session(7, { sensitivity: 0.4 }),
    session(8, { dpi: 1200 }),
  ]
  const profile = aimProfile({ session: current, history })!
  assert.equal(profile.count, 80)
  assert.equal(profile.clips, 4)
  assert.equal(profile.reviewed, 1)
  assert.equal(profile.delta, 25)
  assert.equal(profile.focus?.name, 'Horizontal flicks')
  assert.equal(aimProfile({ session: current, history: [] })!.focus, undefined)
  for (const flags of [{ demo: true }, { reviewOnly: true }]) {
    assert.equal(aimProfile({ session: { ...current, ...flags }, history }), undefined)
  }
})

test('warm-up duration needs a repeated lead, including a real zero-minute group', () => {
  const cold = [1, 2].map((n) => session(n, { warmupMinutes: 0, events: run(10) }))
  const warm = [3, 4].map((n) => session(n, { warmupMinutes: 8, events: run(18) }))
  const full = [...cold, ...warm]
  assert.equal(warmupPlan(full).target?.label, '6–10 min')
  assert.equal(warmupPlan(full.slice(1)).target, undefined)
  assert.equal(warmupPlan([...cold, ...warm.map((s) => ({ ...s, events: run(10) }))]).target, undefined)
  assert.equal(
    warmupPlan([...cold, ...warm.map((s) => ({ ...s, events: run(9, 200, 10) }))]).target,
    undefined,
  )
  assert.equal(
    warmupPlan(full.map((s, i) => ({ ...s, playedMinutes: i < 2 ? 120 : 0 }))).target,
    undefined,
  )
  assert.equal(
    warmupPlan(full.map((s, i) => ({ ...s, warmupMinutes: i < 2 ? 8 : 0 }))).target?.label,
    'No warm-up',
  )
})

test('timeline follows recorded times and shares fatigue thresholds with coaching', () => {
  const events = run(24, 200, 37).map((e, i) => (i < 25 ? e : { ...e, jitter: 65 }))
  const timeline = fatigueTimeline(
    session(1, { events: [flick(210, { ignored: true }), ...events].reverse() }),
  )
  assert.equal(timeline.signal, true)
  assert.equal(timeline.signal, summarize(events).fatigue)
  assert.deepEqual(
    timeline.segments.map((s) => s.count),
    [12, 13, 12],
  )
  assert.equal(timeline.segments[2].start, events[25])
  assert.equal(fatigueTimeline(session(1, { events: events.slice(0, 35) })).signal, null)
  assert.equal(
    fatigueTimeline(session(1, { events: events.map((e) => ({ ...e, time: e.time / 2 })) })).signal,
    null,
  )
  const manual = fatigueTimeline(
    session(1, { events: events.map((e) => ({ ...e, smoothness: null, jitter: null })) }),
  )
  assert.equal(manual.signal, null)
  assert.equal(manual.segments[2].jitter, null)
  assert.equal(fatigueTimeline(session(1, { events: run(40, 200, 40) })).signal, false)
})

test('dashboard preferences recover from invalid values and keep review-only sections separate', () => {
  const defaults = readDashboard(null)
  assert.deepEqual(readDashboard('broken'), defaults)
  const prefs = readDashboard(
    JSON.stringify({
      order: ['profile', 'foo', 'profile'],
      hidden: ['trend', 'unknown'],
      lock: { sensitivity: -1, dpi: 800 },
      priority: 'constructor',
    }),
  )
  assert.equal(prefs.order[0], 'profile')
  assert.equal(prefs.order.length, defaults.order.length)
  assert.deepEqual(prefs.hidden, ['trend'])
  assert.equal(prefs.lock, undefined)
  assert.equal(prefs.priority, 'Balanced')
  assert.ok(!visibleWidgets(prefs, true).includes('profile'))
  assert.ok(!visibleWidgets(prefs, true).includes('warmup'))
  const lock = { sensitivity: 0.32, dpi: 800 }
  assert.deepEqual(readDashboard(JSON.stringify({ lock })).lock, lock)
})
