import type { AimEvent } from './types'
import { labelDetection } from './feedback'

/** A user who restored a flick, or labeled an exclusion, already decided. */
export function needsReview(event: AimEvent): boolean {
  return !!(
    event.ignored &&
    !event.feedback &&
    !event.added &&
    (event.confidence === 'low' || event.reviewReason === 'similar')
  )
}

export type Decision = NonNullable<AimEvent['feedback']> | 'restore'
export const decisionNames = {
  enemy: 'Enemy',
  ability: 'Ability',
  map: 'Map object',
  teammate: 'Teammate',
  corpse: 'Fallen agent',
  restore: 'Restored without a label',
} satisfies Record<Decision, string>

export interface ReviewQueue {
  targets: ReadonlyMap<number, string | undefined>
  skipped: ReadonlySet<number>
  last?: { time: number; decision: Decision }
}

// Remember which detections were pending at the start. The session remains
// the source of truth as saves and syncs can replace all the event objects.
export function beginReview(events: AimEvent[]): ReviewQueue | undefined {
  const targets = new Map<number, string | undefined>()
  for (const event of events) if (needsReview(event)) targets.set(event.time, event.signature)
  if (targets.size) return { targets, skipped: new Set() }
}

export function reviewProgress(queue: ReviewQueue, events: AimEvent[]) {
  const pending: AimEvent[] = []
  let included = 0,
    dismissed = 0,
    skipped = 0
  let undo: AimEvent | undefined
  for (const event of events) {
    if (
      event.added ||
      !queue.targets.has(event.time) ||
      queue.targets.get(event.time) !== event.signature
    )
      continue
    if (needsReview(event)) {
      if (queue.skipped.has(event.time)) skipped++
      else pending.push(event)
      continue
    }
    if (event.ignored) dismissed++
    else included++
    // A later edit on another device takes precedence over a local undo.
    if (event.time === queue.last?.time) {
      const d = queue.last.decision
      if (
        event.feedback === (d === 'restore' ? undefined : d) &&
        !!event.ignored === (d !== 'restore' && d !== 'enemy')
      )
        undo = event
    }
  }
  const reviewed = included + dismissed
  return {
    pending,
    included,
    dismissed,
    skipped,
    reviewed,
    total: reviewed + skipped + pending.length,
    undo,
  }
}

export function decide(event: AimEvent, decision: Decision): AimEvent {
  if (decision !== 'restore') return labelDetection(event, decision)
  // X keeps its normal meaning. The flick counts, without teaching the filter.
  const { ignored, ...rest } = event
  return rest
}

export function undoDecision(event: AimEvent): AimEvent {
  // Only revert label and inclusion. Preserve unrelated fixes and tags.
  const { feedback, ...rest } = event
  return { ...rest, ignored: true }
}
