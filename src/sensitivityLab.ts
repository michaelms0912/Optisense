import { playedAt } from './data'
import { conditionsDiffer } from './insightLogic'
import { matched, type Comparison, type Priority } from './optimizer'
import { mean, movementChecks, performanceScore, rate } from './sensitivity'
import type { Session } from './types'

export const metrics = [
  { key: 'score', label: 'Score', unit: '' },
  { key: 'accurate', label: 'Accuracy', unit: '%' },
  { key: 'smoothness', label: 'Smoothness', unit: '' },
  { key: 'flickMs', label: 'Flick time', unit: ' ms' },
] as const
type Metric = (typeof metrics)[number]['key']

function observation(clip: Session, priority: Priority) {
  const smoothness = clip.events.flatMap((e) => e.smoothness ?? [])
  return {
    clip,
    score: performanceScore(clip.events, priority),
    accurate: rate(clip.events, 'accurate'),
    flickMs: mean(clip.events.map((e) => e.flickMs)),
    smoothness: smoothness.length ? mean(smoothness) : null,
    paths: smoothness.length,
  }
}

export type Observation = ReturnType<typeof observation>

export function observations(session: Session, history: Session[], priority: Priority) {
  const sets = new Map<number, Observation[]>()
  const clips = matched(session, history).sort((a, b) => playedAt(b) - playedAt(a))
  for (const clip of clips) {
    const group = sets.get(clip.sensitivity) ?? []
    group.push(observation(clip, priority))
    sets.set(clip.sensitivity, group)
  }
  return sets
}

type Interval = { low: Comparison; high: Comparison; margin: number }
const blend = (x: number, a: number, b: number) => a + x * (b - a)

// Estimate only inside a consecutive triple of nearby, qualified settings.
// The held-out middle point checks the shape locally. The widest run deviation
// also sets a floor on the displayed uncertainty, even with a straight line.
// These are descriptive bounds, not calibrated prediction intervals.
export function estimateIntervals(
  ordered: Comparison[],
  sets: Map<number, Observation[]>,
  priority: Priority,
  key: Metric,
) {
  const results = new Map<number, Interval>()
  const data = ordered.map((row) => {
    if (!row.qualified || row[key] === null) return
    const full = sets.get(row.sensitivity)!.filter((r) => r.clip.events.length >= 15)
    if (key === 'smoothness' && full.filter((r) => r.paths >= 15).length < 2) return
    const value = row[key]
    const spread = Math.max(...full.map((r) => Math.abs((r[key] ?? value) - value)))
    return { row, clips: full.map((r) => r.clip), spread, value }
  })
  function compatible(a: Session[], b: Session[]) {
    if (conditionsDiffer(a, b)) return false
    const adjusted = movementChecks(a, b, priority)
    return adjusted.every((check) => check.scores !== null)
  }
  for (let i = 2; i < data.length; i++) {
    const a = data[i - 2],
      b = data[i - 1],
      c = data[i]
    if (!a || !b || !c) continue
    const low = a.row.sensitivity,
      mid = b.row.sensitivity,
      high = c.row.sensitivity
    if (mid > low * 1.2 || high > mid * 1.2) continue
    if (!compatible(a.clips, b.clips) || !compatible(b.clips, c.clips) || !compatible(a.clips, c.clips))
      continue
    const error = Math.abs(b.value - blend((mid - low) / (high - low), a.value, c.value))
    const margin = Math.ceil(Math.max(key === 'flickMs' ? 10 : 5, error, a.spread, b.spread, c.spread))
    for (const [left, right] of [
      [a, b],
      [b, c],
    ]) {
      const x = left.row.sensitivity
      if (Math.round((right.row.sensitivity - x) * 1000) < 2) continue
      results.set(x, {
        low: left.row,
        high: right.row,
        margin: Math.max(margin, results.get(x)?.margin ?? 0),
      })
    }
  }
  return [...results.values()]
}

export function estimate(intervals: Interval[], sensitivity: number, key: Metric) {
  const segment = intervals.find(
    ({ low, high }) => low.sensitivity < sensitivity && sensitivity < high.sensitivity,
  )
  if (!segment) return
  const { low, high, margin } = segment
  const part = (sensitivity - low.sensitivity) / (high.sensitivity - low.sensitivity)
  const value = Math.round(blend(part, low[key]!, high[key]!))
  return {
    low: low.sensitivity,
    high: high.sensitivity,
    value,
    lower: Math.max(0, value - margin),
    upper: key === 'flickMs' ? value + margin : Math.min(100, value + margin),
  }
}
