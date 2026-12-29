import { playedAt } from './data'
import {
  MIN_EVIDENCE,
  MIN_SIDE,
  confidence,
  included,
  matched,
  recommend,
  type Priority,
  type Recommendation,
} from './optimizer'
import type { Session, Settings } from './types'

// Each description reads from the saved recording to the currently selected setup.
// The actual admission decision belongs to matched(), including its ID deduplication.
function differences(clip: Settings, current: Settings) {
  const values = (s: Settings) => [
    s.mode,
    s.dpi + ' DPI',
    s.width + ' × ' + s.height,
    s.polling + ' Hz',
    s.color + ' outlines',
    s.quality + ' analysis',
  ]
  const target = values(current)
  return values(clip).flatMap((v, i) => (v === target[i] ? [] : [v + ' → ' + target[i]]))
}

interface Recording {
  clip: Session
  count: number
  reasons: string[]
}

export function evidenceFor(current: Session, history: Session[]) {
  const originals = new Map(history.map((s) => [s.id, s]))
  originals.set(current.id, current)
  const records = new Map(matched(current, history).map((s) => [s.id, s]))
  const groups: Record<'current' | 'other' | 'excluded', Recording[]> = {
    current: [],
    other: [],
    excluded: [],
  }
  const trials: Session[] = []
  let left = 0,
    right = 0,
    over = 0,
    under = 0
  for (const clip of originals.values()) {
    if (!!clip.demo !== !!current.demo) continue
    const match = records.get(clip.id)
    if (!match) {
      const count = included(clip).events.length
      const reasons = clip.reviewOnly ? [] : differences(clip, current)
      if (!count) reasons.unshift('No included flicks')
      if (clip.reviewOnly) reasons.unshift('Review only')
      groups.excluded.push({ clip, count, reasons })
      continue
    }
    const here = clip.sensitivity === current.sensitivity
    groups[here ? 'current' : 'other'].push({ clip, count: match.events.length, reasons: [] })
    if (!here) continue
    trials.push(match)
    for (const e of match.events) {
      if (e.direction === 'left') left++
      if (e.direction === 'right') right++
      if (e.outcome === 'over') over++
      if (e.outcome === 'under') under++
    }
  }
  for (const list of Object.values(groups))
    list.sort(
      (a, b) =>
        Number(b.clip.id === current.id) - Number(a.clip.id === current.id) ||
        playedAt(b.clip) - playedAt(a.clip) ||
        b.clip.date - a.clip.date,
    )
  return { groups, left, right, over, under, baseline: confidence(trials) }
}

// Directional samples also fill the total. This is the remaining minimum to
// check a bias, not a promise that the direction of the misses will agree.
export function biasSample(count: number, left: number, right: number) {
  const l = Math.max(0, MIN_SIDE - left)
  const r = Math.max(0, MIN_SIDE - right)
  return { left: l, right: r, needed: Math.max(MIN_EVIDENCE - count, l + r) }
}

// Reuse the exact same training priority and recording as the main result.
// Only a single other clip is omitted and the original library stays intact.
export function checkImpact(
  current: Session,
  history: Session[],
  priority: Priority,
  result: Recommendation,
  omit: string,
) {
  if (current.id === omit || current.demo || current.reviewOnly) return
  const without = recommend(
    current,
    history.filter((s) => s.id !== omit),
    priority,
  )
  return {
    changed: without.sensitivity !== result.sensitivity,
    sensitivity: without.sensitivity,
    confidence: without.confidence,
  }
}
