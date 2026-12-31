import { reactionTime } from './duelLogic'
import { playedAt } from './data'
import { conditionsDiffer, missPatterns, readinessGroups } from './insightLogic'
import {
  dailyResults,
  mean,
  movementComparison,
  performanceScore,
  rate,
  recentCaution,
  stability,
  type Priority,
} from './sensitivity'
import type { AimEvent, Session, Settings } from './types'

export { priorities, type Priority } from './sensitivity'

export interface Summary {
  count: number
  measured: number // flicks with path measurements, so not those marked by hand
  over: number // rates in percent, 0–100
  under: number
  accurate: number
  left: number | null // accuracy by direction, percent
  right: number | null
  smoothness: number
  tracking: number
  corrections: number
  jitter: number
  placement: number
  flickMs: number
  reactionMs: number | null
  score: number // 0–100
  fatigue: boolean // possible late drop in consistency
}

export interface Comparison {
  sensitivity: number
  sessions: number
  count: number
  fullRuns: number
  fullFlicks: number
  stability: number | null
  daily: ReturnType<typeof dailyResults>
  accurate: number
  flickMs: number
  smoothness: number | null
  score: number // mean across full trials once qualified, otherwise provisional
  qualified: boolean // repeated trials with enough events
}

export interface Recommendation {
  sensitivity: number
  adjustment: number // signed percent
  confidence: number // 0–100 evidence score
  range: [number, number] | null // supported band from repeated tests
  reason: string
  needsDirections?: boolean
  coaching: string[]
}

type Events = readonly AimEvent[]
// Flicks marked by hand have no path measurements. Average only those that do.
const known = (events: Events, key: 'smoothness' | 'tracking' | 'corrections' | 'jitter') =>
  events.flatMap((e) => e[key] ?? [])

function thirds(events: Events) {
  const ordered = [...events].sort((a, b) => a.time - b.time)
  const size = Math.floor(events.length / 3)
  return [ordered.slice(0, size), ordered.slice(size, -size), ordered.slice(-size)]
}

// The timeline and the recommendation must agree, even on out-of-order imports.
function fatigueSignal(first: Events, last: Events) {
  if (
    first.length < 12 ||
    last.at(-1)!.time - first[0].time < 120 ||
    first.filter(measured).length < 8 ||
    last.filter(measured).length < 8
  )
    return null
  return (
    performanceScore(first) - performanceScore(last) >= 10 &&
    (mean(known(last, 'jitter')) - mean(known(first, 'jitter')) >= 8 ||
      mean(known(first, 'smoothness')) - mean(known(last, 'smoothness')) >= 8)
  )
}

export function fatigueTimeline(session: Session) {
  const { events } = included(session)
  if (events.length < 9) return { signal: null, segments: [] }
  const parts = thirds(events)
  return {
    signal: fatigueSignal(parts[0], parts[2]),
    segments: parts.map((part) => ({
      start: part[0],
      end: part.at(-1)!.time,
      accuracy: Math.round(rate(part, 'accurate')),
      score: Math.round(performanceScore(part)),
      count: part.length,
      smoothness: part.some(measured) ? Math.round(mean(known(part, 'smoothness'))) : null,
      jitter: part.some(measured) ? Math.round(mean(known(part, 'jitter'))) : null,
    })),
  }
}

export function summarize(events: Events): Summary {
  const left = events.filter((e) => e.direction === 'left')
  const right = events.filter((e) => e.direction === 'right')
  const reaction = events.map(reactionTime).filter((ms) => ms !== null)
  let fatigue = false
  if (events.length >= 36) {
    const [first, , last] = thirds(events)
    // A score drop alone can reflect harder targets. Require deteriorating control too.
    fatigue = fatigueSignal(first, last) === true
  }
  return {
    count: events.length,
    measured: known(events, 'smoothness').length,
    over: Math.round(rate(events, 'over')),
    under: Math.round(rate(events, 'under')),
    accurate: Math.round(rate(events, 'accurate')),
    left: left.length ? Math.round(rate(left, 'accurate')) : null,
    right: right.length ? Math.round(rate(right, 'accurate')) : null,
    smoothness: Math.round(mean(known(events, 'smoothness'))),
    tracking: Math.round(mean(known(events, 'tracking'))),
    corrections: Number(mean(known(events, 'corrections')).toFixed(1)),
    jitter: Math.round(mean(known(events, 'jitter'))),
    placement: Number(mean(events.map((e) => e.placement)).toFixed(2)),
    flickMs: Math.round(mean(events.map((e) => e.flickMs))),
    reactionMs: reaction.length ? Math.round(mean(reaction)) : null,
    score: Math.round(performanceScore(events)),
    fatigue,
  }
}

