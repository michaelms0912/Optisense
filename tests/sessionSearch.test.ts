import assert from 'node:assert/strict'
import test from 'node:test'
import {
  defaultHistoryFilters,
  indexSessions,
  selectSessions,
  type HistoryFilters,
} from '../src/sessionSearch'
import { flick, session } from './helpers'

const current = 'aaaaaaaaaaaa'
const recorded = Date.now()
const mine = session(1, {
  name: 'Entry 01.mp4',
  agent: 'Fadé',
  map: 'Ascent',
  mode: 'Competitive',
  color: 'yellow',
  quality: 'balanced',
  sensitivity: 0.29,
  detector: current,
  recorded,
  events: [flick(1), flick(2, { outcome: 'under', ignored: true })],
})
const earlier = session(2, {
  recorded: recorded - 40000,
  mode: 'Competitive',
  map: 'Ascent',
  detector: 'bbbbbbbbbbbb',
  events: [flick(1), flick(2, { outcome: 'over' })],
})
const other = session(3, { reviewOnly: true, mode: 'Deathmatch', sensitivity: 0.29 })
const excluded = session(4, {
  detector: current,
  events: [
    flick(1, { ignored: true, confidence: 'low' }),
    flick(2, { ignored: true, confidence: 'low', feedback: 'map' }),
  ],
})
const list = [mine, earlier, other, excluded]
const rows = indexSessions(list, current)
const search = (filters: Partial<HistoryFilters>) =>
  selectSessions(rows, { ...defaultHistoryFilters, ...filters }).map((r) => r.session)
test('recording search combines fields, partial words, mode, settings and scope', () => {
  assert.deepEqual(
    search({ query: 'FADE yellow \t ascen entRy 800', mode: 'Competitive', sensitivity: '0.290' }),
    [mine],
  )
  assert.deepEqual(search({ query: 'ascent', scope: 'different' }), [earlier])
  assert.deepEqual(search({ query: 'Ascent', mode: 'Deathmatch' }), [])
  assert.deepEqual(search({ query: '  ', scope: 'unknown' }), [other])
  assert.deepEqual(search({ scope: 'empty' }), [excluded])
  assert.deepEqual(search({ query: 'balanced 0.290', scope: 'personal' }), [mine])
})
test('unfinished reviews stay findable even when every flick was excluded', () => {
  assert.deepEqual(search({ scope: 'flagged' }), [excluded])
  const row = rows.find((r) => r.session.id === excluded.id)!
  assert.equal(row.pending, 1)
  assert.equal(row.summary.count, 0)
})
test('review clips do not appear under personal sensitivity or DPI', () => {
  assert.deepEqual(search({ sensitivity: '0.290' }), [mine])
  assert.deepEqual(search({ query: '800', scope: 'review' }), [])
  assert.deepEqual(search({ scope: 'review' }), [other])
  assert.deepEqual(search({ scope: 'personal' }), [excluded, earlier, mine])
})
test('saved order and play order are independent and searches do not mutate history', () => {
  assert.deepEqual(search({}), [excluded, other, earlier, mine])
  assert.deepEqual(search({ sort: 'newest' }), [mine, earlier, excluded, other])
  assert.deepEqual(search({ sort: 'oldest' }), [other, excluded, earlier, mine])
  assert.deepEqual(
    rows.map((row) => row.session),
    list,
  )
  assert.equal(mine.events.length, 2)
})
test('sorts use included flicks, distinguish a zero from no score, and fall back to the play date', () => {
  const miss = session(5, { events: [flick(1, { outcome: 'under' })] })
  const index = indexSessions([...list, miss], current)
  const result = selectSessions(index, { ...defaultHistoryFilters, sort: 'accuracy' })
  assert.deepEqual(
    result.map((row) => row.session),
    [mine, other, earlier, miss, excluded],
  )
  assert.equal(result[0].summary.accurate, 100)
  assert.equal(result[0].summary.count, 1)
  assert.deepEqual(search({ sort: 'flicks' }), [other, earlier, mine, excluded])
  assert.equal(search({ sort: 'score' }).at(-1), excluded)
  assert.deepEqual(selectSessions([], defaultHistoryFilters), [])
})
