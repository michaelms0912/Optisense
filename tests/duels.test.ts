import test from 'node:test'
import assert from 'node:assert/strict'
import { cleanSession, makeBackup, readBackup } from '../src/backup'
import {
  angleMap,
  driftSpike,
  estimatedShots,
  reactions,
  shotError,
  shotStats,
  ttk,
} from '../src/duelLogic'
import { replayBookmarks, replayFrame } from '../src/replayStudio'
import { pack, unpack } from '../src/pack'
import type { Duel, HeadSample, Shot } from '../src/types'
import { flick, session } from './helpers'

const head = (time: number, x = 0.5, y = 0.5): HeadSample => ({ time, x, y, radius: 0.01 })
const first: Shot = { time: 1, kind: 'First bullet' }
const spray: Shot = { time: 1.1, kind: 'Spray', head: head(1.1, 0.5, 0.54) }
const duel: Duel = {
  terrain: 'Stairs',
  engagement: 'Swing',
  shots: [first, spray],
  end: { time: 1.25, kind: 'Kill' },
}

test('reaction percentiles use valid timings and manual overrides only in their own group', () => {
  const rows = [
    flick(1, { reactionMs: null }),
    flick(2, { reactionMs: 300, duel }),
    flick(3, { reactionMs: 0, duel }),
    flick(4, { reactionMs: 500, ignored: true }),
    flick(5, { reactionMs: null, duel: { engagement: 'Hold', appeared: 4.2, responded: 4.3 } }),
    flick(6, { reactionMs: 200 }),
  ]
  assert.deepEqual(reactions(rows), { count: 4, median: 150, p90: 270 })
  assert.deepEqual(reactions(rows, 'Swing'), { count: 2, median: 150, p90: 270 })
  assert.deepEqual(reactions(rows, 'Hold'), { count: 1, median: 100, p90: 100 })
  assert.deepEqual(reactions([]), { count: 0, median: null, p90: null })
})

test('quickest replay uses the same manual reaction times as Duels', () => {
  const fast = flick(2, { reactionMs: 70, duel: { appeared: 1.5, responded: 1.8 } })
  const marked = flick(3, { reactionMs: null, duel: { appeared: 2.8, responded: 2.92 } })
  const clips = replayBookmarks({ events: [fast, marked], width: 1920, height: 1080 })
  assert.equal(clips.find((item) => item.label === 'Quickest response')?.event, marked)
})

test('replay and shot measurements never interpolate through the end of a target track', () => {
  const trace = [head(1), head(1.03), head(1.06, 0.65)]
  for (const boundary of [
    { end: { time: 1.05, kind: 'Kill' } },
    { shots: [first, { time: 1.05, kind: 'Transfer' }] },
  ] satisfies Duel[]) {
    const event = flick(1, { trace, duel: boundary })
    assert.equal(replayFrame(event, 1.02).head?.interpolated, true)
    assert.equal(replayFrame(event, 1.04).head, undefined)
    assert.equal(replayFrame(event, 1.06).head, undefined)
    assert.deepEqual(replayFrame(event, 1.06).path, [])
    assert.equal(estimatedShots([event], [1.04]).length, 0)
    const [first, burst] = shotStats(estimatedShots([event], [1, 1.04]), 2)
    assert.equal(first.measured, 1)
    assert.equal(burst.marked, 1)
    assert.equal(burst.measured, 0)
  }
})

test('burst and transfer statistics use the head on that frame and exclude missing observations', () => {
  const shots: Shot[] = [
    first,
    spray,
    { time: 1.2, kind: 'Burst' },
    { time: 1.3, kind: 'Transfer', head: head(1.3) },
  ]
  const [tap, burst, follow, transfer] = shotStats(
    [flick(1, { duel: { shots } }), flick(2, { duel, ignored: true })],
    2,
  )
  assert.equal(tap.accuracy, 100)
  assert.equal(burst.marked, 1)
  assert.equal(burst.accuracy, null)
  assert.equal(follow.accuracy, 0)
  assert.ok(Math.abs(follow.height! - 2) < 1e-8)
  assert.equal(transfer.accuracy, 100)
  assert.equal(transfer.measured, 1)
  assert.equal(ttk(duel), 250)
  assert.equal(ttk({ ...duel, end: { kind: 'Whiff', time: 1.25 } }), undefined)
  assert.equal(ttk({ ...duel, shots: [] }), undefined)
  assert.equal(ttk({ ...duel, end: { kind: 'Kill', time: 1 } }), 0)
  assert.ok(shotError({}, spray))
  assert.ok(shotError(duel, spray))
  assert.ok(shotError(duel, { kind: 'Transfer', time: 2 }))
  assert.equal(shotError(duel, { kind: 'Burst', time: 1.2 }), undefined)
})

