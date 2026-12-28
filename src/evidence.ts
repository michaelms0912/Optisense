import type { AimEvent } from './types'

// An ordinal evidence score, never a probability of an enemy or a hit.
// Reserve a separate range for each detector band. Within a band, reward
// independent observations, regular sampling and stable apparent head size.
export function detectionEvidence(event: AimEvent): number | null {
  if (event.added || !event.confidence || !event.trace?.length) return null
  // flickMs is rounded to the nearest millisecond. Ignore later corrections
  // and long pre-aim holds so neither can inflate the evidence for a flick.
  const start = event.time - (event.flickMs + 0.5) / 1000
  const segment = event.trace.filter((p) => p.time >= start && p.time <= event.time)
  if (segment.length < 2 || segment.at(-1)!.time !== event.time) return null

  let gap = 0
  let scaleChange = 0
  for (let i = 1; i < segment.length; i++) {
    const a = segment[i - 1],
      b = segment[i]
    if (!(b.time > a.time && a.radius > 0 && b.radius > 0)) return null
    gap = Math.max(gap, b.time - a.time)
    scaleChange = Math.max(scaleChange, Math.abs(b.radius - a.radius) / Math.max(a.radius, b.radius))
  }
  const base = { low: 0, medium: 35, high: 70 }[event.confidence]
  const observations = Math.min(10, (segment.length - 2) * 2)
  const continuity = gap <= 0.051 ? 10 : gap <= 0.085 ? 5 : 0
  const stability = scaleChange <= 0.15 ? 10 : scaleChange <= 0.3 ? 5 : 0
  return base + observations + continuity + stability
}
