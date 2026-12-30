import { labels, sens } from './data'
import { estimatedShots, markedHead } from './duelLogic'
import type { Replay } from './replayPairs'
import { replayWindow } from './replayStudio'
import { MIN_SPRAY, readSpray, spraySets } from './spray'
import type { AimEvent, ReviewTarget, Session, Shot } from './types'

export interface Cut {
  session: Session
  event: ReviewTarget
  time: number
  start: number
  end: number
  label: string
  shots?: Shot[]
}

export const themes = {
  best: 'Best flicks',
  over: 'Largest overflicks',
  first: 'First bullets outside the ring',
  spray: 'Spray control issues',
  pair: 'Before and after',
}
export type Theme = keyof typeof themes
export const descriptions: Record<Theme, string> = {
  best: 'Fastest accurate first stops. The ring measures aim at landing.',
  over: 'Ranked by distance from the head at the first stop, relative to screen width.',
  first:
    'First shots with the crosshair outside the head ring, ranked by distance in head radii. A shot can still hit.',
  spray:
    'Sustained drift or a possible overcorrection across at least four tracked shots. Recoil can move the impact away from the crosshair.',
  pair: 'The closest pair in your library at different sensitivities. Both flicks have the same setup and direction, with a similar starting distance.',
}

export const flickCut = (session: Session, event: AimEvent, label = labels[event.outcome]): Cut => ({
  session,
  event,
  label,
  time: event.time,
  ...replayWindow(event, session.duration),
})

function shotCuts(session: Session, theme: 'first' | 'spray', add: (cut: Cut, score: number) => void) {
  const events: ReviewTarget[] = [
    ...session.events.filter((e) => !e.ignored && (!e.feedback || e.feedback === 'enemy')),
    ...(session.encounters ?? []),
  ].sort((a, b) => a.time - b.time)
  // Hand marks replace provisional ammo drops for the same target. Assign drops to
  // targets before filtering so a marked duel can't donate its shots to a neighbor.
  const estimates = estimatedShots(events, session.shotCues ?? []).filter(
    ({ target }) => !target.duel?.shots?.length,
  )
  const aspect = (session.sourceWidth ?? session.width) / (session.sourceHeight ?? session.height)
  if (theme === 'first') {
    function first(event: ReviewTarget, shot: Shot | undefined, source: string) {
      if (shot?.kind !== 'First bullet' || (!shot.head && !event.trace?.length)) return
      const head = markedHead(event, shot)
      if (!head?.radius) return
      const error = Math.hypot(head.x - 0.5, (head.y - 0.5) / aspect) / head.radius
      if (error <= 1 + 1e-9) return
      const time = shot.time
      add(
        {
          session,
          event,
          time,
          start: Math.max(0, time - 0.55),
          end: Math.min(session.duration, time + 0.45),
          label:
            source +
            ' first shot · ' +
            (error < 1.05 ? 'Just outside the ring' : error.toFixed(1) + ' head radii off'),
          shots: [shot],
        },
        error,
      )
    }
    for (const event of events) first(event, event.duel?.shots?.[0], 'Marked')
    for (const { target, duel } of estimates) first(target, duel.shots[0], 'Estimated')
    return
  }

  const runs = spraySets(events, estimates)
  for (const group of ['marks', 'estimates'] as const) {
    for (const run of runs[group]) {
      const { best, finding } = readSpray(run, aspect)
      if (
        best.length < MIN_SPRAY ||
        ['Held on the head', 'Back on target', 'No consistent direction'].includes(finding.title)
      )
        continue
      const time = run.shots[finding.focus].time
      // Bound very long sprays around the correction under review.
      add(
        {
          session,
          event: run.event,
          time,
          shots: run.shots,
          start: Math.max(0, run.shots[0].time - 0.35, time - 2.5),
          end: Math.min(session.duration, run.shots.at(-1)!.time + 0.4, time + 1.5),
          label: finding.title + (group === 'marks' ? ' · Marked shots' : ' · Estimated shots'),
        },
        best.filter((p) => !p.aligned).length,
      )
    }
  }
}

export function highlights(history: Session[], theme: Theme, pair?: [Replay, Replay]): Cut[] {
  if (theme === 'pair')
    return (pair ?? []).map(({ session, event }, i) =>
      flickCut(
        session,
        event,
        (i ? 'After' : 'Before') + ' · ' + sens(session.sensitivity) + ' · ' + labels[event.outcome],
      ),
    )
  // Keep the top six in memory even for long histories.
  const picks: { cut: Cut; score: number }[] = []
  function add(cut: Cut, score: number) {
    if (picks.length === 6 && picks[5].score >= score) return
    picks.push({ cut, score })
    picks.sort((a, b) => b.score - a.score)
    if (picks.length > 6) picks.pop()
  }
  for (const session of history) {
    if (theme === 'first' || theme === 'spray') {
      shotCuts(session, theme, add)
      continue
    }
    for (const event of session.events) {
      if (event.ignored || (event.feedback && event.feedback !== 'enemy')) continue
      if (theme === 'over' && event.outcome === 'over') {
        const aspect = (session.sourceWidth ?? session.width) / (session.sourceHeight ?? session.height)
        const miss = Math.hypot(event.x, event.y / aspect)
        add(
          flickCut(session, event, 'Overflick · ' + (miss * 100).toFixed(1) + '% of screen width'),
          miss,
        )
      }
      if (theme === 'best' && event.outcome === 'accurate')
        add(flickCut(session, event, 'Accurate · ' + event.flickMs + ' ms'), -event.flickMs)
    }
  }
  return picks.map((p) => p.cut)
}
