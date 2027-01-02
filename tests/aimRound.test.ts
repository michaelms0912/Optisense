import test from 'node:test'
import assert from 'node:assert/strict'
import {
  practiceAngles,
  practiceReps as chooseReps,
  targetFor,
  scoreClick,
  roundStats,
  roundCue,
  comparableRounds,
  type Attempt,
  type Rep,
} from '../src/aimRound'
import { flick, session } from './helpers'

const practiceReps = (clip: ReturnType<typeof session>) => chooseReps(practiceAngles(clip))

test('direction selection uses target geometry and keeps alternating sides in the full round', () => {
  const events = Array.from({ length: 20 }, (_, i) => {
    const e = flick(i + 1, { direction: 'right', outcome: 'over' })
    e.trace![0].x = i % 2 ? 0.35 : 0.65
    return e
  })
  const angles = practiceAngles(session(1, { events }))
  assert.equal(chooseReps(angles).filter((r) => r.x < 0).length, 5)
  assert.equal(chooseReps(angles, 'left').filter((r) => r.x < 0).length, 10)
  assert.deepEqual(chooseReps(angles, 'down'), [])
})

test('only verified starts drive practice and each rep maps to its exact source', () => {
  const good = flick(1)
  const miss = flick(2, { outcome: 'under', added: true })
  const invalid = [
    flick(3, { outcome: 'over', ignored: true }),
    flick(4, { outcome: 'over', feedback: 'ability' }),
    flick(5, { outcome: 'under', feedback: 'map' }),
    flick(6, { outcome: 'under', trace: undefined }),
    flick(7, { outcome: 'under', flickMs: 300 }),
    flick(8, { outcome: 'over', trace: [{ time: 7.8, x: 0.501, y: 0.5, radius: 0.01 }] }),
  ]
  assert.deepEqual(practiceReps(session(2, { events: invalid })), [])
  const reps = practiceReps(session(1, { events: [good, miss, ...invalid] }))
  assert.equal(reps.length, 10)
  assert.ok(reps.every((r) => r.event === miss))
  assert.ok(practiceReps(session(1, { events: [good] })).every((r) => r.event === good))
  const many = session(1, {
    events: Array.from({ length: 100 }, (_, i) => flick(i + 1, { outcome: 'over' })),
  })
  const round = practiceReps(many)
  assert.equal(new Set(round.map((r) => r.event.time)).size, 10)
  assert.ok(round.some((r) => r.event.time > 90))
  assert.deepEqual(practiceReps(many), round)
})

test('different short reaches remain distinct on narrow screens, with no clipped targets', () => {
  const e = flick(1, { direction: 'down' })
  e.trace![0].x = 0.47
  e.trace![0].y = 0.54
  const reps = practiceReps(session(1, { events: [e] }))
  const [first, short, long] = reps.map((r) => targetFor(r, 256, 340, true))
  assert.ok(first.x < 128 && first.y > 170)
  assert.ok(short.x > first.x && long.x < first.x)
  for (const [width, height] of [
    [256, 340],
    [620, 168],
    [940, 430],
  ]) {
    for (const touch of [false, true]) {
      for (const [x, y] of [
        [0, 0.48],
        [-0.1, 0.01],
        [0.4, 0],
        [0.01, -0.06],
        [0.45, 0.25],
      ]) {
        const spot = targetFor({ ...reps[0], x, y }, width, height, touch)
        assert.ok(spot.x >= spot.radius && spot.y >= spot.radius)
        assert.ok(width - spot.x >= spot.radius && height - spot.y >= spot.radius)
        assert.ok(Math.abs((spot.x - width / 2) * y - (spot.y - height / 2) * x) < 1e-7)
      }
    }
  }
  assert.ok(Math.abs((first.y - 170) / (first.x - 128) - (0.04 * 1080) / (-0.03 * 1920)) < 1e-7)
})

test('signed errors follow the recorded vector, including vertical and diagonal flicks', () => {
  const target = { x: 100, y: 100, radius: 10 }
  for (const [x, y] of [
    [0, -1],
    [-1, 0],
    [1, 1],
    [0.5, -1],
  ]) {
    const rep: Rep = { x, y, event: flick(1), radius: 0.01 }
    const score = (dx: number, dy: number) => scoreClick(rep, target, { x: 100 + dx, y: 100 + dy })
    assert.equal(score(10, 0), 'hit')
    assert.equal(score(8, 6), 'hit')
    assert.equal(score(x * 12, y * 12), 'over')
    assert.equal(score(-x * 14, -y * 14), 'under')
    assert.equal(score(-y * 16, x * 16), 'side')
  }
})

test('feedback distinguishes a recurring error from one miss and compares only full matching rounds', () => {
  const reps = practiceReps(session(1, { events: [flick(1)] }))
  const attempts: Attempt[] = reps.map((rep, i) => ({
    rep,
    width: 800,
    height: 400,
    pointer: 'mouse',
    target: targetFor(rep, 800, 400, false),
    click: { x: 100, y: 200 },
    result: i === 0 ? 'over' : 'hit',
    ms: i === 1 ? 5000 : 200 + 10 * i,
  }))
  assert.equal(roundStats(attempts).median, 255)
  assert.equal(roundStats(attempts).hits, 9)
  assert.equal(roundStats(attempts).misses[0].rep, reps[0])
  assert.doesNotMatch(roundCue(attempts), /earlier/)
  const repeat = attempts.map((a) => ({ ...a }))
  repeat[2].result = 'over'
  assert.match(roundCue(repeat), /2 rightward flicks went past the target.+earlier/)
  assert.ok(comparableRounds(attempts, repeat))
  assert.ok(!comparableRounds(attempts, repeat.slice(1)))
  for (const change of [{ width: 400 }, { height: 300 }, { pointer: 'touch' }, { rep: reps[3] }])
    assert.ok(
      !comparableRounds(
        attempts,
        repeat.map((a, i) => (i === 2 ? { ...a, ...change } : a)),
      ),
    )
})
