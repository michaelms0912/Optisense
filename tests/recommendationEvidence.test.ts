import test from 'node:test'
import assert from 'node:assert/strict'
import { biasSample, checkImpact, evidenceFor } from '../src/recommendationEvidence'
import { compare, recommend } from '../src/optimizer'
import { session, flick } from './helpers'

test('the inspector counts the same deduplicated, included flicks as the optimizer', () => {
  const clip = session(1, {
    events: [
      flick(1, { outcome: 'over', direction: 'left' }),
      flick(2, { outcome: 'under', direction: 'up' }),
      flick(3, { outcome: 'under', direction: 'left', ignored: true }),
    ],
  })
  const history = [
    session(1),
    session(2),
    session(2, { events: [flick(4, { added: true })] }),
    session(3, { sensitivity: 0.3 }),
    session(4, { reviewOnly: true, dpi: 1600, polling: 500 }),
    session(5, { demo: true }),
    session(6, { events: [flick(5, { ignored: true })] }),
  ]
  const { groups, left, right, over, under, baseline } = evidenceFor(clip, history)
  assert.deepEqual(
    groups.current.map((r) => r.count),
    [2, 1],
  )
  assert.equal(groups.current[0].clip, clip)
  assert.equal(baseline, recommend(clip, history).confidence)
  assert.equal(
    groups.current.reduce((n, c) => n + c.count, 0),
    compare(clip, history).find((c) => c.sensitivity === clip.sensitivity)?.count,
  )
  assert.deepEqual([left, right, over, under], [1, 1, 1, 1])
  assert.deepEqual(
    groups.other.map((r) => r.clip.id),
    [history[3].id],
  )
  assert.deepEqual(
    groups.excluded.map((r) => r.reasons),
    [['No included flicks'], ['Review only']],
  )
})

test('recording mismatches show every setup difference in the same direction', () => {
  const mismatch = session(2, {
    sensitivity: 0.1,
    dpi: 1600,
    width: 1280,
    height: 720,
    mode: 'Competitive',
    polling: 500,
    color: 'yellow',
    quality: 'full',
    map: 'Lotus',
    warmup: 2,
  })
  const { groups } = evidenceFor(session(1), [mismatch])
  assert.deepEqual(groups.excluded[0].reasons, [
    'Competitive → Practice range',
    '1600 DPI → 800 DPI',
    '1280 × 720 → 1920 × 1080',
    '500 Hz → 1000 Hz',
    'yellow outlines → red outlines',
    'full analysis → eco analysis',
  ])
  assert.equal(groups.other.length, 0)
})

test('minimum sample counts horizontal flicks toward the overall total without counting vertical attempts twice', () => {
  assert.deepEqual(biasSample(5, 2, 1), { left: 6, right: 7, needed: 25 })
  assert.deepEqual(biasSample(29, 3, 2), { left: 5, right: 6, needed: 11 })
  assert.deepEqual(biasSample(30, 8, 8), { left: 0, right: 0, needed: 0 })
  assert.deepEqual(biasSample(70, 20, 7), { left: 0, right: 1, needed: 1 })
})

test('impact checks recompute just the selected omission while preserving history', () => {
  const targets = Array.from({ length: 21 }, (_, i) =>
    flick(i + 1, { direction: i % 2 ? 'left' : 'right', outcome: 'over' }),
  )
  const a = session(1, { events: targets })
  const b = session(2, { events: targets })
  const history = [a, b]
  const before = structuredClone(history)
  const result = recommend(b, history, 'Control')
  assert.ok(result.adjustment < 0)
  assert.deepEqual(checkImpact(b, history, 'Control', result, a.id), {
    changed: true,
    sensitivity: b.sensitivity,
    confidence: recommend(b, [b], 'Control').confidence,
  })
  assert.deepEqual(history, before)
  assert.equal(checkImpact(b, history, 'Control', result, b.id), undefined)
  assert.equal(checkImpact({ ...b, demo: true }, history, 'Control', result, a.id), undefined)
  assert.equal(checkImpact({ ...b, reviewOnly: true }, history, 'Control', result, a.id), undefined)
})

test('the starting confidence can exceed the capped advice for a cold start', () => {
  const clip = session(1, { warmup: 2 })
  const history = [clip, session(2), session(3)]
  assert.equal(evidenceFor(clip, history).baseline, 70)
  assert.equal(recommend(clip, history).confidence, 35)
})
