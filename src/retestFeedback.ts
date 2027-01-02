import { playedAt, sens } from './data'
import { included } from './optimizer'
import { aimFingerprint, minimum } from './practicePlan'
import type { Session } from './types'
import type { findRetest } from './warmupTimer'

type Pair = NonNullable<ReturnType<typeof findRetest>>

export function retestRows(pair: Pair) {
  const scores = (clip: Session) => {
    const skills = aimFingerprint(clip)
    return [
      {
        name: 'First stop on target',
        count: clip.events.length,
        score: Math.round(
          (100 * clip.events.filter((e) => e.outcome === 'accurate').length) / clip.events.length,
        ),
      },
      ...skills.filter((s) => pair.test.skills.includes(s.name)),
    ]
  }
  const later = pair.next ? scores(pair.next) : []
  return scores(pair.baseline).map((before, index) => {
    const after = later[index]
    const change =
      before.count >= minimum && before.score !== null && after?.count >= minimum && after.score !== null
        ? after.score - before.score
        : null
    return { before, after, change }
  })
}

// Explain the latest import only while waiting. A mismatched clip imported
// later must not displace the first qualifying recording or its result.
function skippedClip({ baseline, test }: Pair, history: Session[]) {
  const clip = history
    .filter((s) => !s.demo && s.id !== baseline.id && s.date >= test.started)
    .sort((a, b) => b.date - a.date || playedAt(b) - playedAt(a))[0]
  if (!clip) return
  const name = '“' + clip.name + '”'
  if (clip.reviewOnly)
    return name + ' is marked for review only. Use a recording with your mouse settings.'
  if (playedAt(clip) < test.started)
    return name + ' was recorded before the warm-up started. Check the recording date in History.'
  if (playedAt(clip) <= playedAt(baseline))
    return name + ' needs a recording date later than the baseline. Check both dates in History.'

  const setup = [
    clip.mode !== baseline.mode && baseline.mode,
    clip.sensitivity !== baseline.sensitivity && sens(baseline.sensitivity) + ' sensitivity',
    clip.dpi !== baseline.dpi && baseline.dpi + ' DPI',
    (clip.width !== baseline.width || clip.height !== baseline.height) &&
      baseline.width + ' × ' + baseline.height,
    clip.polling !== baseline.polling && baseline.polling + ' Hz',
    clip.color !== baseline.color && baseline.color + ' outlines',
    clip.quality !== baseline.quality && baseline.quality + ' quality',
  ].filter(Boolean)
  if (setup.length) return name + ' has different settings. The baseline used ' + setup.join(', ') + '.'

  const count = included(clip).events.length
  if (count < minimum) {
    const excluded = clip.events.length - count
    return `${name} has ${count} of ${minimum} required flicks${excluded ? ' (' + excluded + ' excluded)' : ''}. Record a longer run.`
  }
}

const cues: Record<string, string> = {
  'First stop on target': 'Pause on each head before you correct.',
  'Horizontal flicks': 'Alternate left and right between targets at the same height.',
  'Vertical flicks': 'Alternate up and down between targets directly above one another.',
  'Micro-adjustments': 'Allow at most one small correction after each stop.',
  Tracking: 'Stay on the moving head as it changes direction.',
  'Crosshair placement': 'Check head height before each peek.',
  'Timing consistency': 'Repeat one distance at a steady pace.',
}

export function retestFeedback(pair: Pair, history: Session[], rows?: ReturnType<typeof retestRows>) {
  if (!pair.next) return skippedClip(pair, history)
  const results = rows ?? retestRows(pair)
  const sparse = results.find((row) => row.change === null)
  if (sparse) {
    const before = sparse.before.count < minimum
    const after = sparse.after.count < minimum
    const where = before && after ? 'both clips' : before ? 'the baseline' : 'the retest'
    const name = sparse.before.name
    const missing = `${name} needs ${minimum} measurements in ${where}. `
    if (
      (name === 'Tracking' || name === 'Micro-adjustments') &&
      ((before && pair.baseline.events.some((e) => e.added)) ||
        (after && pair.next.events.some((e) => e.added)))
    )
      return (
        missing +
        'Use automatically detected flicks. Manually added flicks have no follow-up measurements.'
      )
    return missing + 'Start a new comparison with a longer run. ' + (cues[name] ?? '')
  }

  // Follow the original training priorities. Compare each skill to its own
  // baseline, since raw percentages describe different measurements.
  const [stops, ...skills] = results
  const trained = skills.sort(
    (a, b) => pair.test.skills.indexOf(a.before.name) - pair.test.skills.indexOf(b.before.name),
  )
  const focus = [...trained, stops].find((row) => (row.change ?? 0) < 0) ?? trained[0] ?? stops
  const name = focus.before.name
  const comparison = !focus.change
    ? 'scored the same'
    : focus.change > 0
      ? 'scored higher'
      : 'scored lower'
  return `${name} ${comparison} on this retest. Repeat the drill to check consistency. ${cues[name] ?? ''}`.trim()
}
