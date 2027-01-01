import { playedAt } from './data'
import { byDistance } from './fixes'
import { movements, type AimEvent, type Session } from './types'

type Events = readonly AimEvent[]
// Accuracy, control, speed and consistency, respectively. Keep recorded session
// scores on the same balanced scale even if the player's training goal changes.
export const priorities = {
  Balanced: [50, 20, 15, 15],
  Accuracy: [70, 15, 5, 10],
  Control: [40, 40, 5, 15],
  Speed: [45, 10, 30, 15],
} as const
export type Priority = keyof typeof priorities

const clamp = (value: number) => Math.min(100, Math.max(0, value))
export const mean = (values: number[]) =>
  values.length ? values.reduce((sum, n) => sum + n, 0) / values.length : 0
export const rate = (events: Events, outcome: AimEvent['outcome']) =>
  events.length ? (events.filter((e) => e.outcome === outcome).length * 100) / events.length : 0

// Treat speed as a secondary signal. Frame timing and target distance both affect it.
export function scoreBreakdown(events: Events, priority: Priority = 'Balanced') {
  const times = events.map((e) => e.flickMs)
  const average = mean(times)
  const deviation = Math.sqrt(mean(times.map((t) => (t - average) ** 2)))
  const consistency = times.length > 1 ? clamp(100 - (100 * deviation) / Math.max(1, average)) : null
  const speed = clamp((450 - average) / 3.5)
  const control = events.flatMap((e) =>
    e.smoothness === null || e.jitter === null ? [] : [(e.smoothness + 100 - e.jitter) / 2],
  )
  const accuracy = rate(events, 'accurate')
  const [aim, path, pace, timing] = priorities[priority]
  // Keep the unrounded formula shared by the score and its explanation.
  // Share unmeasured weights among the remaining factors. A single flick has no timing spread.
  const denominator = 100 - (control.length ? 0 : path) - (consistency === null ? timing : 0)
  const base = aim * accuracy + pace * speed + timing * (consistency ?? 0)
  const movement = mean(control)
  return {
    score: events.length ? (base + path * movement) / denominator : 0,
    denominator,
    paths: control.length,
    average,
    deviation,
    values: { accuracy, control: control.length ? movement : null, speed, consistency },
  }
}

export function performanceScore(events: Events, priority: Priority = 'Balanced') {
  return scoreBreakdown(events, priority).score
}

// Scores lie in [0, 100], so population deviation cannot exceed 50.
export function stability(scores: number[]) {
  const average = mean(scores)
  const spread = Math.sqrt(mean(scores.map((s) => (s - average) ** 2)))
  return Math.round(clamp(100 - 2 * spread))
}

// Use local calendar days, including across daylight saving transitions.
// Each full run counts once per day and each day counts once in the summary.
export function dailyResults(runs: { clip: Session; score: number }[]) {
  const groups = new Map<number, number[]>()
  let count = 0
  for (const { clip: run, score } of runs) {
    if (run.events.length < 15) continue
    const date = new Date(playedAt(run)).setHours(0, 0, 0, 0)
    const group = groups.get(date) ?? []
    group.push(score)
    groups.set(date, group)
    count += run.events.length
  }
  const days = [...groups]
    .sort(([a], [b]) => a - b)
    .map(([date, scores]) => ({ date, score: mean(scores), runs: scores.length }))
  const scores = days.map((d) => d.score)
  const supported = count >= 40 && days.length >= 2
  return {
    days,
    score: supported ? Math.round(mean(scores)) : null,
    consistency: supported ? stability(scores) : null,
  }
}

/** A switch needs evidence beyond a single unusually poor recording. Only consider
 * full runs played before this recording, even when imported out of order. */
export function recentCaution(current: Session, clips: Session[], priority: Priority) {
  if (current.demo || current.events.length < 15) return
  const earlier = clips
    .filter((s) => s.events.length >= 15 && playedAt(s) < playedAt(current))
    .sort((a, b) => playedAt(b) - playedAt(a))
  const same = earlier.filter((s) => s.sensitivity === current.sensitivity).slice(0, 2)
  const score = performanceScore(current.events, priority)
  if (same.length === 2 && same.every((s) => performanceScore(s.events, priority) - score >= 10))
    return 'This run scored at least 10 points below both previous runs here. Repeat the same drill before letting one bad game change your sensitivity.'

  const week = 7 * 24 * 60 * 60 * 1000
  const recent = [current, ...earlier.slice(0, 5).filter((s) => playedAt(current) - playedAt(s) <= week)]
  const switches = recent.filter((s, i) => i && s.sensitivity !== recent[i - 1].sensitivity).length
  // Four deliberately alternating runs form a guided test. A fifth run at
  // another setting, or trying several candidates at once, warrants a pause.
  const settings = new Set(recent.map((s) => s.sensitivity)).size
  if (switches >= (settings > 2 ? 3 : 4) && recent[1].sensitivity !== current.sensitivity)
    return `You changed sensitivity ${switches} times in ${recent.length} runs within seven days. Repeat this setting for another full run before deciding again.`
}

