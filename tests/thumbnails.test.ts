import assert from 'node:assert/strict'
import test from 'node:test'
import { thumbnails } from '../src/thumbnails'

const samples = (hits: (i: number) => boolean) =>
  Array.from({ length: 32 }, (_, time) => ({ frame: { time }, heads: hits(time) ? [{}] : [] }))

test('preview spans the recording when every frame or no frame has a detection', () => {
  for (const hit of [false, true]) {
    const times = thumbnails(samples(() => hit)).map((s) => s.frame.time)
    assert.equal(times.length, 8)
    assert.equal(times[0], 0)
    assert.equal(times.at(-1), 31)
    for (let i = 1; i < times.length; i++) {
      assert.ok(times[i] > times[i - 1] && times[i] - times[i - 1] <= 8)
    }
  }
})

test('preview keeps scarce detections and fills remaining slots across the timeline', () => {
  const frames = samples((i) => i === 1 || i === 2 || i === 3)
  const selected = thumbnails(frames)
  assert.equal(selected.length, 8)
  assert.deepEqual(
    selected.filter((s) => s.heads.length),
    frames.slice(1, 4),
  )
  assert.equal(selected.at(-1), frames.at(-1))
  assert.deepEqual(thumbnails(frames.slice(0, 5)), frames.slice(0, 5))
})

test('preview with many detections prioritizes hits throughout the recording', () => {
  const selected = thumbnails(samples((i) => i % 2 === 1))
  assert.equal(selected.length, 8)
  assert.ok(selected.every((s) => s.heads.length > 0))
  assert.equal(selected[0].frame.time, 1)
  assert.equal(selected.at(-1)!.frame.time, 31)
})
