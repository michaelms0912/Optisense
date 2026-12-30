import assert from 'node:assert/strict'
import test from 'node:test'
import { defaults } from '../src/data'
import { simulateFlick, simulationLimits } from '../src/replaySimulation'
import { estimateHead } from '../src/trace'
import { flick } from './helpers'

const focal = defaults.width / (2 * Math.tan((51.5 * Math.PI) / 180))
const pixel = (degrees: number) => focal * Math.tan((degrees * Math.PI) / 180)
const sample = (time: number, deg: number, vertical = 0) => ({
  time,
  x: 0.5 + pixel(deg) / defaults.width,
  y: 0.5 + pixel(vertical) / defaults.height,
  radius: 0.008,
})
const trace = [sample(0.8, 25), sample(0.9, 18), sample(0.95, 7), sample(1, -2), sample(1.04, 0)]
const event = flick(1, { outcome: 'over', flickMs: 100, x: 0.5 - trace[3].x, y: 0, trace })

test('a 10% smaller turn removes a two degree overshoot from a 20 degree flick', () => {
  const original = structuredClone(event)
  const test = simulateFlick(event, defaults, 0.288)!
  assert.ok(Math.abs(test.observedPx - pixel(2)) < 1e-6)
  assert.ok(test.simulatedPx < 1e-6)
  const { observed, simulated } = test.frame(trace[3])!
  assert.equal(observed.length, 3)
  assert.deepEqual(observed[0], simulated[0])
  assert.deepEqual(observed.at(-1), { x: 0.5, y: 0.5 })
  assert.ok(Math.abs(simulated.at(-1)!.x - trace[3].x) < 1e-6)
  assert.deepEqual(event, original)
})

test('matching the setting preserves both axes and stops each path at the displayed frame', () => {
  const vertical = { ...event, trace: [sample(0.9, 4, 8), sample(0.95, 1, 4), sample(1, 0, 1)] }
  const test = simulateFlick(vertical, defaults, defaults.sensitivity)!
  assert.equal(test.observedPx, test.simulatedPx)
  assert.ok(Math.abs(test.observedPx - pixel(1)) < 1e-6)
  for (const t of [0.9, 0.7, 1.1, NaN]) assert.equal(test.frame(estimateHead(vertical, t)), undefined)
  const between = test.frame(estimateHead(vertical, 0.93))!
  assert.equal(between.observed.length, 2)
  assert.deepEqual(between.observed, between.simulated)
  assert.deepEqual(between.observed.at(-1), { x: 0.5, y: 0.5 })
  assert.equal(simulateFlick(event, defaults, 0.288)!.frame(trace[4]), undefined)
})

test('unusable paths, exclusions, manual flicks and non-enemies cannot simulate', () => {
  for (const item of [
    { ...event, ignored: true },
    { ...event, added: true },
    { ...event, feedback: 'map' as const },
    { ...event, trace: undefined },
    { ...event, trace: trace.slice(0, 3) },
    { ...event, trace: trace.slice(2) },
    { ...event, trace: [trace[1], sample(0.99, 1), trace[3]] },
  ])
    assert.equal(simulateFlick(item, defaults, 0.288), undefined)
})

test('the simulation slider uses valid 0.001 settings and stays near the recorded value', () => {
  assert.deepEqual(simulationLimits(0.32), { min: 0.24, max: 0.4, example: 0.288 })
  assert.equal(simulationLimits(10).max, 10)
  assert.equal(simulationLimits(0.001).min, 0.001)
  for (const x of [0.239, 0.401, NaN, Infinity])
    assert.equal(simulateFlick(event, defaults, x), undefined)
})