type Basis = 'tagged movements' | 'target distances' | 'flick directions'

// Distance is the target's measured starting offset. A video cannot tell us
// which part of the player's arm moved the mouse.
export function flickGroups(run: Session, basis: Exclude<Basis, 'tagged movements'>) {
  if (basis === 'target distances') return byDistance(run).groups
  const horizontal: AimEvent[] = [],
    vertical: AimEvent[] = []
  for (const event of run.events) {
    const group = event.direction === 'up' || event.direction === 'down' ? vertical : horizontal
    group.push(event)
  }
  return [
    { label: 'Horizontal', events: horizontal },
    { label: 'Vertical', events: vertical },
  ]
}

function groupMovements(run: Session, basis: Basis) {
  if (basis !== 'tagged movements') return flickGroups(run, basis)
  const grouped = new Map<string, AimEvent[]>()
  for (const event of run.events) {
    const tag =
      event.duel?.movement ??
      (event.duel?.shots?.some((s) => s.kind === 'Transfer') ? 'Target transfer' : undefined)
    if (!tag || tag === 'Unclassified') continue
    const group = grouped.get(tag) ?? []
    group.push(event)
    grouped.set(tag, group)
  }
  return movements.map((label) => ({ label, events: grouped.get(label) ?? [] }))
}

function movementScores(clips: Session[], priority: Priority, basis: Basis) {
  const groups = new Map<string, { scores: number[]; count: number }>()
  let total = 0
  let measured = 0
  for (const clip of clips) {
    if (clip.events.length < 15) continue
    total += clip.events.length
    for (const { label, events } of groupMovements(clip, basis)) {
      measured += events.length
      if (events.length < 4) continue
      const group = groups.get(label) ?? { scores: [], count: 0 }
      group.scores.push(performanceScore(events, priority))
      group.count += events.length
      groups.set(label, group)
    }
  }
  return total && measured >= total * 0.75 ? { groups, total } : undefined
}

// Check each factor separately. Even recordings with the same movement tags
// can differ substantially in initial target distance or direction.
function adjustedScores(first: Session[], second: Session[], priority: Priority, basis: Basis) {
  const a = movementScores(first, priority, basis)
  const b = movementScores(second, priority, basis)
  if (!a || !b) return
  const groups = [...a.groups].flatMap(([label, left]) => {
    const right = b.groups.get(label)
    if (!right || left.scores.length < 2 || right.scores.length < 2) return []
    return [{ label, left: mean(left.scores), right: mean(right.scores), n: left.count, m: right.count }]
  })
  const n = groups.reduce((sum, g) => sum + g.n, 0)
  const m = groups.reduce((sum, g) => sum + g.m, 0)
  if (basis === 'flick directions' && groups.length === 1 && n === a.total && m === b.total) return
  if (n < a.total * 0.6 || m < b.total * 0.6) return { basis, groups, scores: null }
  const score = (key: 'left' | 'right') =>
    Math.round(groups.reduce((sum, g) => sum + (g[key] * (g.n / n + g.m / m)) / 2, 0))
  return { basis, groups, scores: { first: score('left'), second: score('right') } }
}

export function movementChecks(first: Session[], second: Session[], priority: Priority) {
  const bases: Basis[] = ['tagged movements', 'target distances', 'flick directions']
  return bases
    .map((basis) => adjustedScores(first, second, priority, basis))
    .filter((check) => check !== undefined)
}

// Prefer the comparison that explains a request to retest. Otherwise keep
// the tagged breakdown first, followed by distance and direction.
export function movementComparison(first: Session[], second: Session[], priority: Priority) {
  const checks = movementChecks(first, second, priority)
  return checks.find((c) => !c.scores || c.scores.second - c.scores.first <= 3) ?? checks[0]
}
