import test from 'node:test'
import assert from 'node:assert/strict'
import { flick, session } from './helpers'
import { exportSpeeds, frameCount, frameTimes } from '../src/replayExport'
import { highlights } from '../src/highlights'
import { beforeAfter, replayIndex } from '../src/replayPairs'
import type { Encounter, Shot } from '../src/types'

test('reels rank eligible flicks across captures, cap the count and trim to available footage', () => {
  const one = session(1, {
    events: [
      flick(0.1, { flickMs: 100 }),
      flick(2, { flickMs: 75, ignored: true }),
      flick(3, { flickMs: 82, feedback: 'ability' }),
      flick(4, { outcome: 'over', x: 0.01, y: 0.02 }),
      flick(5, { outcome: 'over', x: 0.03, ignored: true }),
    ],
  })
  const two = session(2, {
    duration: 9.1,
    events: [
      ...Array.from({ length: 8 }, (_, i) => flick(i + 1, { flickMs: 200 - i })),
      flick(9, { outcome: 'over', x: 0.02 }),
    ],
  })
  const best = highlights([one, two], 'best')
  assert.deepEqual(
    best.map((row) => row.time),
    [0.1, 8, 7, 6, 5, 4],
  )
  assert.equal(best[0].start, 0)
  assert.equal(frameCount(best[0], 0.5), 33)
  const over = highlights([one, two], 'over')
  assert.deepEqual(
    over.map((row) => row.time),
    [9, 4],
  )
  assert.equal(over[0].end, 9.1)
  assert.equal(frameCount(over[0], 0.25), 84)
  assert.equal(frameCount(best[1], 1), 32)
  assert.equal(frameCount(best[4], 1), 32)
})

test('first shots distinguish manual and estimated evidence, skip unknown heads and include encounters', () => {
  const head = { time: 2, x: 0.58, y: 0.5, radius: 0.01 }
  const encounter: Encounter = { time: 5, x: 0, y: 0, trace: [{ ...head, time: 5, x: 0.52 }] }
  const s = session(1, {
    events: [
      flick(1, { trace: undefined, x: 0.04, duel: { shots: [{ time: 1, kind: 'First bullet' }] } }),
      flick(2, { duel: { shots: [{ time: 2, head, kind: 'First bullet' }] } }),
      flick(3),
      flick(4, { feedback: 'map', trace: [{ ...head, time: 4 }] }),
    ],
    encounters: [encounter],
    shotCues: [1, 1.8, 3, 4, 5],
  })
  const rows = highlights([s], 'first')
  assert.deepEqual(
    rows.map((row) => row.time),
    [2, 5],
  )
  assert.match(rows[0].label, /Marked first shot · 8.0/)
  assert.match(rows[1].label, /Estimated first shot · 2.0/)
  assert.equal(rows[1].event, encounter)
  // At 1× the first bullet falls halfway between two regular samples.
  const times = frameTimes(rows[0], 1)
  assert.equal(times.length, 30)
  assert.ok(times.includes(head.time))
})

test('non-grid spray marks stay in order without changing the duration or leaking outside a cut', () => {
  const shots = [0.9, 1.013, 1.077, 1.182, 1.299, 1.6].map((time): Shot => ({ time, kind: 'Spray' }))
  const cut = {
    session: session(1),
    event: flick(1),
    time: 1.182,
    start: 1,
    end: 1.6,
    label: 'Spray',
    shots,
  }
  for (const speed of exportSpeeds) {
    const times = frameTimes(cut, speed)
    assert.equal(times.length, frameCount(cut, speed))
    assert.ok(times.every((t, i) => t >= cut.start && t < cut.end && (!i || t > times[i - 1])))
    for (const shot of shots.slice(1, -1)) assert.ok(times.includes(shot.time))
    assert.ok(frameTimes({ ...cut, shots: undefined }, speed).includes(cut.time))
  }
  // A cut ending close to the focus still needs its last marked frame.
  const short = { ...cut, end: 1.049, time: 1.047 }
  assert.deepEqual(frameTimes(short, 1), [short.time])
})

test('spray reels keep evidenced control issues and discard stable and unmeasured runs', () => {
  function spray(start: number, offsets: number[]) {
    const shots = offsets.map((x, i): Shot => {
      const time = start + i / 10
      return {
        time,
        kind: i ? 'Spray' : 'First bullet',
        head: { x: 0.5 + x, y: 0.5, time, radius: 0.01 },
      }
    })
    return flick(start, { duel: { shots } })
  }
  const s = session(1, {
    events: [
      spray(1, [0, 0, 0, 0]),
      spray(3, [-0.02, -0.02, 0.02, 0.02]),
      spray(5, [0, 0.02, 0.02]),
      flick(7),
    ],
    shotCues: [7, 7.1, 7.2, 7.3],
  })
  const rows = highlights([s], 'spray')
  assert.equal(rows.length, 1)
  assert.match(rows[0].label, /Possible overcorrection · Marked shots/)
  assert.equal(rows[0].time, 3.2)
  assert.ok(rows[0].start < 3 && rows[0].end > 3.3)
  assert.equal(rows[0].shots?.length, 4)
})

test('before and after reuses the library pairing and preserves setting order', () => {
  const records = [
    session(2, { sensitivity: 0.35, events: [flick(4)] }),
    session(1, { events: [flick(1, { outcome: 'over' })] }),
  ]
  const pair = beforeAfter(replayIndex(records))
  assert.deepEqual(
    highlights(records, 'pair', pair).map((row) => row.label),
    ['Before · 0.320 · Overflick', 'After · 0.350 · Accurate'],
  )
  assert.deepEqual(highlights([records[0]], 'pair'), [])
})