// Retain excluded events for replay, but never let them influence a score.
export function included(s: Session): Session {
  return s.events.some((e) => e.ignored) ? { ...s, events: s.events.filter((e) => !e.ignored) } : s
}
/** Settings that must agree before two sessions can be compared. */
export const sameSetup = (a: Settings, b: Settings) =>
  a.mode === b.mode &&
  a.dpi === b.dpi &&
  a.width === b.width &&
  a.height === b.height &&
  a.polling === b.polling &&
  a.quality === b.quality &&
  a.color === b.color

export function matched(current: Session, history: Session[]) {
  if (current.reviewOnly) return []
  const unique = new Map(history.map((s) => [s.id, s]))
  unique.set(current.id, current)
  return [...unique.values()]
    .map(included)
    .filter(
      (s) =>
        !s.reviewOnly && !!s.demo === !!current.demo && sameSetup(s, current) && s.events.length > 0,
    )
}

export function compare(
  current: Session,
  history: Session[],
  priority: Priority = 'Balanced',
): Comparison[] {
  const groups = new Map<number, Session[]>()
  for (const session of matched(current, history)) {
    const group = groups.get(session.sensitivity) ?? []
    group.push(session)
    groups.set(session.sensitivity, group)
  }
  return [...groups]
    .map(([sensitivity, group]) => {
      const repeats = group.filter((s) => s.events.length >= 15)
      const fullFlicks = repeats.reduce((n, s) => n + s.events.length, 0)
      const qualified = repeats.length >= 2 && fullFlicks >= 40
      const events = group.flatMap((s) => s.events)
      const smoothness = known(events, 'smoothness')
      // Pool descriptive stats. Score full trials equally so neither one long match
      // nor a handful of short clips can determine the winner of a repeated test.
      const runs = (qualified ? repeats : group).map((clip) => ({
        clip,
        score: performanceScore(clip.events, priority),
      }))
      const scores = runs.map((r) => r.score)
      return {
        sensitivity,
        sessions: group.length,
        count: events.length,
        fullRuns: repeats.length,
        fullFlicks,
        stability: qualified ? stability(scores) : null,
        daily: dailyResults(runs),
        qualified,
        score: Math.round(mean(scores)),
        accurate: Math.round(rate(events, 'accurate')),
        flickMs: Math.round(mean(events.map((e) => e.flickMs))),
        smoothness: smoothness.length ? Math.round(mean(smoothness)) : null,
      }
    })
    .sort((a, b) => b.score - a.score || a.sensitivity - b.sensitivity)
}

// Learn a one-level decision tree from earlier trials, maximizing Gini gain.
// Only report an association that recurs on held-out footage.
const features = [
  { key: 'placement', tip: 'Aim at head height before peeking.' },
  { key: 'jitter', tip: 'Relax your grip and decelerate once.' },
  { key: 'flickMs', tip: 'Practice a repeatable tempo on equal-distance targets.' },
  { key: 'smoothness', tip: 'Practice one continuous glide into each stop.' },
] as const

type Measured = AimEvent & { smoothness: number; jitter: number }
const measured = (e: AimEvent): e is Measured => e.smoothness !== null && e.jitter !== null

function learnedTip(before: Events, now: Events): string | undefined {
  const training = before.filter(measured)
  const current = now.filter(measured)
  if (training.length < 40 || current.length < 16) return
  let bestGain = 0
  let best: { test: (e: Measured) => boolean; tip: string; side: string } | undefined
  for (const feature of features) {
    const values = training.map((e) => e[feature.key]).sort((a, b) => a - b)
    for (const quantile of [0.25, 0.5, 0.75]) {
      const threshold = values[Math.floor(values.length * quantile)]!
      const high = (e: Measured) => e[feature.key] >= threshold
      const upper = training.filter(high)
      const lower = training.filter((e) => !high(e))
      if (Math.min(upper.length, lower.length) < 10) continue
      const gap = rate(lower, 'accurate') - rate(upper, 'accurate')
      const fraction = upper.length / training.length
      const gain = 2 * fraction * (1 - fraction) * (gap / 100) ** 2
      if (gain <= bestGain || Math.abs(gap) < 15) continue
      // Do not coach counterintuitive splits (e.g. less jitter predicting misses).
      if (feature.key !== 'flickMs' && (feature.key === 'smoothness' ? gap > 0 : gap < 0)) continue
      const side = {
        placement: 'larger height errors',
        jitter: 'more jitter',
        flickMs: gap > 0 ? 'slower flicks' : 'faster flicks',
        smoothness: 'rougher flicks',
      }[feature.key]
      bestGain = gain
      best = { test: gap > 0 ? high : (e) => !high(e), tip: feature.tip, side }
    }
  }
  if (!best) return
  const { test, side, tip } = best
  const risk = current.filter(test)
  const other = current.filter((e) => !test(e))
  const drop = Math.round(rate(other, 'accurate') - rate(risk, 'accurate'))
  if (Math.min(risk.length, other.length) >= 6 && drop >= 15) {
    return `Across repeated sessions, accuracy fell ${drop} points with ${side}. ${tip}`
  }
}

