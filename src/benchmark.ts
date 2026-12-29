import type { AimEvent } from './types'

// One-to-one scoring with the same 640px coordinates and tolerance as tools/detector/replay.mjs.
export function benchmarkMatches(expected: (number | string)[][], predicted: (number | string)[][]) {
  const extra = new Set(predicted)
  let matches = 0
  for (const [index, x, y, r, direction] of expected) {
    let nearest: (number | string)[] | undefined,
      distance = Number(r) + 1
    for (const point of extra) {
      if (point[3] !== direction || Math.abs(Number(point[0]) - Number(index)) > (direction ? 1 : 0))
        continue
      const d = Math.hypot(Number(x) - Number(point[1]), Number(y) - Number(point[2]))
      if (d <= distance) {
        distance = d
        nearest = point
      }
    }
    if (nearest) {
      matches++
      extra.delete(nearest)
    }
  }
  return {
    matches,
    extra: extra.size,
    missed: expected.length - matches,
    precision: predicted.length ? (100 * matches) / predicted.length : null,
    recall: expected.length ? (100 * matches) / expected.length : null,
  }
}

// The generator in tests/sample.py schedules one target every 35 frames.
// Score by time window so a dropped flick cannot shift all later outcomes.
export function drillScore(events: AimEvent[]) {
  const expected = 'OAAOAUAOAAOA'.repeat(3).slice(0, -1) + 'O'
  const trials = new Map<number, AimEvent[]>()
  let extra = 0
  for (const e of events) {
    if (e.ignored) continue
    const i = Math.floor(Math.round(e.time * 30) / 35)
    if (i < 0 || i >= expected.length) {
      extra++
      continue
    }
    const rows = trials.get(i) ?? []
    rows.push(e)
    trials.set(i, rows)
  }
  let correct = 0
  for (const [i, rows] of trials) {
    if (rows.length === 1 && rows[0].outcome[0].toUpperCase() === expected[i]) correct++
    extra += rows.length - 1
  }
  return { correct, total: expected.length, missed: expected.length - trials.size, extra }
}
