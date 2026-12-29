import assert from 'node:assert/strict'
import test from 'node:test'
import { beginReview, decide, needsReview, reviewProgress, undoDecision } from '../src/reviewQueue'
import { feedbackModel } from '../src/feedback'
import { readBackup, makeBackup } from '../src/backup'
import { included } from '../src/optimizer'
import { flick, session } from './helpers'

const held = flick(1, { confidence: 'low', ignored: true, signature: 'a'.repeat(40) })
const similar = flick(2, {
  confidence: 'low',
  ignored: true,
  reviewReason: 'similar',
  signature: 'b'.repeat(40),
})

test('review queue respects previous labels, manual exclusions, restorations and added flicks', () => {
  const others = [
    flick(3, { ignored: true }),
    flick(4, { ignored: true, confidence: 'high' }),
    flick(5, { ignored: true, confidence: 'low', added: true }),
    flick(6, { ignored: true, confidence: 'low', feedback: 'enemy' }),
    flick(7, { ignored: true, confidence: 'low', feedback: 'map' }),
    flick(8, { confidence: 'low', reviewReason: 'similar' }),
    flick(9, { confidence: 'low' }),
  ]
  assert.deepEqual([...others, held, similar].filter(needsReview), [held, similar])
  assert.equal(beginReview(others), undefined)
  assert.equal(needsReview(flick(10, { ignored: true, reviewReason: 'similar' })), true)
})

test('enemy confirmations, rejected targets and unlabelled restores persist through backups', () => {
  for (const label of ['ability', 'corpse', 'map', 'teammate'] as const) {
    const events = [
      decide(held, 'enemy'),
      decide(similar, label),
      decide(flick(3, { ...held, time: 3 }), 'restore'),
    ]
    const row = session(1, { events })
    const [restored] = readBackup(makeBackup([row], row)).sessions
    assert.deepEqual(
      included(restored).events.map((e) => e.time),
      [1, 3],
    )
    assert.deepEqual(
      restored.events.map((e) => e.feedback),
      ['enemy', label, undefined],
    )
    assert.deepEqual(feedbackModel([restored], row.color), [
      { key: held.signature, enemy: true },
      { key: similar.signature, enemy: false },
    ])
    assert.equal(beginReview(restored.events), undefined)
    assert.deepEqual(undoDecision(events[0]), held)
    assert.deepEqual(undoDecision(events[1]), similar)
  }
})

test('skips last one pass, while progress is calculated from the latest session', () => {
  const queue = beginReview([held, similar])!
  const partial = { ...queue, skipped: new Set([similar.time]) }
  const next = decide(held, 'restore')
  const rows = [next, similar, flick(7, { ignored: true, confidence: 'low' })]
  const p = reviewProgress(
    { ...partial, last: { time: held.time, decision: 'restore' } },
    structuredClone(rows),
  )
  assert.deepEqual(
    [p.total, p.reviewed, p.included, p.dismissed, p.skipped, p.pending.length],
    [2, 1, 1, 0, 1, 0],
  )
  assert.deepEqual(undoDecision(p.undo!), held)
  assert.deepEqual(reviewProgress(queue, rows).pending, [similar])
  assert.equal(needsReview(similar), true)
})

test('undo preserves independent edits and cannot overwrite another decision or a replacement track', () => {
  const queue = { ...beginReview([held])!, last: { time: held.time, decision: 'map' as const } }
  const edited = { ...decide(held, 'map'), duel: { terrain: 'Stairs' as const } }
  const progress = reviewProgress(queue, [edited])
  assert.deepEqual(undoDecision(progress.undo!), { ...held, duel: edited.duel })
  assert.equal(reviewProgress(queue, [decide(held, 'enemy')]).undo, undefined)
  assert.equal(reviewProgress(queue, [{ ...edited, signature: '1'.repeat(40) }]).total, 0)
})
