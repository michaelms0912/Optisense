import assert from 'node:assert/strict'
import test from 'node:test'
import { session, flick } from './helpers'
import { readMovement, movementGroups } from '../src/movement'
import { cleanSession } from '../src/backup'
import { applyFeedback, feedbackModel, labelDetection } from '../src/feedback'
import { replayIndex, searchReplays } from '../src/replayPairs'
import { bufferEstimate, restTime } from '../src/workload'
import { movements } from '../src/types'

test('movement tags, estimates and an explicit rejection survive recovery', () => {
  const event = flick(1, { duel: { engagement: 'Swing' } })
  assert.equal(readMovement(event, 16 / 9).kind, 'Wide swing')
  assert.equal(readMovement(event, 16 / 9).estimate, true)
  assert.equal(readMovement(flick(1), 16 / 9).kind, 'Unclassified')
  for (const movement of [...movements, 'Unclassified'] as const) {
    const s = session(1, { events: [{ ...event, duel: { ...event.duel, movement } }] })
    const e = cleanSession(s)!.events[0]
    assert.equal(readMovement(e, 16 / 9).kind, movement)
    assert.equal(readMovement(e, 16 / 9).estimate, false)
  }
  const vertical = flick(2)
  vertical.trace![0] = { time: 1.8, x: 0.5, y: 0.25, radius: 0.01 }
  assert.equal(readMovement(vertical, 16 / 9).kind, 'Vertical adjustment')
})
test('movement comparison counts only included flicks for accuracy and supports confirmed-only', () => {
  const e = flick(1, { duel: { movement: 'Stationary hold' } })
  const encounter = {
    trace: e.trace!,
    time: 2,
    x: 0,
    y: 0,
    duel: { engagement: 'Hold' as const, appeared: 1.6, responded: 1.7 },
  }
  const events = [e, encounter, { ...e, time: 3, ignored: true }]
  const [row] = movementGroups(events, 16 / 9)
  assert.deepEqual(
    [row.flicks, row.accurate, row.estimates, row.events.length, row.median],
    [1, 1, 1, 2, 150],
  )
  const [confirmed] = movementGroups(events, 16 / 9, true)
  assert.deepEqual(confirmed.events, [e])
})
test('personal examples stay out of review-only recordings and allow restoring false matches', () => {
  const event = flick(2, { signature: '1234'.repeat(10) })
  const rejected = labelDetection(event, 'corpse')
  const tagged = session(1, { events: [rejected] })
  assert.deepEqual(cleanSession(tagged), tagged)
  assert.deepEqual(feedbackModel([{ ...tagged, reviewOnly: true }], 'red'), [])
  const [flagged] = applyFeedback([event], [tagged], 'red')
  assert.equal(flagged.reviewReason, 'similar')
  const rows = replayIndex([tagged, session(2, { events: [flagged] })])
  assert.equal(searchReplays(rows, '', '', '', 'similar').length, 1)
  assert.equal(searchReplays(rows, 'corpse', '', '', 'labeled').length, 1)
  assert.ok(!labelDetection(flagged, 'enemy').ignored)
  assert.deepEqual(applyFeedback([event], [{ ...tagged, events: [labelDetection(rejected)] }], 'red'), [
    event,
  ])
})
test('scan estimates scale with frame size, throttling preserves the quality setting', () => {
  assert.ok(bufferEstimate(3840, 2160, 360, true) > bufferEstimate(1920, 1080, 360, false))
  assert.equal(restTime('balanced', 11, 17, 2), undefined)
  assert.ok(restTime('balanced', 45, 33, 2)! > restTime('balanced', 45, 33, 8)!)
  assert.equal(restTime('eco', 5, 50, 8), 45)
  assert.equal(restTime('full', 800, 33, 4), 32)
})
