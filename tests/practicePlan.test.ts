import test from 'node:test'
import assert from 'node:assert/strict'
import { aimFingerprint, personalizedPlan, practicePlan } from '../src/practicePlan'
import type { AimEvent, Session } from '../src/types'
import { flick, session } from './helpers'

const plan = (events: AimEvent[]) => practicePlan(aimFingerprint(session(1, { events })))
const attempts = (count: number, change: (i: number) => Partial<AimEvent>) =>
  Array.from({ length: count }, (_, i) => flick(i + 1, { tracking: 100, ...change(i) }))

test('personal drills require repeated issues in this clip and ignore excluded or absent attempts', () => {
  assert.deepEqual(plan(attempts(5, (i) => ({ outcome: i ? 'accurate' : 'over' }))), [])
  assert.deepEqual(plan(attempts(5, (i) => ({ outcome: 'over', ignored: i === 4 }))), [])
  assert.deepEqual(plan(attempts(11, (i) => ({ corrections: i < 2 ? 3 : 0 }))), [])
  assert.deepEqual(plan(attempts(8, (i) => ({ corrections: i < 4 ? 3 : null }))), [])
  assert.equal(plan(attempts(10, (i) => ({ corrections: i < 2 ? 3 : 0 })))[0].name, 'Micro-adjustments')
})

test('stopping advice uses the start in the recording and requires enough examples on that side', () => {
  const events = attempts(6, (i) => ({ outcome: i < 4 ? 'under' : 'accurate' }))
  events.forEach((e) => {
    e.trace![0].x = 0.28
  })
  const [left] = plan(events)
  assert.match(left.drill.evidence!, /4 of 6 left flicks stopped short/)
  assert.match(left.drill.how, /Flick left/)
  assert.equal(left.examples[0].event, events[0])
  events.forEach((e, i) => {
    e.trace![0].x = i % 2 ? 0.62 : 0.28
  })
  assert.doesNotMatch(plan(events)[0].drill.how, /left|right/)
  events.forEach((e) => {
    e.trace![0].x = 0.5
    e.trace![0].y = 0.19
    e.outcome = 'over'
  })
  const [up] = plan(events)
  assert.equal(up.name, 'Vertical flicks')
  assert.match(up.drill.how, /Flick up.*braking earlier/)
})

test('tracking practice checks clean landings separately from first-stop errors', () => {
  const events = attempts(10, (i) => ({
    outcome: i < 5 ? 'under' : 'accurate',
    tracking: i < 5 ? 0 : 81,
  }))
  assert.deepEqual(
    plan(events).map((s) => s.name),
    ['Horizontal flicks'],
  )
  events[5].tracking = events[6].tracking = 80
  const tracking = plan(events).find((s) => s.name === 'Tracking')!
  assert.match(tracking.drill.evidence!, /2 of 5 clean stops/)
  assert.deepEqual(
    tracking.examples.map((r) => r.event),
    events.slice(5, 7),
  )
  assert.equal(tracking.count, 10)
  assert.equal(tracking.score, 40)
})

test('placement advice checks signed starts, timing advice uses the median for the affected distance', () => {
  const events = attempts(8, () => ({ placement: 4 }))
  events.forEach((e) => {
    e.trace![0].y = 0.46
  })
  assert.match(plan(events)[0].drill.how, /Raise/)
  events.forEach((e) => {
    e.trace![0].y = 0.54
  })
  assert.match(plan(events)[0].drill.how, /Lower/)
  events.forEach((e) => {
    e.trace = undefined
  })
  assert.doesNotMatch(plan(events)[0].drill.how, /Raise|Lower/)
  const timing = attempts(10, (i) => ({ flickMs: i < 5 ? 200 : i < 8 ? 350 : 500 }))
  timing.forEach((e, i) => {
    e.trace![0].time = e.time - e.flickMs / 1000
    if (i >= 5) e.trace![0].x = 0.82
  })
  assert.match(plan(timing)[0].drill.how, /wide flicks.*350 ms median/)
})

test('two recent matching recordings can promote a recurring issue without replacing current counts', () => {
  const current = session(20, {
    events: attempts(10, (i) => ({
      outcome: i < 8 ? 'over' : 'accurate',
      corrections: i < 6 ? 3 : 1,
      placement: i < 5 ? 10 : 0,
    })),
  })
  const prior = (id: number, options: Partial<Session> = {}) =>
    session(id, { events: attempts(15, () => ({ placement: 4 })), ...options })
  const skills = aimFingerprint(current)
  const choose = (...history: Session[]) => personalizedPlan(current, history, skills)
  const first = choose()
  assert.deepEqual(
    first.map((s) => s.name),
    ['Horizontal flicks', 'Micro-adjustments'],
  )
  const next = choose(prior(8), prior(6), current)
  assert.deepEqual(
    next.map((s) => s.name),
    ['Crosshair placement', 'Horizontal flicks'],
  )
  assert.match(next[0].drill.evidence!, /2 earlier clips/)
  assert.equal(next[0].count, 10)
  assert.equal(next[0].score, 50)
  assert.deepEqual(choose(), first)

  for (const other of [
    prior(8),
    prior(2, { dpi: 400 }),
    prior(2, { sensitivity: 0.25 }),
    prior(2, { demo: true }),
    prior(2, { reviewOnly: true }),
    prior(2, { recorded: 1500 }),
    prior(36, { recorded: 1001 }),
    prior(3, { events: attempts(9, (i) => ({ placement: 8, ignored: i >= 4 })) }),
  ])
    assert.deepEqual(choose(prior(8), other), first)

  const clean = (id: number) => session(id, { events: attempts(10, () => ({})) })
  assert.deepEqual(choose(prior(8), clean(12), clean(13), prior(6)), first)
  assert.deepEqual(personalizedPlan(clean(20), [prior(2), prior(3)], aimFingerprint(clean(20))), [])
})
