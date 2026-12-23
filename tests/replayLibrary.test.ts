import test from 'node:test'
import assert from 'node:assert/strict'
import { flick, session } from './helpers'
import {
  mediaLanding,
  overlap,
  replayIndex,
  searchReplays,
  similarFlick,
  timestamp,
} from '../src/replayPairs'

test('library searches across recordings and retains the full event for review', () => {
  const left = flick(6, {
    direction: 'left',
    outcome: 'over',
    ignored: true,
    feedback: 'ability',
    confidence: 'low',
  })
  const a = session(1, {
    recorded: 12000,
    events: [flick(1), left],
    name: 'Unrated match.mp4',
    map: 'Ascent',
    agent: 'Sage',
  })
  const b = session(2, { recorded: 5000, events: [flick(2, { added: true })] })
  const rows = replayIndex([b, a])
  assert.equal(rows.length, 3)
  assert.equal(rows[0].session, a)
  const found = searchReplays(rows, 'sAgE 0.320   ability ASCENT', 'over', 'left', 'excluded')
  assert.equal(found.length, 1)
  assert.equal(found[0].event, left)
  assert.equal(searchReplays(rows, 'unrated', '', '', 'included').length, 1)
  assert.equal(searchReplays(rows, '', '', '', 'low')[0].event, left)
  assert.equal(searchReplays(rows, '', '', 'left', 'included').length, 0)
  assert.equal(searchReplays(rows, '', '', '', 'manual')[0].session, b)
  assert.equal(timestamp(65.5), '01:05.50')
})

test('matching uses direction and starting distance for comparable settings, independent of outcome', () => {
  const s = session(1, { events: [flick(2)] })
  const match = session(2, { sensitivity: 0.296, events: [flick(2, { outcome: 'over' })] })
  const a = replayIndex([s])[0]
  const unsuitable = [
    session(3, { sensitivity: 0.3, reviewOnly: true }),
    session(4, { sensitivity: 0.31, dpi: 1600 }),
    session(5, { sensitivity: 0.31, width: 1280 }),
    session(6, { sensitivity: 0.33, mode: 'Deathmatch' }),
    session(7, {
      sensitivity: 0.34,
      events: [
        flick(2, { ignored: true }),
        flick(3, { direction: 'left' }),
        flick(4, { trace: undefined }),
      ],
    }),
    session(8, {
      sensitivity: 0.34,
      events: [flick(3, { trace: [{ time: 2.8, x: 0.8, y: 0.5, radius: 0.01 }] })],
    }),
  ]
  assert.equal(similarFlick(a, replayIndex([s, ...unsuitable])), undefined)
  assert.equal(similarFlick(a, replayIndex([s, match, ...unsuitable]))?.session, match)
  assert.equal(similarFlick(replayIndex([unsuitable[0]])[0], replayIndex([match])), undefined)
})

test('comparison uses session-relative overlap but seeks on each absolute media timeline', () => {
  const [a, b] = replayIndex([
    session(2, { events: [flick(0.25)], timeOrigin: 3.25 }),
    session(1, { events: [flick(9.875)], duration: 10 }),
  ])
  assert.deepEqual(overlap(a, b), { start: -0.25, end: 0.125 })
  assert.equal(mediaLanding(a), 3.5)
  assert.equal(mediaLanding(b), 9.875)
})
