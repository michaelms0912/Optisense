import { playedAt } from './data'
import { estimatedShots } from './duelLogic'
import { included, matched, compare, recommend, type Priority } from './optimizer'
import { mean, performanceScore, rate } from './sensitivity'
import { MIN_SPRAY, readSpray, spraySets } from './spray'
import { estimateHead } from './trace'
import type { AimEvent, Session } from './types'

const situations = [
  'Holds',
  'Swings',
  'Near targets',
  'Far targets',
  'Transfers',
  'Strafing',
  'High pressure',
] as const
export type Situation = (typeof situations)[number]

export function fits(e: AimEvent, kind: Situation) {
  const { engagement, movement, shots, pressure } = e.duel ?? {}
  switch (kind) {
    case 'Holds':
      return engagement ? engagement === 'Hold' : movement === 'Stationary hold'
    case 'Swings':
      return engagement ? engagement === 'Swing' : movement === 'Wide swing' || movement === 'Close peek'
    case 'Transfers':
      return movement === 'Target transfer' || !!shots?.some((s) => s.kind === 'Transfer')
    case 'Strafing':
      return movement === 'Strafing duel'
    case 'High pressure':
      return pressure === 'High'
    default: {
      // Never use the legacy replay ring's fallback radius as a measurement.
      const r = e.trace?.length ? estimateHead(e, e.time)?.radius : undefined
      return !!r && (kind === 'Near targets' ? r >= 0.012 : r <= 0.008)
    }
  }
}

// Filter *before* scoring and qualifying runs. A long game with a single
// hold does not count as a repeated hold test.
export function situationResults(
  session: Session,
  history: Session[],
  priority: Priority,
  locked: boolean,
) {
  const all = matched(session, history)
  if (!all.length || session.demo) return []
  return situations.map((kind) => {
    const clips = all
      .map((s) => ({ ...s, events: s.events.filter((e) => fits(e, kind)) }))
      .filter((s) => s.events.length)
    const current =
      clips.find((s) => s.id === session.id) ??
      clips
        .filter((s) => s.sensitivity === session.sensitivity)
        .sort((a, b) => playedAt(b) - playedAt(a))[0]
    const rows = clips.length ? compare(current ?? clips[0], clips, priority) : []
    const here = rows.find((r) => r.sensitivity === session.sensitivity)
    const test =
      !locked && current && here?.qualified && rows.some((r) => r !== here && r.qualified)
        ? recommend(current, clips, priority)
        : undefined
    return { kind, rows, here, test }
  })
}

function ordered(clips: Session[]) {
  return clips.sort((a, b) => playedAt(a) - playedAt(b) || a.date - b.date || a.id.localeCompare(b.id))
}

// Keep short runs when finding a switch, even if we cannot use their scores.
// Otherwise an intervening switch could silently join two periods.
export function adaptation(session: Session, history: Session[]) {
  if (session.demo || session.reviewOnly) return
  const matches = ordered(matched(session, history))
  const index = matches.findIndex((s) => s.id === session.id)
  if (index < 0) return
  const runs = matches.slice(0, index + 1)
  let boundary = index
  while (boundary >= 0 && runs[boundary].sensitivity === session.sensitivity) boundary--
  if (boundary < 0) return
  const before = runs[boundary].sensitivity
  const prior = runs.slice(0, boundary + 1)
  let start = boundary
  while (start > 0 && runs[start - 1].sensitivity === before) start--
  const old = prior
    .slice(start)
    .filter((s) => s.events.length >= 15)
    .slice(-5)
  const after = runs.slice(boundary + 1)
  const baseline =
    old.length >= 2 && old.reduce((a, s) => a + s.events.length, 0) >= 40
      ? Math.round(mean(old.map((s) => performanceScore(s.events))))
      : null
  const scores = after.flatMap((s, i) =>
    s.events.length < 15
      ? []
      : [{ session: s, run: i + 1, score: Math.round(performanceScore(s.events)) }],
  )
  const change = baseline !== null && scores.length ? scores[0].score - baseline : null
  // Two consecutive full runs keep a single good game from counting as recovery.
  const recovered =
    baseline === null
      ? undefined
      : scores.find((s, i) => i > 0 && s.score >= baseline - 3 && scores[i - 1].score >= baseline - 3)
  const elapsed = recovered
    ? Math.floor((playedAt(recovered.session) - playedAt(after[0])) / 86400000)
    : undefined
  return { before, old, after, baseline, scores, change, recovered, elapsed }
}

