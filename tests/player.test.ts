import test from 'node:test'
import assert from 'node:assert/strict'
import { cleanSession } from '../src/backup'
import { explainDuel } from '../src/duelReview'
import { estimatedShots } from '../src/duelLogic'
import { adaptation, fingerprint, fits, profileRuns, situationResults } from '../src/playerProfile'
import { spraySets } from '../src/spray'
import type { AimEvent, Session, Shot } from '../src/types'
import { session, flick } from './helpers'

const run = (n: number, sensitivity: number, misses = 0): Session =>
  session(n, {
    sensitivity,
    recorded: n * 86400000,
    events: session(n).events.map((e, i) => ({
      ...e,
      duel: { engagement: 'Hold' },
      outcome: i < misses ? 'over' : 'accurate',
    })),
  })

test('qualify a situation independently, with exclusions, lock, and matching settings', () => {
  const clips = [run(1, 0.32, 14), run(2, 0.32, 14), run(3, 0.3), run(4, 0.3)]
  const history = [
    ...clips,
    { ...run(5, 0.35), reviewOnly: true },
    run(3, 0.3),
    { ...run(6, 0.34), dpi: 1000 },
  ]
  const holds = (locked = false) =>
    situationResults(clips[1], history, 'Balanced', locked).find((s) => s.kind === 'Holds')!
  assert.equal(holds().rows.length, 2)
  assert.equal(holds().test?.sensitivity, 0.3)
  assert.equal(holds(true).test, undefined)
  clips[0].events.slice(12).forEach((e) => (e.ignored = true))
  assert.equal(holds().here?.count, 36)
  assert.equal(holds().test, undefined)
  assert.deepEqual(situationResults({ ...clips[0], reviewOnly: true }, history, 'Speed', false), [])
})

test('explicit engagement wins, distance needs a real radius, and pressure survives backup', () => {
  const e = flick(1, { duel: { pressure: 'High', engagement: 'Swing', movement: 'Stationary hold' } })
  assert.ok(fits(e, 'Swings'))
  assert.ok(!fits(e, 'Holds'))
  assert.equal(fits({ ...e, trace: undefined }, 'Near targets'), false)
  e.trace!.at(-1)!.radius = 0.013
  assert.ok(fits(e, 'Near targets'))
  e.trace!.at(-1)!.radius = 0.007
  assert.ok(fits(e, 'Far targets'))
  const stored = cleanSession(session(1, { events: [e] }))
  assert.ok(stored)
  assert.equal(stored.events[0].duel?.pressure, 'High')
})

test('adaptation stops at the selected session and needs a repeat before reporting recovery', () => {
  const runs = [run(1, 0.3), run(2, 0.3), run(3, 0.32, 14), run(4, 0.32), run(5, 0.32), run(6, 0.3)]
  const history = [...runs].reverse()
  const first = adaptation(runs[3], history)!
  assert.ok(first.change! < 0)
  assert.equal(first.recovered, undefined)
  const recovered = adaptation(runs[4], history)!
  assert.equal(recovered.recovered?.run, 3)
  assert.equal(recovered.elapsed, 2)
  assert.equal(adaptation(runs[5], history)?.before, 0.32)
  assert.equal(adaptation({ ...runs[3], reviewOnly: true }, history), undefined)
  const short = { ...runs[1], events: runs[1].events.slice(0, 10) }
  assert.equal(adaptation(runs[2], [runs[0], short])?.baseline, null)
  assert.deepEqual(
    profileRuns(runs[3], history, true).map((s) => s.recorded),
    runs.slice(2, 5).map((s) => s.recorded),
  )
})

const shots: Shot[] = [0.5, 0.5, 0.475, 0.47].map((x, i) => ({
  time: 1 + i / 10,
  kind: i ? 'Spray' : 'First bullet',
  head: { x, y: 0.5, radius: 0.01, time: 1 + i / 10 },
}))
test('profile keeps marked control separate from estimates and does not score unknowns', () => {
  const s = session(1, {
    events: [
      flick(1, { corrections: null, duel: { pressure: 'High', shots } }),
      flick(2, { ignored: true }),
    ],
  })
  const profile = fingerprint([s, { ...run(2, 0.3), demo: true }, { ...run(3, 0.3), reviewOnly: true }])
  const score = (name: string) => profile.metrics.find((r) => r.name === name)!.value
  assert.equal(profile.count, 1)
  assert.equal(score('Normal pressure'), null)
  assert.equal(score('High pressure'), 100)
  assert.equal(score('Clean stops'), null)
  assert.equal(score('Spray alignment'), 50)
  assert.equal(profile.spraySource, 'marked')
})
test('a partial manual shot review cannot silently turn back into an estimated spray', () => {
  const target = flick(1, {
    trace: Array.from({ length: 7 }, (_, i) => ({ x: 0.5, y: 0.5, radius: 0.01, time: 1 + i / 20 })),
  })
  const clip = session(1, { events: [target], shotCues: shots.map((shot) => shot.time) })
  assert.equal(fingerprint([clip]).spraySource, 'estimated')
  target.duel = { shots: shots.slice(0, 1) }
  assert.equal(fingerprint([clip]).spraySource, undefined)
})
function review(e: AimEvent, times: number[] = []) {
  const estimates = estimatedShots([e], times)
  return explainDuel(e, 16 / 9, estimates, spraySets([e], estimates))
}
test('duel diagnosis favors manual shots and never claims a hit from a ring', () => {
  const e = flick(1)
  assert.equal(review(e, [0.9])[0].title, 'Shot before the stop')
  assert.match(review(e, [0.9])[0].evidence, /Ammo estimate/)
  e.duel = { shots: shots.slice(0, 1) }
  assert.equal(review(e, [0.9])[0].title, 'First shot inside the ring')
  e.duel = { shots }
  assert.match(review(e)[0].evidence, /Marked spray/)
  assert.equal(review(e)[0].time, 1.2)
  e.ignored = true
  assert.deepEqual(review(e), [])
})
test('do not measure recovery across a tracking gap, ending or target transfer', () => {
  const e = flick(1, { outcome: 'under' })
  e.trace!.push({ time: 1.05, x: 0.5, y: 0.5, radius: 0.01 })
  assert.match(review(e)[0].evidence, /50 ms later/)
  e.duel = { end: { kind: 'Whiff', time: 1.03 } }
  assert.doesNotMatch(review(e)[0].evidence, /later/)
  e.duel = { shots: [shots[0], { time: 1.03, kind: 'Transfer' }] }
  assert.doesNotMatch(review(e)[0].evidence, /later/)
  e.duel = undefined
  e.trace!.at(-1)!.time = 1.09
  assert.doesNotMatch(review(e)[0].evidence, /later/)
})
