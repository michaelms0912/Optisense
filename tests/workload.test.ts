import assert from 'node:assert/strict'
import { test } from 'node:test'
import { restTime, scanTimer, timeLeft } from '../src/workload'

test('estimates use the media clock on long clips and ignore pause time', () => {
  const timer = scanTimer()
  assert.equal(timer.update(0, 3600, 0), undefined)
  assert.equal(timer.update(1, 3600, 1000), 3599)
  timer.interrupt()
  assert.equal(timer.update(2, 3600, 50000), 3598)
  assert.equal(timer.update(3, 3600, 51000), 3597)
  assert.equal(timer.update(3585, 3600, 3633000), 15)
  assert.equal(timer.update(3600, 3600, 3648000), 0)
})

test('timer starts fresh when decode falls back and restarts the video', () => {
  const timer = scanTimer()
  timer.update(0, 100, 0)
  assert.equal(timer.update(5, 100, 1000), 19)
  assert.equal(timer.update(0, 100, 1500), undefined)
  assert.equal(timer.update(1, 100, 2500), 99)
  assert.equal(timer.update(3, 100, 3500), 88)
})

test('time left rounds to readable units', () => {
  assert.equal(timeLeft(3), 'Under 5 seconds')
  assert.equal(timeLeft(33), 'About 35 seconds')
  assert.equal(timeLeft(70), 'About a minute')
  assert.equal(timeLeft(120), 'About 2 minutes')
  assert.equal(timeLeft(3780), 'About 1 h 3 min')
})

test('Eco gives costly decode batches extra idle time without unbounded waits', () => {
  assert.equal(restTime('eco', 50, 33, 4), 100)
  assert.equal(restTime('eco', 200, 33, 4), 120)
})