function coach(current: Session, summary: Summary, previous: Events) {
  const tips: string[] = []
  if (summary.fatigue)
    tips.push(
      'Control dropped in the final third. Rest briefly and repeat the same drill to check for fatigue.',
    )
  const learned = learnedTip(previous, current.events)
  if (learned) tips.push(learned)
  const leftCount = current.events.filter((e) => e.direction === 'left').length
  const { left, right } = summary
  if (
    left !== null &&
    right !== null &&
    Math.min(leftCount, current.events.filter((e) => e.direction === 'right').length) >= 8 &&
    Math.abs(left - right) >= 15
  ) {
    tips.push(
      `${left < right ? 'Left' : 'Right'} accuracy trails by ${Math.abs(left - right)} points. Alternate both directions from the same starting spot.`,
    )
  }
  if (summary.placement >= 4)
    tips.push('Start closer to head height. Use a fixed landmark as you clear each angle.')
  if (summary.jitter >= 30 || summary.corrections >= 1.5)
    tips.push('Try a softer grip and one deliberate correction after each stop.')
  if (summary.over - summary.under >= 10)
    tips.push('You often land past the target. Start braking a little earlier on longer flicks.')
  else if (summary.under - summary.over >= 10)
    tips.push('You often stop short. Practice reaching the target in one controlled motion.')
  if (!tips.length)
    tips.push('Repeat the same drill at a steady pace. Compare accuracy before increasing speed.')
  return tips.slice(0, 3)
}

function excess(events: Events) {
  // Subtract counts before dividing so exact 5- and 15-point cutoffs
  // aren't lost to rounding when subtracting two fractional percentages.
  let balance = 0
  for (const event of events) {
    if (event.outcome === 'over') balance++
    if (event.outcome === 'under') balance--
  }
  return events.length ? (100 * balance) / events.length : 0
}

function changePercent(current: number, target: number) {
  const change = 100 * (target / current - 1)
  // The UI uses zero to mean "keep current". Even 9.999 → 10.000
  // is a real adjustment, so preserve hundredths for small steps.
  return Number(change.toFixed(Math.abs(change) < 0.1 ? 2 : 1))
}

// Evidence heuristic, not a calibrated probability. Cap single-session confidence.
export function confidence(trials: Session[]) {
  const count = trials.reduce((n, s) => n + s.events.length, 0)
  const repeats = trials.filter((t) => t.events.length >= 15).length
  return Math.round(55 * Math.min(1, count / 100) + 10 * Math.min(4, repeats))
}

export const MIN_EVIDENCE = 30
export const MIN_SIDE = 8

// Require the same bias on both sides and across substantial runs before using
// a second setting to narrow an exploratory step.
function bilateral(events: Events, bias: number) {
  for (const direction of ['left', 'right']) {
    const side = events.filter((e) => e.direction === direction)
    if (side.length < MIN_SIDE || excess(side) * Math.sign(bias) < 5) return false
  }
  return true
}

function clearBias(events: Events, bias: number) {
  const variance = 1 - rate(events, 'accurate') / 100 - (bias / 100) ** 2
  const margin = 196 * Math.sqrt(Math.max(0, variance) / (events.length - 1))
  return Math.abs(bias) >= Math.max(15, margin)
}

function disagrees(trials: Session[], bias: number) {
  return trials.some((t) => t.events.length >= 15 && excess(t.events) * Math.sign(bias) <= 0)
}

function checkReadiness(current: Session, trials: Session[]) {
  if (current.warmup !== undefined && current.warmup <= 3)
    return 'You rated this a cold start. Repeat the drill after warming up before changing sensitivity.'
  for (const field of ['warmup', 'warmupMinutes', 'playedMinutes'] as const) {
    if (current[field] === undefined || current.events.length < 15) continue
    const groups = readinessGroups(trials, field).filter((b) => b.repeated)
    if (groups.length < 2) continue
    const label = readinessGroups([current], field)[0].label
    const here = groups.find((b) => b.label === label)
    if (!here) continue
    const gap = Math.max(...groups.map((b) => b.accuracy)) - here.accuracy
    if (gap < 10) continue
    const reason =
      field === 'playedMinutes'
        ? 'time already played'
        : field === 'warmup'
          ? 'warm-up rating'
          : 'warm-up duration'
    return `At this ${reason}, average accuracy was ${gap} points below your best repeated group at the same sensitivity. Retest when rested and warmed up.`
  }
}

