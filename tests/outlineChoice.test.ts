import assert from 'node:assert/strict'
import test from 'node:test'
import { reliableOutline } from '../src/recordingQuality'

const samples = (xs: number[], interval = 0.5) =>
  xs.map((x, index) => [{ x, y: 0, radius: 3, t: index * interval }])

test('automatic color selection needs repeated, separated hits and a clear lead', () => {
  const moving = samples([-15, -6, 9, 18])
  assert.equal(reliableOutline(moving, 0), true)
  assert.equal(reliableOutline(moving, 1), true)
  assert.equal(reliableOutline(samples([-18, -11, -3, 6, 14, 19, 26]), 2), true)
  assert.equal(reliableOutline(moving, 2), false)
  assert.equal(reliableOutline(moving.slice(0, 3), 0), false)
  assert.equal(reliableOutline(samples([-15, -6, 9, 18], 0.01), 0), false)
})

test('fixed marks, one stray hit and crowded scenes cannot change the default', () => {
  assert.equal(reliableOutline(samples([20, 20, 21, 20]), 0), false)
  assert.equal(reliableOutline(samples([20, 20, 21, 20, -40]), 0), false)
  const crowded = samples([-15, -6, 9, 18]).map(([head]) => [head, { ...head, x: 99 }])
  assert.equal(reliableOutline(crowded, 0), false)
})
