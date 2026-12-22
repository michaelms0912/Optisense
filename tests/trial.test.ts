import assert from 'node:assert/strict'
import test from 'node:test'
import { startTrial, trackTrial, trialResult } from '../src/trial'
import { session } from './helpers'

const good = session(0).events
const poor = good.map((e, i) => ({ ...e, outcome: i % 2 ? ('over' as const) : e.outcome }))

test('a guided test alternates settings and counts the current session as its first run', () => {
  const base = session(1)
  const trial = startTrial(base, 0.296, 5000)
  let progress = trackTrial(trial, [base])
  assert.deepEqual(
    progress.steps.map((s) => s.sensitivity),
    [0.32, 0.296, 0.32, 0.296],
  )
  assert.equal(progress.next, 1)
  const history = [base]
  for (const [n, sensitivity] of [
    [2, 0.296],
    [3, 0.32],
    [4, 0.296],
  ]) {
    assert.equal(trialResult(trackTrial(trial, history).steps), undefined)
    history.unshift(session(n, { date: 5000 + n, sensitivity, events: sensitivity < 0.3 ? good : poor }))
    progress = trackTrial(trial, history)
    assert.equal(progress.next, n < 4 ? n : undefined)
  }
  // Equal runs on both settings give no reason to switch.
  const equal = history.map((s) => ({ ...s, events: good }))
  assert.equal(trialResult(trackTrial(trial, equal).steps)!.sensitivity, 0.32)
  const clear = history.map((s) => (s.sensitivity === 0.32 ? { ...s, events: poor } : s))
  assert.equal(trialResult(trackTrial(trial, clear).steps)!.sensitivity, 0.296)
})

test('unrelated, short, old or excluded runs do not advance the test', () => {
  const base = session(1, { events: good.slice(0, 10) })
  const trial = startTrial(base, 0.3, 5000)
  assert.deepEqual(trial.include, [])
  const later = { date: 6000, sensitivity: 0.32 }
  const history = [
    base,
    session(2, { ...later, date: 10 }),
    session(3, { ...later, mode: 'Competitive' }),
    session(4, { ...later, dpi: 400 }),
    session(5, { ...later, reviewOnly: true }),
    session(6, { ...later, sensitivity: 0.31 }),
    session(7, { ...later, events: good.map((e, i) => ({ ...e, ignored: i > 12 })) }),
  ]
  const progress = trackTrial(trial, history)
  assert.equal(progress.next, 0)
  assert.deepEqual(
    progress.short.map((s) => s.name),
    ['7.mp4'],
  )
  assert.equal(trackTrial(trial, [...history, session(8, later)]).next, 1)
})

test('guided runs follow recording order and cannot fill later slots ahead of a missing run', () => {
  const base = session(1)
  const trial = startTrial(base, 0.3, 5000)
  const second = session(2, { sensitivity: 0.3, recorded: 5200, date: 6600 })
  const third = session(3, { recorded: 5300, date: 6300 })
  const fourth = session(4, { sensitivity: 0.3, recorded: 5400, date: 6200 })
  const old = session(5, { sensitivity: 0.3, recorded: 4900, date: 6000 })
  const history = [base, old, third, fourth]
  const incomplete = trackTrial(trial, history)
  assert.equal(incomplete.next, 2)
  assert.equal(incomplete.steps[1].session?.id, fourth.id)
  assert.equal(incomplete.steps[2].session, undefined)
  assert.equal(trialResult(incomplete.steps), undefined)

  const complete = trackTrial(trial, [...history, second])
  assert.deepEqual(
    complete.steps.map((step) => step.session?.id),
    [base.id, second.id, third.id, fourth.id],
  )
  const excluded = { ...second, events: good.map((e) => ({ ...e, ignored: true })) }
  assert.equal(trackTrial(trial, [...history, excluded]).next, 2)
})
