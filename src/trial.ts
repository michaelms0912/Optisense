import { playedAt } from './data'
import { included, recommend, sameSetup, type Priority, type Recommendation } from './optimizer'
import type { Session, Trial } from './types'

/** Flicks needed before a run counts. Two such runs per setting qualify for a comparison. */
export const RUN_FLICKS = 20

export interface Step {
  sensitivity: number
  session?: Session
}

/** Match saved sessions to the runs of a guided test, oldest first. */
export function trackTrial(trial: Trial, history: Session[]) {
  const eligible = history
    .map(included)
    .filter(
      (s) =>
        !s.demo &&
        !s.reviewOnly &&
        sameSetup(s, trial.settings) &&
        (trial.include.includes(s.id) || (s.date >= trial.created && playedAt(s) >= trial.created)),
    )
    .sort((a, b) => playedAt(a) - playedAt(b) || a.date - b.date)
  // Alternate, so warming up or tiring affects both settings alike.
  const steps: Step[] = [trial.first, trial.second, trial.first, trial.second].map((sensitivity) => ({
    sensitivity,
  }))
  const used = new Set<string>()
  // Keep the order in which the runs were played, even if imported in a batch.
  let next = 0
  for (const s of eligible) {
    if (used.has(s.id) || s.events.length < RUN_FLICKS || s.sensitivity !== steps[next].sensitivity)
      continue
    steps[next].session = s
    used.add(s.id)
    if (++next === steps.length) break
  }
  return {
    steps,
    next: next === steps.length ? undefined : next,
    // Matching runs that can't count yet, so the player knows why.
    short: eligible.filter(
      (s) =>
        s.events.length < RUN_FLICKS &&
        (s.sensitivity === trial.first || s.sensitivity === trial.second),
    ),
  }
}

/** Judge a finished test from its own four runs only. */
export function trialResult(steps: Step[], priority?: Priority): Recommendation | undefined {
  const runs = steps.flatMap((step) => step.session ?? [])
  if (runs.length !== 4) return
  return recommend(runs[0], runs, priority)
}

export function startTrial(session: Session, second: number, now = Date.now()): Trial {
  const { dpi, sensitivity, width, height, polling, color, mode, quality, ignore } = session
  return {
    created: now,
    first: sensitivity,
    second,
    include: included(session).events.length >= RUN_FLICKS ? [session.id] : [],
    settings: {
      dpi,
      sensitivity,
      width,
      height,
      polling,
      color,
      mode,
      quality,
      ...(ignore && { ignore }),
    },
  }
}
