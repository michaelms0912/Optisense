import { playedAt } from './data'
import { included, matched } from './optimizer'
import type { Session } from './types'

export const durations = [5, 10, 15, 30] as const
type Minutes = (typeof durations)[number]

/** Reserve the final fifth for recording another run, then favor the weakest skill. */
export function minutesByDrill(minutes: Minutes, twoSkills: boolean) {
  const check = minutes / 5
  const practice = minutes - check
  const first = Math.ceil(practice * 0.6)
  return twoSkills ? [first, practice - first, check] : [practice, check]
}

export type Timer = {
  minutes: Minutes
  remaining: number[]
  since: number | null
  // Stable across pauses, and shared with the comparison created by this timer.
  startedAt?: number
}

export function startPlan(minutes: Minutes, twoSkills: boolean): Timer {
  return {
    minutes,
    remaining: minutesByDrill(minutes, twoSkills).map((m) => m * 60000),
    since: null,
  }
}

// Derive the countdown from the last interaction. A throttled background tab
// can advance by multiple drills in one tick without an always-on service.
export function advancePlan(timer: Timer, now: number): Timer {
  if (timer.since === null) return timer
  let elapsed = Math.max(0, now - timer.since)
  const remaining = timer.remaining.map((ms) => {
    const used = Math.min(ms, elapsed)
    elapsed -= used
    return ms - used
  })
  return { ...timer, remaining, since: remaining.some(Boolean) ? now : null }
}

export function restorePlan(raw: string | null, twoSkills: boolean) {
  if (raw) {
    try {
      const { minutes, remaining, since, startedAt } = JSON.parse(raw)
      if (
        durations.includes(minutes) &&
        Array.isArray(remaining) &&
        (startedAt === undefined || (Number.isSafeInteger(startedAt) && startedAt >= 0)) &&
        (since === null || (Number.isSafeInteger(since) && since >= 0))
      ) {
        const original = startPlan(minutes, twoSkills)
        if (
          remaining.length === original.remaining.length &&
          remaining.every((ms, i) => Number.isSafeInteger(ms) && ms >= 0 && ms <= original.remaining[i])
        )
          return { minutes, remaining, since, ...(startedAt !== undefined && { startedAt }) } as Timer
      }
    } catch {
      // A malformed timer can be replaced with a fresh one.
    }
  }
  return startPlan(5, twoSkills)
}

export type Retest = { id: string; date: number; started: number; minutes: Minutes; skills: string[] }

export function readRetest(raw: string | null): Retest | undefined {
  if (!raw) return
  try {
    const { id, date, started, minutes, skills } = JSON.parse(raw)
    if (
      typeof id === 'string' &&
      Number.isSafeInteger(date) &&
      Number.isSafeInteger(started) &&
      durations.includes(minutes) &&
      Array.isArray(skills) &&
      skills.length <= 2 &&
      skills.every((s) => typeof s === 'string')
    )
      return { id, date, started, minutes, skills }
  } catch {
    // Storage may contain an older format.
  }
}

export function findRetest(test: Retest | undefined, history: Session[]) {
  if (!test) return
  const prior = history.find((s) => s.id === test.id && s.date === test.date)
  if (!prior || prior.demo || prior.reviewOnly) return
  const baseline = included(prior)
  if (!baseline.events.length) return
  const next = matched(baseline, history)
    .filter(
      (s) =>
        s.id !== baseline.id &&
        s.sensitivity === baseline.sensitivity &&
        s.date >= test.started &&
        playedAt(s) >= test.started &&
        playedAt(s) > playedAt(baseline) &&
        s.events.length >= 5,
    )
    .sort((a, b) => playedAt(a) - playedAt(b) || a.date - b.date)[0]
  return { test, baseline, next }
}
