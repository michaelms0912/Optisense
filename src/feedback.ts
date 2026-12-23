import type { AimEvent, Session } from './types'

export function labelDetection(event: AimEvent, feedback?: AimEvent['feedback']): AimEvent {
  const { feedback: previous, ignored, ...rest } = event
  if (!feedback) return { ...rest, ...(event.confidence === 'low' && { ignored: true }) }
  return { ...rest, feedback, ...(feedback !== 'enemy' && { ignored: true }) }
}

// A single approximate match should never remove a measurement. Two similar
// rejected shapes, or an exact match, put the flick in the review queue.
// Enemy labels veto suppression. Keep the sample bounded for long histories.
export function applyFeedback<T extends AimEvent>(
  events: T[],
  history: Session[],
  color: Session['color'],
): T[] {
  const examples: { key: string; enemy: boolean }[] = []
  for (const s of history) {
    if (s.demo || s.color !== color) continue
    for (const e of s.events) {
      if (e.feedback && e.signature) examples.push({ key: e.signature, enemy: e.feedback === 'enemy' })
      if (examples.length === 256) break
    }
    if (examples.length === 256) break
  }
  if (!examples.length) return events
  return events.map((e) => {
    if (e.added || !e.signature || e.feedback || e.ignored) return e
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
    return votes >= 2 ? { ...e, confidence: 'low', ignored: true } : e
  })
}
