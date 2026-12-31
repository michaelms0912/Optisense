import test from 'node:test'
import assert from 'node:assert/strict'
import { estimatedShots, shotHead } from '../src/duelLogic'
import { position, readSpray, spraySets } from '../src/spray'
import type { HeadSample, ReviewTarget, Shot } from '../src/types'
import { flick } from './helpers'

function head(time: number, x: number, y: number): HeadSample {
  return { time, x: 0.5 - x * 0.01, y: 0.5 + y * 0.02, radius: 0.01 }
}

function marked(heights: number[], horizontal?: number[]) {
  const shots = heights.map((value, i): Shot => {
    const time = 1 + i / 10
    return { kind: i ? 'Spray' : 'First bullet', time, head: head(time, horizontal?.[i] ?? 0, value) }
  })
  return flick(1, { duel: { shots } })
}

function measure(heights: number[], horizontal?: number[]) {
  const target = marked(heights, horizontal)
  const [run] = spraySets([target], []).marks
  return readSpray(run, 2)
}

const automatic = (event: ReviewTarget, times: number[]) =>
  spraySets([event], estimatedShots([event], times)).estimates
const cues = [1, 1.1, 1.2, 1.3, 1.4]
const trace = Array.from({ length: 9 }, (_, i) => head(1 + i / 20, 0, 0))

test('sprays need four successive firing times and do not combine held out or separate attempts', () => {
  const target = flick(1, { trace })
  assert.equal(automatic(target, cues.slice(0, 3)).length, 0)
  assert.equal(automatic(target, [1, 1.09, 1.35, 1.45]).length, 0)
  assert.equal(automatic(target, [1, 1.01, 1.1, 1.2]).length, 0)
  assert.equal(automatic(target, [1, 1.25, 1.5, 1.75]).length, 1)
  assert.equal(automatic({ ...target, ignored: true }, cues).length, 0)
  assert.equal(automatic({ ...target, added: true }, cues).length, 0)
  const hand = marked([0, 0, 0, 0])
  assert.equal(spraySets([{ ...hand, ignored: true }], []).marks.length, 0)
  hand.duel!.shots![3].time += 0.4
  assert.equal(spraySets([hand], []).marks.length, 0)
})

test('crosshair offsets use frame width as the radius unit, upward and rightward are positive', () => {
  const reading = measure([0, 1, 0, -2], [0, 0, 1, 3])
  assert.equal(reading.aligned, 3)
  assert.equal(position(reading.points[0]!), 'Centered')
  assert.equal(position(reading.points[3]!), '3.0 r right · 2.0 r low')
  assert.equal(reading.points[3]?.source, 'Marked')
})

test('overcorrection requires sustained errors across the head, in either direction', () => {
  for (const sign of [1, -1]) {
    const values = [0, 1.5, 1.8, 0.2, -1.7, -2].map((v) => v * sign)
    for (const reading of [
      measure(values),
      measure(
        values.map(() => 0),
        values,
      ),
    ]) {
      assert.equal(reading.finding.title, 'Possible overcorrection')
      assert.equal(reading.finding.focus, 4)
      assert.match(reading.finding.detail, /2–3.*5–6/)
    }
  }
  for (const reading of [
    measure([0, 0, 1.6, -2, -1.7]), // isolated high
    measure([1.6, 2, -2, -1.7], [5, 5, 5, 5]), // crosses height well outside target
    measure([0, 0.9, 1, -1.1, -0.8]),
    measure([2, 2, 1.6, -1.8]), // isolated low
  ])
    assert.notEqual(reading.finding.title, 'Possible overcorrection')
})

test('descriptions distinguish an existing offset, recoil-like drift, recovery and steady control', () => {
  assert.equal(measure([0, 0.8, 2, 2.4]).finding.title, 'Aim climbed')
  assert.equal(measure([0, -0.6, -2, -2]).finding.title, 'Aim dropped')
  assert.equal(measure([-2, -1.8, -2, -1.9]).finding.title, 'Finished low')
  assert.equal(measure([0, 0, 0, 0], [0, 0, -1.8, -2]).finding.title, 'Drifted left')
  assert.equal(measure([0, 0, 0, 0], [0, 0, 1.8, 2]).finding.title, 'Drifted right')
  assert.equal(measure([2, 1.8, 0.3, 0]).finding.title, 'Back on target')
  assert.equal(measure([0, 0.8, 0.6, 0]).finding.title, 'Held on the head')
})

test('a gap, a size change or a one-frame track jump breaks the path between shot times', () => {
  for (const altered of [
    trace.filter((_, i) => i !== 3),
    trace.map((s, i) => (i === 3 ? { ...s, radius: 0.035 } : s)),
    trace.map((s, i) => (i === 3 ? { ...s, x: 0.85 } : s)),
  ]) {
    const [run] = automatic(flick(1, { trace: altered }), cues)
    const result = readSpray(run, 2)
    assert.equal(result.measured, 5)
    assert.equal(result.best.length, 3)
    assert.equal(result.finding.title, 'Too little tracking')
    assert.equal(result.segments.length, 2)
  }
})

test('only measured shots are plotted, with short interpolation labeled and late shots kept for timing', () => {
  const target = flick(1, { trace })
  const [run] = automatic(target, [1, 1.12, 1.2, 1.3, 1.4, 1.5, 1.6])
  const result = readSpray(run, 2)
  assert.equal(result.measured, 5)
  assert.equal(result.best.length, 5)
  assert.equal(result.points[1]?.source, 'Interpolated')
  assert.equal(result.points[5], undefined)
  assert.equal(result.points[6], undefined)
  const missing = marked([0, 0, 0, 0])
  missing.trace = []
  for (const shot of missing.duel!.shots!) delete shot.head
  const report = readSpray(spraySets([missing], []).marks[0], 2)
  assert.equal(report.measured, 0)
  assert.equal(report.finding.title, 'Too little tracking')
})

test('a verified transfer ends the initial spray and later shots need their own head markers', () => {
  const target = marked([0, 0, 0, 0, 0, 0, 0, 0])
  target.trace = Array.from({ length: 16 }, (_, i) => head(1 + i / 20, 0, 0))
  const shots = target.duel!.shots!
  shots[4].kind = 'Transfer'
  delete shots[5].head
  const original = structuredClone(target)
  const sets = spraySets(
    [target],
    estimatedShots(
      [target],
      shots.map((s) => s.time),
    ),
  )
  assert.equal(sets.marks.length, 2)
  assert.equal(sets.estimates.length, 1)
  assert.equal(sets.estimates[0].shots.length, 4)
  assert.equal(readSpray(sets.marks[1], 2).measured, 3)
  assert.equal(shotHead(target, shots[5].time), undefined)
  assert.deepEqual(target, original)
  const killed = flick(1, { trace, duel: { end: { time: 1.2, kind: 'Kill' } } })
  assert.equal(automatic(killed, cues).length, 0)
})

test('a missing outline between measured shots breaks a spray diagnosis', () => {
  const broken = trace.map((p, i) => (i === 3 ? { ...p, outlineVisible: false } : p))
  const [run] = automatic(flick(1, { trace: broken }), cues)
  const result = readSpray(run, 2)
  assert.equal(result.measured, 5)
  assert.equal(result.best.length, 3)
  assert.equal(result.finding.title, 'Too little tracking')
})
