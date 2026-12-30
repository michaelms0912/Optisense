import { driftSpike, markedHead, startHead, type estimatedShots } from './duelLogic'
import { MIN_SPRAY, readSpray, type spraySets } from './spray'
import type { ReviewTarget, HeadSample } from './types'

interface Finding {
  title: string
  evidence: string
  practice: string
  time: number
  head?: HeadSample
}

// Order by direct evidence at firing time, then the landing, then supporting
// motion. A miss or a kill is never inferred from crosshair position.
export function explainDuel(
  event: ReviewTarget,
  aspect: number,
  estimates: ReturnType<typeof estimatedShots>,
  sets: ReturnType<typeof spraySets>,
) {
  const findings: Finding[] = []
  if (event.ignored || !(aspect > 0)) return findings
  const manual = event.duel?.shots?.[0]
  const possible = estimates.find((r) => r.target === event)?.duel.shots[0]
  const shot = manual ?? possible
  const head = shot && (shot.head || event.trace?.length) ? markedHead(event, shot) : undefined
  const end = event.duel?.end?.time ?? Infinity
  const transfer = event.duel?.shots?.find((s) => s.kind === 'Transfer')?.time ?? Infinity
  const limit = Math.min(end, transfer - 0.001)
  const flick = 'outcome' in event && event.time <= limit ? event : undefined
  const offset = (p: HeadSample) => Math.hypot(p.x - 0.5, (p.y - 0.5) / aspect) / p.radius
  const shotError = head && head.radius > 0 && shot && shot.time <= limit ? offset(head) : undefined
  const aligned = shotError !== undefined && shotError <= 1 + 1e-9
  if (shot && head && shotError !== undefined && !aligned) {
    const early =
      flick?.outcome === 'accurate' &&
      shot.time < flick.time - 0.025 &&
      shot.time >= flick.time - flick.flickMs / 1000
    const direction =
      Math.abs(head.y - 0.5) / aspect > Math.abs(head.x - 0.5)
        ? head.y > 0.5
          ? 'high'
          : 'low'
        : head.x > 0.5
          ? 'left'
          : 'right'
    findings.push({
      title: early ? 'Shot before the stop' : 'First shot off center',
      evidence:
        (manual ? 'Marked shot' : 'Ammo estimate') +
        ' · Crosshair ' +
        direction +
        ' by a total offset of ' +
        shotError.toFixed(1) +
        ' head radii.' +
        (early
          ? ' The flick landed inside the ring ' +
            Math.round((flick.time - shot.time) * 1000) +
            ' ms later.'
          : ''),
      practice: early
        ? 'Pause on the head before tapping. Shorten that pause as your timing improves.'
        : 'Practice single taps. Check that the crosshair reaches the ring before each shot.',
      time: shot.time,
      head: shot.head,
    })
  }
  const runs = (manual ? sets.marks : sets.estimates).filter((r) => r.event === event)
  for (const run of runs) {
    const { best, finding } = readSpray(run, aspect)
    if (
      best.length < MIN_SPRAY ||
      best.every((p) => p.aligned) ||
      finding.title === 'No consistent direction'
    )
      continue
    const focus = run.shots[finding.focus]
    findings.push({
      title: finding.title,
      evidence: (manual ? 'Marked spray' : 'Estimated spray') + ' · ' + finding.detail,
      practice: finding.tip,
      time: focus.time,
      head: focus.head,
    })
    break
  }
  if (flick && flick.outcome !== 'accurate' && !aligned) {
    const over = flick.outcome === 'over'
    let recovery = ''
    let previous = flick.time
    for (const p of flick.trace ?? []) {
      if (p.time <= flick.time) continue
      if (
        p.time > Math.min(limit, flick.time + 0.35) ||
        p.time - previous > 0.075 + 1e-9 ||
        p.radius <= 0
      )
        break
      previous = p.time
      if (offset(p) <= 1) {
        recovery = ' Back inside the ring ' + Math.round(1000 * (p.time - flick.time)) + ' ms later.'
        break
      }
    }
    findings.push({
      title: over ? 'Flick went past the head' : 'Flick stopped short',
      evidence: 'First stop after ' + Math.round(flick.flickMs) + ' ms.' + recovery,
      practice: over
        ? 'Alternate two targets and start braking a little sooner.'
        : 'Try reaching the second target in one motion before adding speed.',
      time: flick.time,
    })
  }
  const start = startHead(event)
  if (start && start.radius > 0 && start.time <= limit) {
    const height = (start.y - 0.5) / aspect / start.radius
    if (Math.abs(height) >= 2)
      findings.push({
        title: 'Starting height',
        evidence:
          'Crosshair began ' +
          Math.abs(height).toFixed(1) +
          ' head radii ' +
          (height > 0 ? 'high.' : 'low.'),
        practice:
          'Choose a head-height landmark before clearing this angle. Check the elevation on the other side.',
        time: start.time,
      })
  }
  const spike = driftSpike(event, aspect)
  if (spike && spike.time <= limit)
    findings.push({
      title: 'Drift after landing',
      evidence: 'The gap grew by ' + spike.rise.toFixed(1) + ' head radii.',
      practice: 'Follow the head for a moment after each stop. Check for a strafe or a new target.',
      time: spike.time,
    })
  if (!findings.length && aligned && shot)
    findings.push({
      title: 'First shot inside the ring',
      evidence:
        (manual ? 'Marked shot' : 'Ammo estimate') + ' · No clear placement error on that frame.',
      practice: 'Check movement and bullet impacts in the clip before adjusting your aim.',
      time: shot.time,
      head: shot.head,
    })
  return findings.slice(0, 2)
}