export function recommend(
  current: Session,
  history: Session[],
  priority: Priority = 'Balanced',
): Recommendation {
  current = included(current)
  if (current.reviewOnly)
    return {
      adjustment: 0,
      sensitivity: current.sensitivity,
      range: null,
      confidence: 0,
      coaching: [],
      reason: 'This clip is for replay only. It does not affect your sensitivity results.',
    }
  const all = matched(current, history)
  const trials = all.filter((s) => s.sensitivity === current.sensitivity)
  const previous = trials.filter((s) => playedAt(s) < playedAt(current)).flatMap((s) => s.events)
  const events = trials.flatMap((s) => s.events)
  const n = events.length
  const summary = summarize(current.events)
  const coaching = coach(current, summary, previous)
  let range: Recommendation['range'] = null

  const evidence = confidence(trials)
  const result = (
    reason: string,
    sensitivity = current.sensitivity,
    confidence = evidence,
  ): Recommendation => ({
    sensitivity,
    adjustment: changePercent(current.sensitivity, sensitivity),
    confidence,
    range,
    reason,
    coaching,
  })

  if (!summary.count)
    return result(
      'No flicks detected. Check the outline color and try a clearer recording.',
      current.sensitivity,
      0,
    )
  if (summary.fatigue)
    return result(
      'Control faded late in this session. Retest after a break before changing settings.',
      current.sensitivity,
      Math.min(35, evidence),
    )
  const caution = checkReadiness(current, trials) ?? recentCaution(current, all, priority)
  if (caution) return result(caution, current.sensitivity, Math.min(35, evidence))
  if (n < MIN_EVIDENCE)
    return result(`Keep this setting until you have at least ${MIN_EVIDENCE} comparable flicks.`)

  const qualified = compare(current, history, priority).filter((row) => row.qualified)
  const baseline = qualified.find((row) => row.sensitivity === current.sensitivity)
  if (baseline && qualified.length >= 2) {
    // When two disjoint bands tie, prefer the one containing the current setting.
    const best = baseline.score === qualified[0]!.score ? baseline : qualified[0]!
    const winners = all.filter((s) => s.sensitivity === best.sensitivity && s.events.length >= 15)
    const mismatch = conditionsDiffer(trials, winners)
    if (mismatch) return result(mismatch, current.sensitivity, Math.min(40, evidence))
    const support = Math.min(evidence, confidence(winners))
    const keep = best.score - baseline.score <= 3
    const movement = best === baseline ? undefined : movementComparison(trials, winners, priority)
    if (!keep && movement && (!movement.scores || movement.scores.second - movement.scores.first <= 3))
      return result(
        movement.scores
          ? `There is no clear lead after matching ${movement.basis} (${movement.scores.first} here vs ${movement.scores.second}). Repeat both on the same drill.`
          : `These tests covered different ${movement.basis}. Repeat both settings with the same movements before switching.`,
        current.sensitivity,
        Math.min(40, evidence),
      )
    const dailyLead = (row: Comparison) =>
      best.daily.score === null || row.daily.score === null
        ? undefined
        : best.daily.score - row.daily.score
    if (!keep && (dailyLead(baseline) ?? Infinity) <= 3)
      return result(
        'The leader loses its advantage when each day counts once. Test both settings on another day before switching.',
        current.sensitivity,
        Math.min(40, evidence),
      )
    // Compare scores at the same precision as the baseline. Mixed trials
    // cannot establish a supported range, even when the mean looks better.
    if (
      !keep &&
      winners.some((s) => Math.round(performanceScore(s.events, priority)) <= baseline.score)
    ) {
      return result(
        'The leading setting had mixed results. Repeat both settings before switching.',
        current.sensitivity,
        Math.min(evidence, 45),
      )
    }
    // Never span a tested setting known to be substantially worse.
    const ordered = qualified.sort((a, b) => a.sensitivity - b.sensitivity)
    let low = ordered.indexOf(best)
    let high = low
    const inBand = (row: Comparison) => {
      if (best.score - row.score > 3 || Math.abs(dailyLead(row) ?? 0) > 3) return false
      const runs = all.filter((s) => s.sensitivity === row.sensitivity)
      if (conditionsDiffer(trials, runs) || conditionsDiffer(winners, runs)) return false
      const check = row === baseline ? movement : movementComparison(runs, winners, priority)
      return !check || (!!check.scores && Math.abs(check.scores.second - check.scores.first) <= 3)
    }
    while (low > 0 && inBand(ordered[low - 1]!)) low--
    while (high + 1 < ordered.length && inBand(ordered[high + 1]!)) high++
    range = [ordered[low]!.sensitivity, ordered[high]!.sensitivity]
    if (keep && (current.sensitivity < range[0] || current.sensitivity > range[1])) {
      range = null
      return result(
        'These scores are close, but the tests do not support a continuous range. Repeat both settings under similar conditions.',
      )
    }
    if (keep)
      return result(
        'Your setting is within three score points of the best repeated test.',
        current.sensitivity,
        support,
      )
    return result(
      `This setting scored ${best.score - baseline.score} points higher across repeated tests.` +
        (movement?.scores
          ? ` It still led by ${movement.scores.second - movement.scores.first} after matching ${movement.basis}.`
          : ''),
      best.sensitivity,
      support,
    )
  }

  // A directional imbalance is useful only when it exceeds sampling noise, appears
  // on both sides, and is consistent across repeats. Score each landing as +1, 0, or -1.
  const bias = excess(events)
  if (!clearBias(events, bias))
    return result('Overshoots and undershoots are too close to justify a change.')
  if (!bilateral(events, bias)) {
    return {
      ...result(
        'The bias is unclear across directions. Test equal numbers of left and right flicks.',
        current.sensitivity,
        Math.min(40, evidence),
      ),
      needsDirections: true,
    }
  }
  if (disagrees(trials, bias)) {
    return result(
      'Your trials disagree. Repeat the same drill before changing sensitivity.',
      current.sensitivity,
      Math.min(40, evidence),
    )
  }
  const pattern = missPatterns(events).find(
    (p) =>
      p.drop >= 20 &&
      p.control >= 15 &&
      p.control + p.exposed >= n * 0.75 &&
      p.remainingBias * Math.sign(bias) < 5,
  )
  if (pattern)
    return result(
      `${pattern.name} may explain the misses. Accuracy fell ${pattern.drop} points with ${pattern.cue}. Check the same drill again before changing sensitivity.`,
      current.sensitivity,
      Math.min(35, evidence),
    )

  // Work in thousandths to enforce the 7.5% limit even at low sensitivities.
  const units = Math.round(current.sensitivity * 1000)
  let step = Math.min(Math.floor(units * 0.075), Math.round((units * Math.abs(bias)) / 300))
  // A player may already have tried a nearby setting that reversed their
  // directional error. Test between those settings instead of crossing it.
  const nearest = all
    .filter((s) => (current.sensitivity - s.sensitivity) * bias > 0)
    .sort(
      (a, b) =>
        Math.abs(current.sensitivity - a.sensitivity) - Math.abs(current.sensitivity - b.sensitivity),
    )[0]
  if (nearest) {
    const other = all.filter((s) => s.sensitivity === nearest.sensitivity)
    const samples = other.flatMap((s) => s.events)
    const reverse = excess(samples)
    if (
      samples.length >= MIN_EVIDENCE &&
      reverse * bias < 0 &&
      clearBias(samples, reverse) &&
      bilateral(samples, reverse) &&
      !disagrees(other, reverse)
    ) {
      const gap = Math.abs(units - Math.round(nearest.sensitivity * 1000))
      const estimate = Math.min(gap - 1, Math.round(gap * Math.abs(bias / (bias - reverse))))
      if (estimate <= step) {
        const mismatch = conditionsDiffer(trials, other)
        if (mismatch) return result(mismatch, current.sensitivity, Math.min(40, evidence))
        if (estimate < 1)
          return result('The bias reverses between adjacent settings. Repeat both before changing.')
        return result(
          `Your misses reverse direction at ${nearest.sensitivity.toFixed(3)}. Try this intermediate value on the same drill.`,
          (units - Math.sign(bias) * estimate) / 1000,
          Math.min(evidence, confidence(other)),
        )
      }
    }
  }
  const target = Math.max(1, Math.min(10000, units - Math.sign(bias) * step)) / 1000
  if (target === current.sensitivity)
    return result('Keep this setting. A small adjustment would exceed the available range or precision.')
  return result(
    `${bias > 0 ? 'Overshoots' : 'Undershoots'} lead by ${Math.round(Math.abs(bias))} points across ${n} flicks. Test a small ${bias > 0 ? 'decrease' : 'increase'} on the same drill.`,
    target,
  )
}
