import { reactionTime } from './duelLogic'
import type { AimEvent, Session } from './types'

type Context = 'warmup' | 'warmupMinutes' | 'playedMinutes'

export interface Band {
  label: string
  clips: number
  flicks: number
  accuracy: number
  repeated: boolean
}

function interval(field: Context, value: number) {
  if (field === 'warmup') return { key: value, label: value + '/10' }
  if (field === 'warmupMinutes' && value === 0) return { key: 0, label: 'No warm-up' }
  const size = field === 'warmupMinutes' ? 5 : 30
  const start = field === 'warmupMinutes' ? 1 : 0
  const key = Math.floor((value - start) / size) * size + start
  return { key, label: `${key}–${key + size - 1} min` }
}

// A long session should not make one warm-up look more reliable than the rest.
// Use the same minimum for a run as the sensitivity comparison, then weight runs equally.
// Call with included recordings at one sensitivity and one setup.
export function readinessGroups(clips: Session[], field: Context): Band[] {
  const bins = new Map<number, Band>()
  for (const clip of clips) {
    const value = clip[field]
    if (value === undefined || clip.events.length < 15) continue
    const { key, label } = interval(field, value)
    const group = bins.get(key) ?? { label, clips: 0, flicks: 0, accuracy: 0, repeated: false }
    const hits = clip.events.reduce((n, e) => n + Number(e.outcome === 'accurate'), 0)
    group.accuracy += (100 * hits) / clip.events.length
    group.flicks += clip.events.length
    group.clips++
    bins.set(key, group)
  }
  return [...bins]
    .sort(([a], [b]) => a - b)
    .map(([, g]) => ({
      ...g,
      accuracy: Math.round(g.accuracy / g.clips),
      repeated: g.clips >= 2 && g.flicks >= 40,
    }))
}

// Use the actual recorded duration bands. A lone fast run, a near-tie or a
// systematically later start for the other group warrants another comparison.
export function warmupPlan(clips: Session[]) {
  const groups = readinessGroups(clips, 'warmupMinutes')
  const [best, other] = groups.filter((g) => g.repeated).sort((a, b) => b.accuracy - a.accuracy)
  const result = (note: string, target?: Band) => ({ groups, target, note })
  if (!best || !other) {
    const next = groups.find((g) => !g.repeated)
    return result(
      next
        ? `Repeat the ${next.label.toLowerCase()} group on the same drill. Each duration needs at least two runs and 40 flicks total.`
        : best
          ? `Compare ${best.label.toLowerCase()} with a different duration. Log two more runs of 20 flicks each.`
          : 'Record warm-up minutes in Clip details. Compare two durations with two runs of 20 flicks each.',
    )
  }
  if (best.accuracy - other.accuracy < 5)
    return result(
      'The two leading durations are within five accuracy points. Repeat both before choosing one.',
    )
  const group = (band: Band) =>
    clips.filter(
      (s) =>
        s.warmupMinutes !== undefined && interval('warmupMinutes', s.warmupMinutes).label === band.label,
    )
  if (conditionsDiffer(group(best), group(other), 'playedMinutes'))
    return result(
      'Time already played differed across the leading groups. Retest both after similar breaks.',
    )
  return result(
    `${best.accuracy}% accuracy over ${best.clips} runs, compared with ${other.accuracy}% for ${other.label.toLowerCase()}. Alternate these durations on the same drill to check the lead.`,
    best,
  )
}

/** Report a repeated contrast rather than extrapolating the best time from a single clip. */
export function readinessNote(bands: Band[], field: Context): string | undefined {
  const reliable = bands.filter((b) => b.repeated)
  if (reliable.length < 2) return
  const best = reliable.reduce((a, b) => (a.accuracy >= b.accuracy ? a : b))
  const worst = reliable.reduce((a, b) => (a.accuracy <= b.accuracy ? a : b))
  if (best.accuracy - worst.accuracy < 5)
    return 'The repeated groups were within five accuracy points of each other.'
  if (field === 'playedMinutes') {
    const drop = reliable.slice(reliable.indexOf(best) + 1).find((g) => best.accuracy - g.accuracy >= 10)
    if (drop)
      return `Clips starting at ${drop.label} averaged ${best.accuracy - drop.accuracy} points below those at ${best.label}. Check for a similar drop after a break. Later clips can also have harder targets.`
  }
  return `Highest repeated average here was ${best.accuracy}% (${best.label}), compared with ${worst.accuracy}% (${worst.label}). Repeat the same drill to check whether the difference holds.`
}

const contexts = [
  ['warmup', 3, 'warm-up ratings'],
  ['warmupMinutes', 10, 'warm-up times'],
  ['playedMinutes', 45, 'time already played'],
] as const

// If two sets were tested in clearly different conditions, the observed advantage
// could be due to readiness instead of sensitivity. Missing inputs count as unknown.
export function conditionsDiffer(a: Session[], b: Session[], only?: Context) {
  for (const [field, gap, name] of contexts) {
    if (only && field !== only) continue
    const values = (clips: Session[]) =>
      clips.flatMap((s) => (s.events.length >= 15 ? (s[field] ?? []) : []))
    const first = values(a),
      second = values(b)
    if (first.length < 2 || second.length < 2) continue
    if (
      Math.min(...first) - Math.max(...second) >= gap ||
      Math.min(...second) - Math.max(...first) >= gap
    )
      return `These settings were tested with different ${name}. Repeat both under similar conditions before choosing one.`
  }
}

interface Pattern {
  name: string
  cue: string
  exposed: number
  control: number
  drop: number
  // Overflick minus underflick rate among attempts without this issue.
  remainingBias: number
}

const risks: { name: string; cue: string; flag: (e: AimEvent) => boolean | undefined }[] = [
  {
    name: 'Crosshair placement',
    cue: 'starting at least 4% of the screen height away from head level',
    flag: (e) => e.placement >= 4,
  },
  {
    name: 'Movement control',
    cue: 'smoothness below 70 or shakiness at least 30',
    flag: (e) =>
      e.jitter === null || e.smoothness === null ? undefined : e.smoothness < 70 || e.jitter >= 30,
  },
  {
    name: 'Reaction time',
    cue: 'an estimated response of 300 ms or longer',
    flag: (e) => {
      const ms = reactionTime(e)
      return ms === null ? undefined : ms >= 300
    },
  },
]

/** Compare attempts with and without a visible problem. Unknown readings never act as controls. */
export function missPatterns(events: readonly AimEvent[]): Pattern[] {
  if (events.length < 16) return []
  const patterns: Pattern[] = []
  for (const risk of risks) {
    let exposed = 0,
      control = 0,
      hits = 0,
      controlHits = 0,
      balance = 0
    for (const e of events) {
      const flagged = risk.flag(e)
      if (flagged === undefined) continue
      if (flagged) {
        exposed++
        if (e.outcome === 'accurate') hits++
      } else {
        control++
        if (e.outcome === 'accurate') controlHits++
        if (e.outcome === 'over') balance++
        if (e.outcome === 'under') balance--
      }
    }
    if (exposed < 8 || control < 8) continue
    const difference = 100 * (controlHits / control - hits / exposed)
    if (difference >= 15)
      patterns.push({
        name: risk.name,
        cue: risk.cue,
        exposed,
        control,
        drop: Math.round(difference),
        remainingBias: (100 * balance) / control,
      })
  }
  return patterns.sort((a, b) => b.drop - a.drop)
}
