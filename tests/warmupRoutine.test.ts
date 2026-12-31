import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { cm360 } from '../src/data'
import { Practice, retestRows } from '../src/practice'
import {
  deskDefaults,
  deskError,
  measuredFit,
  measuredSettings,
  readDesk,
  turnThreshold,
} from '../src/comfort'
import {
  advancePlan,
  durations,
  findRetest,
  minutesByDrill,
  readRetest,
  restorePlan,
  startPlan,
} from '../src/warmupTimer'
import { flick, session } from './helpers'

test('all four warm-ups fit the requested length and prefer the weakest repeated deficit', () => {
  for (const minutes of durations) {
    for (const pair of [true, false]) {
      const blocks = minutesByDrill(minutes, pair)
      assert.equal(
        blocks.reduce((a, b) => a + b, 0),
        minutes,
      )
      assert.equal(blocks.at(-1), minutes / 5)
      assert.equal(blocks.length, pair ? 3 : 2)
      assert.ok(blocks.every((n) => n >= 1 && Number.isInteger(n)))
      assert.ok(blocks[0] > blocks[1])
    }
  }
  const routine = (events: ReturnType<typeof flick>[]) =>
    renderToStaticMarkup(createElement(Practice, { session: session(1, { events }), replay: () => {} }))
  assert.match(routine([flick(1)]), /Find your pace/)
  const weak = Array.from({ length: 8 }, (_, i) =>
    flick(i + 1, { outcome: 'over', corrections: i < 6 ? 3 : 1 }),
  )
  assert.match(routine(weak), /Level transfers[\s\S]+One correction/)
  assert.match(routine(weak), /100% went past the head/)
})

test('timers catch up after a sleeping tab, pause without drift and skip checked drills', () => {
  const run = { ...startPlan(5, true), since: 1000 }
  const after = advancePlan(run, 200000)
  assert.deepEqual(run.remaining, [180000, 60000, 60000])
  assert.deepEqual(after.remaining, [0, 41000, 60000])
  assert.deepEqual(advancePlan(run, 1).remaining, run.remaining)
  const paused = { ...after, since: null }
  assert.equal(advancePlan(paused, 1e8), paused)
  assert.deepEqual(advancePlan({ ...after, since: 2e8 }, 2e8 + 42000).remaining, [0, 0, 59000])
  assert.deepEqual(advancePlan({ ...run, remaining: [0, 0, 60000] }, 32000).remaining, [0, 0, 29000])
  assert.deepEqual(advancePlan(after, 1e8), { minutes: 5, remaining: [0, 0, 0], since: null })
  assert.deepEqual(restorePlan(JSON.stringify(after), true), after)
  const anchored = { ...after, startedAt: 1000 }
  assert.deepEqual(restorePlan(JSON.stringify(anchored), true), anchored)
  assert.deepEqual(restorePlan(JSON.stringify({ ...anchored, startedAt: -1 }), true), startPlan(5, true))
  assert.deepEqual(restorePlan(JSON.stringify(after), false), startPlan(5, false))
  assert.deepEqual(restorePlan('{', true), startPlan(5, true))
  assert.deepEqual(
    restorePlan('{"minutes":30,"remaining":[-1,0,0],"since":null}', true),
    startPlan(5, true),
  )
})

test('retest matches the first later recording at the same sensitivity and keeps missing observations blank', () => {
  const baseline = session(1)
  const saved = {
    id: baseline.id,
    date: baseline.date,
    started: 1005,
    minutes: 10 as const,
    skills: ['Tracking', 'Micro-adjustments'],
  }
  assert.deepEqual(readRetest(JSON.stringify(saved)), saved)
  assert.equal(readRetest('{'), undefined)
  assert.equal(readRetest(JSON.stringify({ ...saved, minutes: 2 })), undefined)
  const unsuitable = [
    session(3),
    session(5, { events: [flick(1), flick(2), flick(3), flick(4), flick(5, { ignored: true })] }),
    session(6, { recorded: 1002 }),
    session(7, { sensitivity: 0.35 }),
    session(8, { dpi: 1600 }),
    session(9, { reviewOnly: true }),
    session(10, { demo: true }),
  ]
  assert.equal(findRetest(saved, [baseline, ...unsuitable])?.next, undefined)
  assert.equal(findRetest(saved, unsuitable), undefined)
  assert.equal(findRetest(saved, [{ ...baseline, demo: true }, session(12)]), undefined)
  const retest = session(14, {
    recorded: 1011,
    events: Array.from({ length: 10 }, (_, i) =>
      flick(i + 1, {
        tracking: i === 9 ? 0 : 80,
        ignored: i === 9,
        corrections: i < 4 ? 3 : null,
        outcome: i < 3 ? 'under' : 'accurate',
      }),
    ),
  })
  const pair = findRetest(saved, [session(12), ...unsuitable, baseline, retest])!
  assert.equal(pair.next.id, retest.id)
  const rows = retestRows(pair)
  assert.deepEqual(
    rows.map((row) => [row.before.name, row.change]),
    [
      ['First stop on target', -33],
      ['Micro-adjustments', null],
      ['Tracking', 20],
    ],
  )
  assert.equal(rows[1].after.count, 4)
})

test('desk preferences keep old dimensions and the physical threshold rounds upward', () => {
  const profile = { ...deskDefaults, style: 'Arm' }
  assert.deepEqual(readDesk(JSON.stringify({ ...profile, weight: '64' })), profile)
  assert.deepEqual(readDesk(JSON.stringify(profile)), profile)
  for (const problem of [
    { usable: '50' },
    { depth: '-12' },
    { style: '__proto__' },
    { turn: '90x' },
    { reach: '0' },
    { mouse: '45' },
  ]) {
    const invalid = { ...profile, ...problem }
    assert.ok(deskError(invalid))
    assert.deepEqual(readDesk(JSON.stringify(invalid)), deskDefaults)
  }
  const turn = turnThreshold(800, 19.5, 180)!
  assert.ok(cm360({ dpi: 800, sensitivity: turn }) / 2 <= 19.5)
  assert.ok(cm360({ dpi: 800, sensitivity: turn - 0.001 }) / 2 > 19.5)
  assert.equal(turnThreshold(800, 0.1, 180), undefined)
  const baseline = session(1)
  const history = [
    baseline,
    session(2),
    session(3, { sensitivity: 0.48 }),
    session(4, { sensitivity: 0.48, reviewOnly: true }),
    session(5, { demo: true }),
    session(6, { dpi: 1600 }),
  ]
  const settings = measuredSettings(baseline, history)
  const rows = measuredFit(settings, profile)
  assert.deepEqual(measuredFit(settings, { ...profile, usable: '0' }), [])
  assert.ok(measuredFit(settings, { ...profile, turn: '90' }).every((r) => r.fits))
  assert.deepEqual(rows, measuredFit(settings, deskDefaults))
  assert.deepEqual(
    rows.map((r) => [r.sensitivity, r.count, r.qualified, r.fits]),
    [
      [0.32, 48, true, false],
      [0.48, 24, false, true],
    ],
  )
  assert.deepEqual(measuredSettings(session(1, { demo: true }), history), [])
  assert.deepEqual(measuredSettings(session(1, { reviewOnly: true }), history), [])
})
