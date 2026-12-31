import { playedAt, preciseClock, sens } from './data'
import { included, matched, MIN_EVIDENCE, sameSetup, type Recommendation } from './optimizer'
import { biasSample } from './recommendationEvidence'
import { RUN_FLICKS, trackTrial } from './trial'
import type { Session, Trial } from './types'

/** A previous score is useful only with a meaningful sample at the identical setup.
 * Anchor to recording time, not to when a file was dragged into History. */
export function previousRun(session: Session, history: Session[]) {
  if (session.demo || session.reviewOnly || included(session).events.length < 15) return
  let earlier: Session | undefined
  for (const clip of matched(session, history)) {
    if (
      clip.sensitivity !== session.sensitivity ||
      clip.events.length < 15 ||
      playedAt(clip) >= playedAt(session)
    )
      continue
    if (
      !earlier ||
      playedAt(clip) > playedAt(earlier) ||
      (playedAt(clip) === playedAt(earlier) && clip.date > earlier.date)
    )
      earlier = clip
  }
  return earlier
}

export interface BriefOptions {
  session: Session
  history: Session[]
  recommendation: Recommendation
  locked: boolean
  pending: number
  trial?: Trial
  fatigue: boolean
}

function step(
  action: 'review' | 'repeat' | 'optimizer' | 'run' | 'duels' | 'practice' | 'landing',
  title: string,
  detail: string,
  button: string,
  progress?: number,
) {
  return { action, title, detail, button, progress }
}

// Select one useful action. The optimizer remains the only source of sensitivity changes.
export function nextStep({
  session,
  history,
  recommendation,
  locked,
  pending,
  trial,
  fatigue,
}: BriefOptions) {
  const setting = sens(session.sensitivity)
  if (session.demo) {
    const first = session.events[0]
    return step(
      'landing',
      'Check the head marker',
      'Watch the first stop at ' +
        preciseClock(first.time) +
        '. The marker follows the estimated head. This sample stays out of your results.',
      'Watch in slow motion',
    )
  }
  if (pending) {
    return step(
      'review',
      pending === 1 ? 'One flick needs a second look' : pending + ' flicks need a second look',
      'Flagged flicks stay out of your score until you confirm that the ring follows a player.',
      'Check flagged flicks',
    )
  }
  if (session.reviewOnly) {
    return step(
      'duels',
      'Review the timing of a duel',
      'Mark the first shot and check the crosshair against the head. This recording won’t change your sensitivity advice.',
      'Inspect duels',
    )
  }
  if (locked)
    return step(
      'practice',
      'Practice with sensitivity locked',
      'Use the weakest measured skill in this clip to choose your next drill. Recommendations are paused.',
      'View drills',
    )
  if (fatigue || (session.warmup !== undefined && session.warmup <= 3)) {
    return step(
      'repeat',
      fatigue ? 'Retest after a break' : 'Retest after warming up',
      'Repeat the same drill at ' + setting + ' so you can compare the two runs.',
      'Reuse these settings',
    )
  }
  if (
    trial &&
    sameSetup(trial.settings, session) &&
    (session.sensitivity === trial.first || session.sensitivity === trial.second)
  ) {
    const { steps, next } = trackTrial(trial, history)
    if (next === undefined)
      return step(
        'optimizer',
        'All four test runs are in',
        'Compare the two settings under your current training priority.',
        'See test results',
      )
    return step(
      'run',
      'Run ' + (next + 1) + ' of ' + steps.length + ' at ' + sens(steps[next].sensitivity),
      'Set this value in game. Repeat the same drill and record at least ' + RUN_FLICKS + ' flicks.',
      'Import next run',
      next / steps.length,
    )
  }
  const runs = matched(session, history).filter((s) => s.sensitivity === session.sensitivity)
  const n = runs.reduce((sum, s) => sum + s.events.length, 0)
  if (n < MIN_EVIDENCE || recommendation.needsDirections) {
    let left = 0,
      right = 0
    for (const run of runs)
      for (const event of run.events) {
        if (event.direction === 'left') left++
        if (event.direction === 'right') right++
      }
    const more = biasSample(n, left, right)
    const remaining = more.needed
    if (!remaining)
      return step(
        'repeat',
        'Retest both directions at ' + setting,
        'The pattern of misses differs by direction. Repeat the drill with equal numbers of left and right flicks.',
        'Reuse these settings',
      )
    const sides = [
      more.left && more.left + ' to the left',
      more.right && more.right + ' to the right',
    ].filter(Boolean)
    return step(
      'repeat',
      'Record at least ' +
        remaining +
        ' more ' +
        (remaining === 1 ? 'flick' : 'flicks') +
        ' at ' +
        setting,
      sides.length
        ? 'Include at least ' + sides.join(' and ') + '. Use the same setup.'
        : 'Keep the same setup and alternate between left and right targets.',
      'Reuse these settings',
      n / (n + remaining),
    )
  }
  if (recommendation.adjustment)
    return step(
      'optimizer',
      'Compare ' + setting + ' with ' + sens(recommendation.sensitivity),
      'Alternate between these settings on the same drill. Check whether the difference holds up over four runs.',
      'Plan a comparison',
    )
  if (recommendation.retest)
    return step(
      'repeat',
      'Repeat this setting',
      'Record another run at ' +
        setting +
        ' with similar targets. Aim for at least ' +
        RUN_FLICKS +
        ' flicks.',
      'Reuse these settings',
    )
  return step(
    'practice',
    'Practice at your current setting',
    'Pick a drill based on your misses, then check your aim again after practice.',
    'View drills',
  )
}