export function profileRuns(session: Session, history: Session[], sameSensitivity: boolean) {
  if (session.demo || session.reviewOnly) return []
  return ordered(
    matched(session, history).filter((s) => !sameSensitivity || s.sensitivity === session.sensitivity),
  )
}

function metric(name: string, value: number | null, count: number, detail: string) {
  return { name, value: value === null ? null : Math.round(value), count, detail }
}
function accuracy(name: string, events: AimEvent[], detail: string) {
  return metric(name, events.length ? rate(events, 'accurate') : null, events.length, detail)
}
export function fingerprint(clips: Session[]) {
  const personal = clips
    .filter((s) => !s.demo && !s.reviewOnly)
    .map(included)
    .filter((s) => s.events.length)
  const events = personal.flatMap((s) => s.events)
  const control = events.flatMap((e) => e.smoothness ?? [])
  const tracking = events.flatMap((e) => e.tracking ?? [])
  const corrections = events.flatMap((e) => e.corrections ?? [])
  const spray = { marked: { aligned: 0, total: 0 }, estimated: { aligned: 0, total: 0 } }
  for (const s of personal) {
    const targets = [...s.events, ...(s.encounters ?? [])].sort((a, b) => a.time - b.time)
    // Assign the ammo drops before discarding estimates for manually reviewed targets.
    const estimates = estimatedShots(targets, s.shotCues ?? []).filter(
      ({ target }) => !target.duel?.shots?.length,
    )
    const sets = spraySets(targets, estimates)
    for (const [runs, result] of [
      [sets.marks, spray.marked],
      [sets.estimates, spray.estimated],
    ] as const) {
      for (const run of runs) {
        const { best } = readSpray(run, (s.sourceWidth ?? s.width) / (s.sourceHeight ?? s.height))
        if (best.length < MIN_SPRAY) continue
        for (const p of best) {
          result.total++
          if (p.aligned) result.aligned++
        }
      }
    }
  }
  const shots = spray.marked.total ? spray.marked : spray.estimated
  const metrics = [
    accuracy('Flick accuracy', events, 'Landings inside the estimated head area.'),
    metric(
      'Smoothness',
      control.length ? mean(control) : null,
      control.length,
      'Mean path smoothness out of 100. Hand-marked flicks have no path score.',
    ),
    metric(
      'Tracking',
      tracking.length ? mean(tracking) : null,
      tracking.length,
      'Average share of tracked frames aligned with the head from landing onward.',
    ),
    metric(
      'Clean stops',
      corrections.length ? (100 * corrections.filter((c) => c === 0).length) / corrections.length : null,
      corrections.length,
      'Flicks with no measured micro-adjustments. A clean stop can still miss.',
    ),
    accuracy(
      'Left',
      events.filter((e) => e.direction === 'left'),
      'Accuracy on leftward flicks.',
    ),
    accuracy(
      'Right',
      events.filter((e) => e.direction === 'right'),
      'Accuracy on rightward flicks.',
    ),
    accuracy(
      'High pressure',
      events.filter((e) => e.duel?.pressure === 'High'),
      'Accuracy on flicks you tagged High pressure in Duels.',
    ),
    accuracy(
      'Normal pressure',
      events.filter((e) => e.duel?.pressure === 'Normal'),
      'Accuracy on flicks you tagged Normal in Duels. Untagged fights stay separate.',
    ),
    metric(
      'Spray alignment',
      shots.total ? (100 * shots.aligned) / shots.total : null,
      shots.total,
      (spray.marked.total
        ? 'Marked shots only. '
        : spray.estimated.total
          ? 'Ammo estimates only. '
          : 'Mark a spray in Duels. ') +
        'Crosshair inside the ring during the longest continuous section of each spray of four or more shots. Bullet impacts are unknown.',
    ),
  ]
  return {
    metrics,
    count: events.length,
    clips: personal.length,
    spraySource: shots.total ? (spray.marked.total ? 'marked' : 'estimated') : undefined,
  }
}
