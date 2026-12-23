import assert from 'node:assert/strict'
import test from 'node:test'
import { labelDetection, applyFeedback } from '../src/feedback'
import { cleanSession } from '../src/backup'
import { pack, unpack } from '../src/pack'
import { included } from '../src/optimizer'
import { session, flick } from './helpers'

const signature = '128aa532'.repeat(5)
const target = flick(1, { signature, confidence: 'high' })
const ability = labelDetection(target, 'ability')
test('an exact negative shape is reviewable and a confirmed enemy overrules it', () => {
  const tagged = session(1, { events: [ability] })
  assert.equal(included(tagged).events.length, 0)
  const [flagged] = applyFeedback([target], [tagged], 'red')
  assert.equal(flagged.ignored, true)
  assert.equal(flagged.confidence, 'low')
  assert.equal(flagged.feedback, undefined)
  const enemy = labelDetection(flagged, 'enemy')
  assert.equal(enemy.ignored, undefined)
  assert.equal(labelDetection(enemy).ignored, true)
  assert.deepEqual(applyFeedback([target], [tagged, session(2, { events: [enemy] })], 'red'), [target])
  assert.deepEqual(applyFeedback([target], [tagged], 'yellow'), [target])
  assert.deepEqual(applyFeedback([target], [{ ...tagged, demo: true }], 'red'), [target])
})
test('two approximate matches are needed to flag a similar outline', () => {
  const similar = { ...target, signature: '0' + signature.slice(1) }
  const tagged = session(2, { events: [labelDetection(similar, 'map')] })
  assert.equal(applyFeedback([target], [tagged], 'red')[0].ignored, undefined)
  assert.ok(
    applyFeedback(
      [target],
      [tagged, session(3, { events: [labelDetection(similar, 'teammate')] })],
      'red',
    )[0].ignored,
  )
})
test('feedback and per-recording details survive storage and compressed sync', async () => {
  const clip = session(7, {
    map: 'Lotus',
    agent: 'Fade',
    agentKey: '1234',
    mapKey: '5678',
    warmupMinutes: 0,
    playedMinutes: 54,
    sourceWidth: 1920,
    sourceHeight: 1080,
    sourceFps: 60,
    skippedSeconds: 7,
    events: [{ ...ability, direction: 'down' }],
  })
  assert.deepEqual(cleanSession(clip), clip)
  assert.deepEqual(await unpack(await pack(clip)), clip)
})
