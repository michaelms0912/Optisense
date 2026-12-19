import { included, recommend, sameSetup, type Recommendation } from './optimizer'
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
        (s.date >= trial.created || trial.include.includes(s.id)),
    )
    .sort((a, b) => a.date - b.date)
  // Alternate, so warming up or tiring affects both settings alike.
  const steps: Step[] = [trial.first, trial.second, trial.first, trial.second].map((sensitivity) => ({
    sensitivity,
  }))
  const used = new Set<string>()
  for (const step of steps) {
    step.session = eligible.find(
      (s) => !used.has(s.id) && s.sensitivity === step.sensitivity && s.events.length >= RUN_FLICKS,
    )
    if (step.session) used.add(step.session.id)
  }
  const next = steps.findIndex((step) => !step.session)
  return {
    steps,
    next: next < 0 ? undefined : next,
    // Matching runs that can't count yet, so the player knows why.
    short: eligible.filter(
      (s) =>
        s.events.length < RUN_FLICKS &&
        (s.sensitivity === trial.first || s.sensitivity === trial.second),
    ),
  }
}

/** Judge a finished test from its own four runs only. */
export function trialResult(steps: Step[]): Recommendation | undefined {
  const runs = steps.flatMap((step) => step.session ?? [])
  if (runs.length < steps.length) return
  return recommend(runs[0], runs)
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