test('drift needs sustained outward motion on a continuous trace after landing', () => {
  const trace = [head(1), head(1.03, 0.51), head(1.06, 0.53), head(1.09, 0.52)]
  const spike = driftSpike(flick(1, { trace }), 2)
  assert.equal(spike?.time, 1.06)
  assert.ok(Math.abs(spike!.rise - 3) < 1e-8)
  assert.equal(driftSpike(flick(1, { trace, ignored: true }), 2), undefined)
  assert.equal(driftSpike(flick(1, { trace: [head(1), head(1.03, 0.54), head(1.06)] }), 2), undefined)
  assert.equal(
    driftSpike(flick(1, { trace: [head(1), head(1.12, 0.53), head(1.15, 0.53)] }), 2),
    undefined,
  )
})

test('a kill, whiff or transfer stops drift analysis before any confirming frame on a new target', () => {
  const trace = [head(1), head(1.03, 0.53), head(1.06, 0.52), head(1.09, 0.56)]
  for (const kind of ['Kill', 'Whiff'] as const) {
    const stop = (time: number) => driftSpike(flick(1, { trace, duel: { end: { time, kind } } }), 2)
    assert.equal(stop(1.03), undefined)
    assert.equal(stop(1.06)?.time, 1.03)
  }
  const shots: Shot[] = [first, { time: 1.06, kind: 'Transfer' }]
  assert.equal(driftSpike(flick(1, { trace, duel: { shots } }), 2), undefined)
  assert.equal(driftSpike(flick(1, { trace }), 2)?.time, 1.09)
})

test('map signs and reach-matched blind spots survive terrain filters without counting holds as flicks', () => {
  const fast = [1, 2, 3].map((t) => flick(t, { flickMs: 100, trace: [head(t - 0.1, 0.65, 0.49)] }))
  const slow = [4, 5].map((t) => flick(t, { flickMs: 200, trace: [head(t - 0.2, 0.35, 0.54)], duel }))
  const encounter = { time: 6, trace: [head(6, 0.8, 0.4)], x: -0.3, y: 0.1, duel }
  const rows = [...fast, ...slow, encounter, flick(7, { ignored: true }), flick(8, { trace: [] })]
  const all = angleMap(rows, 2)
  assert.equal(all.count, 6)
  assert.equal(all.cells[2][3].length, 3)
  assert.equal(all.cells[1][1].length, 2)
  assert.equal(all.cells[4][4].length, 1)
  assert.deepEqual(all.blindSpots, [{ column: 1, events: slow }])
  assert.equal(angleMap(rows, 2, 'Stairs').count, 3)
  assert.equal(angleMap(rows, 2, 'Ramp').count, 0)
  assert.equal(angleMap(rows.slice(1), 2).blindSpots.length, 0)
})

test('backups and cloud records preserve duel notes, including clips with no scored flick', async () => {
  const clip = session(3, { events: [flick(1, { duel })], shotCues: [1, 1.1] })
  const held = session(4, { events: [], encounters: [{ time: 1, x: 0, y: 0, trace: [head(1)], duel }] })
  const saved = readBackup(makeBackup([clip, held], clip))
  assert.deepEqual(saved.sessions, [clip, held])
  assert.deepEqual(await unpack(await pack(held)), held)
  assert.equal(cleanSession({ ...held, encounters: [] }), undefined)
  const bad = session(6, { events: [flick(1, { duel: { shots: [first, first] } })] })
  assert.equal(cleanSession(bad)?.events[0].duel, undefined)
  assert.equal(cleanSession({ ...clip, shotCues: [200] })?.shotCues, undefined)
})

test('a transfer needs a new head rather than inheriting the original track', () => {
  const shots: Shot[] = [
    { ...first, time: 0.9 },
    { kind: 'Transfer', time: 1 },
  ]
  const target = flick(1, { duel: { shots } })
  const transfer = shotStats([target], 2)[3]
  assert.equal(transfer.marked, 1)
  assert.equal(transfer.measured, 0)
})

test('ammo estimates group shots once per run without replacing confirmed marks', () => {
  const first = flick(1, { duel, trace: [head(1), head(1.05), head(1.1)] })
  const other = flick(1.01, { trace: [head(1)] })
  const last = flick(2, { trace: [head(2), head(2.05), head(2.1)] })
  const cues = [1, 1.1, 2, 2.1, 2.2, 2.3, 3.5]
  const estimates = estimatedShots([first, other, last], cues)
  assert.deepEqual(
    estimates.map((e) => e.time),
    [1, 2],
  )
  assert.deepEqual(
    shotStats(estimates, 2).map((s) => [s.marked, s.measured]),
    [
      [2, 2],
      [1, 1],
      [3, 1],
      [0, 0],
    ],
  )
  assert.deepEqual(first.duel, duel)
  assert.deepEqual(
    estimatedShots(
      [
        { ...first, ignored: true },
        { ...last, added: true },
      ],
      cues,
    ),
    [],
  )
})
