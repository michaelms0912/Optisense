import assert from 'node:assert/strict'
import test from 'node:test'
import { detectionEvidence } from '../src/evidence'
import { flick } from './helpers'

test('manual or unsupported entries have no detection score', () => {
  assert.equal(detectionEvidence(flick(1)), null)
  assert.equal(detectionEvidence(flick(1, { confidence: 'low', added: true })), null)
  assert.equal(detectionEvidence(flick(1, { confidence: 'high', trace: undefined })), null)
})

test('detection evidence uses only the approach to landing and respects the evidence band', () => {
  const trace = Array.from({ length: 7 }, (_, i) => ({
    time: (24 + i) / 30,
    x: 0.65 - i * 0.025,
    y: 0.5,
    radius: 0.01,
  }))
  const event = flick(1, { confidence: 'high', trace })
  assert.equal(detectionEvidence(event), 100)
  const distant = { ...trace[0], time: 0.71, radius: 0.02 }
  assert.equal(
    detectionEvidence({ ...event, trace: [distant, ...trace, { ...distant, time: 1.02 }] }),
    100,
  )
  const sparse = { ...event, trace: trace.filter((_, i) => i % 3 === 0) }
  assert.ok(detectionEvidence(sparse)! < detectionEvidence(event)!)
  assert.ok(detectionEvidence({ ...event, confidence: 'medium' })! < detectionEvidence(sparse)!)
  assert.ok(detectionEvidence({ ...event, confidence: 'low' })! < 35)
  trace[2].radius *= 1.5
  assert.ok(detectionEvidence(event)! < 100)
})
