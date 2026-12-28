import { flickStart } from './fixes'
import { reactions } from './duelLogic'
import { movements, type Movement, type ReviewTarget } from './types'

type Reading = { kind: Movement | 'Unclassified'; reason: string; estimate: boolean }
const unknown: Reading = {
  kind: 'Unclassified',
  reason: 'Choose a movement after watching this duel.',
  estimate: false,
}

// Screen-space cues are relative to a moving camera. A player can explicitly
// decline an estimate. Never infer crouching or a key press from head height.
export function readMovement(event: ReviewTarget, aspect: number): Reading {
  const { movement, engagement, shots } = event.duel ?? {}
  if (movement) return { kind: movement, reason: 'Tagged by you.', estimate: false }
  if (shots?.some((s) => s.kind === 'Transfer'))
    return { kind: 'Target transfer', reason: 'You marked a transfer shot.', estimate: false }
  if (engagement === 'Hold')
    return {
      kind: 'Stationary hold',
      reason: 'You tagged a hold. Confirm you were stationary.',
      estimate: true,
    }
  const start = 'flickMs' in event ? flickStart(event) : event.trace[0]
  if (!start || !Number.isFinite(aspect) || aspect <= 0) return unknown
  const dx = Math.abs(start.x - 0.5 + event.x)
  const dy = Math.abs(start.y - 0.5 + event.y) / aspect
  if ('flickMs' in event && dy > dx * 1.25 && dy >= Math.max(start.radius * 2, 0.02))
    return {
      kind: 'Vertical adjustment',
      reason: 'Most of the movement to the head was vertical.',
      estimate: true,
    }
  if (engagement === 'Swing') {
    if (dx >= 0.12)
      return {
        kind: 'Wide swing',
        reason: 'Swing tag with at least 12% of a screen of horizontal travel.',
        estimate: true,
      }
    if (dx <= 0.05)
      return {
        kind: 'Close peek',
        reason: 'Swing tag with up to 5% of a screen of horizontal travel.',
        estimate: true,
      }
  }
  // Detect continued lateral drift on both sides of a reversal. Restrict
  // this to encounter tracks to avoid labeling an overflick as strafing.
  if (!('flickMs' in event) && event.trace.length >= 7) {
    const points = event.trace
    const last = points.at(-1)!
    const limit = Math.max(0.012, 3 * start.radius)
    if (
      last.time - start.time >= 0.2 &&
      points.every(
        (p, i) =>
          Math.abs(p.y - start.y) / aspect < limit && (!i || p.time - points[i - 1].time <= 0.09),
      ) &&
      points
        .slice(2, -2)
        .some(
          (p) =>
            Math.abs(p.x - start.x) > limit &&
            Math.abs(p.x - last.x) > limit &&
            (p.x - start.x) * (p.x - last.x) > 0,
        )
    )
      return {
        kind: 'Strafing duel',
        reason: 'Lateral motion reversed. Check which player moved.',
        estimate: true,
      }
  }
  return unknown
}

export function movementGroups(events: ReviewTarget[], aspect: number, confirmedOnly = false) {
  const groups = new Map<Reading['kind'], { events: ReviewTarget[]; estimates: number }>()
  for (const event of events) {
    if (event.ignored) continue
    const { kind, estimate } = readMovement(event, aspect)
    if (confirmedOnly && (estimate || kind === 'Unclassified')) continue
    const group = groups.get(kind) ?? { events: [], estimates: 0 }
    group.events.push(event)
    if (estimate) group.estimates++
    groups.set(kind, group)
  }
  return ([...movements, 'Unclassified'] as const).flatMap((kind) => {
    const group = groups.get(kind)
    if (!group) return []
    const flicks = group.events.filter((e) => 'flickMs' in e)
    const accurate = flicks.filter((e) => e.outcome === 'accurate').length
    return [
      {
        ...group,
        kind,
        flicks: flicks.length,
        accurate,
        median: reactions(group.events).median,
        duration: flicks.length
          ? Math.round(flicks.reduce((s, f) => s + f.flickMs, 0) / flicks.length)
          : null,
      },
    ]
  })
}
