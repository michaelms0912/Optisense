import type { AimEvent, Session } from './types'

export function labelDetection(event: AimEvent, feedback?: AimEvent['feedback']): AimEvent {
  const { feedback: previous, ignored, ...rest } = event
  if (!feedback) return { ...rest, ...(event.confidence === 'low' && { ignored: true }) }
  return { ...rest, feedback, ...(feedback !== 'enemy' && { ignored: true }) }
}

const valid = (e: AimEvent) =>
  !e.added && !!e.feedback && !!e.signature && /^[0-9a-f]{40}$/.test(e.signature)
export function feedbackModel(history: Session[], color: Session['color']) {
  // Sample by most recently updated recording. Keep review-only footage
  // (e.g. another player's highlights) out of the personal classifier.
  const examples: { key: string; enemy: boolean }[] = []
  const rows = history
    .filter((s) => !s.demo && !s.reviewOnly && s.color === color)
    .sort((a, b) => (b.updated ?? b.date) - (a.updated ?? a.date))
  for (const s of rows) {
    for (const e of s.events) {
      if (valid(e)) examples.push({ key: e.signature!, enemy: e.feedback === 'enemy' })
      if (examples.length === 256) return examples
    }
    for (const track of s.audit ?? []) {
      if (!track.accepted && track.feedback && track.signature && /^[0-9a-f]{40}$/.test(track.signature))
        examples.push({ key: track.signature, enemy: track.feedback === 'enemy' })
      if (examples.length === 256) return examples
    }
  }
  return examples
}

// A single approximate match should never remove a measurement. Two similar
// rejected shapes, or an exact match, put the flick in the review queue.
// Enemy labels veto suppression. Keep the sample bounded for long histories.
export function applyFeedback<T extends AimEvent>(
  events: T[],
  history: Session[],
  color: Session['color'],
): T[] {
  const examples = feedbackModel(history, color)
  if (!examples.length) return events
  return events.map((e) => {
    if (e.added || !e.signature || !/^[0-9a-f]{40}$/.test(e.signature) || e.feedback || e.ignored)
      return e
    let votes = 0
    for (const example of examples) {
      let distance = 0
      for (let i = 0; i < 40 && distance <= 24; i++) {
        distance += Math.abs(parseInt(e.signature[i], 16) - parseInt(example.key[i], 16))
      }
      if (distance > 24) continue
      if (example.enemy) return e
      votes += distance === 0 ? 2 : 1
    }
    return votes >= 2 ? { ...e, confidence: 'low', ignored: true, reviewReason: 'similar' } : e
  })
}
