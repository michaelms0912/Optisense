import assert from 'node:assert/strict'
import test from 'node:test'
import { cleanSession, makeBackup, readBackup } from '../src/backup'
import { pack, unpack } from '../src/pack'
import { feedbackModel, applyFeedback } from '../src/feedback'
import { benchmarkMatches, drillScore } from '../src/benchmark'
import { replayIndex, beforeAfter } from '../src/replayPairs'
import { mistakeReel } from '../src/replayStudio'
import { flick, session } from './helpers'
import type { AuditEntry } from '../src/types'

const shape = '7e'.repeat(20)
const decision: AuditEntry = {
  time: 1,
  start: 0.7,
  end: 1.1,
  x: 0.45,
  y: 0.52,
  reason: 'No matching motion',
  frames: 8,
  accepted: false,
  signature: shape,
  feedback: 'ability',
}
test('audit review persists, flags a later match, and keeps isolated footage separate', async () => {
  const s = session(1, { audit: [decision], omittedTracks: 7 })
  const restored = readBackup(makeBackup([s], s)).sessions[0]
  assert.deepEqual(restored.audit, [decision])
  assert.deepEqual((await unpack(await pack(restored)))?.audit, [decision])
  assert.equal(restored.omittedTracks, 7)
  const target = flick(1, { signature: shape })
  assert.equal(applyFeedback([target], [restored], s.color)[0].reviewReason, 'similar')
  assert.deepEqual(
    feedbackModel(
      [
        { ...s, demo: true },
        { ...s, reviewOnly: true },
      ],
      s.color,
    ),
    [],
  )
  const corrected = { ...s, audit: [{ ...decision, feedback: 'enemy' as const }] }
  assert.equal(applyFeedback([target], [restored, corrected], s.color)[0].ignored, undefined)
  assert.equal(cleanSession({ ...s, audit: [{ ...decision, x: 1.5 }] })?.audit, undefined)
  assert.equal(
    cleanSession({ ...s, audit: [{ ...decision, end: 0.1 }] })?.events.length,
    s.events.length,
  )
})
test('a matched annotation is counted once and a misplaced flick is both missed and extra', () => {
  assert.deepEqual(
    benchmarkMatches(
      [
        [0, 300, 120, 2],
        [5, 150, 180, 1],
      ],
      [
        [0, 300, 120],
        [0, 300, 121],
      ],
    ),
    { matches: 1, missed: 1, extra: 1, precision: 50, recall: 50 },
  )
  const expected = [[11, 320, 180, 2, 'right']]
  assert.equal(benchmarkMatches(expected, [[10, 323, 180, 'right']]).matches, 1)
  assert.equal(benchmarkMatches(expected, [[11, 320, 180, 'left']]).matches, 0)
  assert.equal(benchmarkMatches(expected, []).precision, null)
  assert.equal(benchmarkMatches([], []).recall, null)
})
test('scripted trial IDs come from the recording clock, with duplicates counted separately', () => {
  const e = flick(0.5, { outcome: 'over' })
  assert.deepEqual(drillScore([e, flick(2.8), flick(5, { ignored: true })]), {
    correct: 2,
    total: 36,
    extra: 0,
    missed: 34,
  })
  assert.equal(drillScore([e, e]).extra, 1)
  assert.equal(drillScore([e, e]).correct, 0)
})
test('a mistake reel needs repeat misses and drops excluded and false detections', () => {
  const events = Array.from({ length: 10 }, (_, i) => flick(i + 1, { outcome: 'over', x: i / 100 }))
  const s = session(1, {
    events: [
      ...events,
      flick(12, { outcome: 'over', ignored: true, x: 0.25 }),
      flick(13, { outcome: 'over', feedback: 'map', x: 0.25 }),
    ],
  })
  assert.deepEqual(
    mistakeReel(s).map((b) => b.event.time),
    [5, 6, 7, 8, 9, 10],
  )
  assert.deepEqual(mistakeReel({ ...s, events: events.slice(0, 1) }), [])
})
test('before and after uses different settings, comparable setups, and chronological order', () => {
  const a = session(1, { events: [flick(1)] }),
    b = session(2, { events: [flick(1, { outcome: 'under' })], sensitivity: 0.29 })
  assert.deepEqual(
    beforeAfter(replayIndex([a, b]))?.map((r) => r.session.id),
    [a.id, b.id],
  )
  for (const invalid of [
    { ...a, id: 'same' },
    { ...b, dpi: 900 },
    { ...b, reviewOnly: true },
    { ...b, demo: true },
    { ...b, events: [flick(1, { direction: 'left' })] },
  ])
    assert.equal(beforeAfter(replayIndex([a, invalid])), undefined)
})

test('a same-date recording cannot hide a valid before and after pair', () => {
  const take = (n: number, x: number, sensitivity: number, recorded: number) => {
    const event = flick(1)
    event.trace![0].x = x
    return session(n, { recorded, sensitivity, events: [event] })
  }
  const first = take(1, 0.6, 0.32, 1000)
  const middle = take(2, 0.61, 0.32, 2000)
  const last = take(3, 0.62, 0.29, 2000)
  assert.deepEqual(
    beforeAfter(replayIndex([first, middle, last]))?.map((r) => r.session.id),
    [first.id, last.id],
  )
})
