// Evaluation only. See holdout.py for setup. These are enemy boxes, not head labels.
// Only the second sample includes frames without labeled enemies.
// Run check.mjs and sweep.mjs separately for ability and map clutter.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Outlines } from '../../src/vision.ts'

const unseen = process.argv.includes('--unseen')
const [cache, comparison] = process.argv.slice(2).filter((a) => a !== '--unseen')
const Detector = comparison ? (await import(pathToFileURL(resolve(comparison)))).Outlines : Outlines
const labels = JSON.parse(readFileSync(join(cache, 'labels.json'), 'utf8'))
const frames = labels.map((row) => row.filter((box) => box.enemy))
assert.equal(frames.length, unseen ? 300 : 120)
assert.equal(frames.flat().length, unseen ? 192 : 125)

// One ring per enemy, one enemy per ring. Reassign earlier matches in overlaps
// so the result is independent of ring order. Extra rings count as false positives.
function match(rings, boxes) {
  const assigned = new Map()
  function place(ring, seen) {
    for (const box of boxes) {
      if (seen.has(box)) continue
      if (Math.abs(ring.x + 320 - box.x) > box.w / 2 || Math.abs(ring.y + 180 - box.y) > box.h / 2)
        continue
      seen.add(box)
      if (!assigned.has(box) || place(assigned.get(box), seen)) {
        assigned.set(box, ring)
        return true
      }
    }
    return false
  }
  for (const ring of rings) place(ring, new Set())
  return assigned
}

// Break down misses by the box criteria already used in features.mjs. Both
// groups count in the overall score, including cropped and very small targets.
const nominal = (b) =>
  b.h >= 28 &&
  b.h <= 220 &&
  b.y - b.h / 2 >= 47 &&
  b.y + b.h / 2 <= 302 &&
  b.x - b.w / 2 > 140 &&
  b.x + b.w / 2 < 500

let hits = 0,
  targets = 0,
  nominalHits = 0,
  nominalTargets = 0,
  predictions = 0,
  empty = 0,
  falseAlerts = 0,
  complete = 0
for (const [i, boxes] of frames.entries()) {
  const frame = new Uint8ClampedArray(readFileSync(join(cache, i + '.rgba')))
  assert.equal(frame.length, 640 * 360 * 4)
  const rings = new Detector().detect(0, frame, 640, 360, 'red')
  const matched = match(rings, boxes)
  for (const box of boxes.filter(nominal)) {
    nominalTargets++
    if (matched.has(box)) nominalHits++
  }
  if (!boxes.length) {
    empty++
    if (rings.length) falseAlerts++
  }
  hits += matched.size
  targets += boxes.length
  predictions += rings.length
  if (matched.size === boxes.length && matched.size === rings.length) complete++
}

const rate = (n, d) => (d ? `${n}/${d} (${((100 * n) / d).toFixed(2)}%)` : 'n/a')
console.log('Red outlines, all labeled enemy boxes (no size or position exclusions)')
console.log('Precision', rate(hits, predictions), 'extra rings', predictions - hits)
console.log('Recall', rate(hits, targets), 'missed enemies', targets - hits)
console.log('Frames with no extra or missing rings', rate(complete, frames.length))
console.log('Recall within training size and position bounds', rate(nominalHits, nominalTargets))
console.log('Recall outside those bounds', rate(hits - nominalHits, targets - nominalTargets))
if (empty) console.log('Enemy-free frames with rings', rate(falseAlerts, empty))
