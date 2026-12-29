import { clock, labels, playedAt, sens, shortDate } from './data'
import { flickDistance } from './fixes'
import type { AimEvent, Session } from './types'

export interface Replay {
  id: string
  session: Session
  event: AimEvent
}

export function replayIndex(sessions: Session[]): Replay[] {
  return [...sessions]
    .sort((a, b) => playedAt(b) - playedAt(a) || b.date - a.date)
    .flatMap((session) =>
      session.events.map((event) => ({ id: session.id + ':' + event.time, session, event })),
    )
}

export const timestamp = (time: number) =>
  clock(time) + '.' + String(Math.floor((time % 1) * 100)).padStart(2, '0')

export function searchReplays(
  library: Replay[],
  query: string,
  outcome: string,
  direction: string,
  status: string,
) {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean)
  let previous: Session | undefined
  let terms: string[] = []
  return library.filter(({ session: s, event: e }) => {
    if (outcome && e.outcome !== outcome) return false
    if (direction && e.direction !== direction) return false
    if (status === 'included' && e.ignored) return false
    if (status === 'excluded' && !e.ignored) return false
    if (status === 'manual' && !e.added && !e.detected) return false
    if (status === 'labeled' && !e.feedback && !e.added && !e.detected) return false
    if (status === 'similar' && (e.reviewReason !== 'similar' || !e.ignored || e.feedback)) return false
    if (status === 'low' && e.confidence !== 'low') return false
    if (!words.length) return true
    // Compute the searchable clip metadata only once for each recording.
    if (previous !== s) {
      previous = s
      const name = [
        s.name,
        s.map,
        s.agent,
        shortDate(playedAt(s)),
        s.mode,
        s.reviewOnly ? 'review only' : sens(s.sensitivity) + ' ' + s.dpi + ' dpi',
        s.warmup && s.warmup + '/10',
      ]
        .join(' ')
        .toLowerCase()
      terms = words.filter((word) => !name.includes(word))
    }
    if (!terms.length) return true
    const description = [
      labels[e.outcome],
      e.direction,
      e.feedback,
      e.duel?.movement,
      e.confidence,
      timestamp(e.time),
    ]
      .join(' ')
      .toLowerCase()
    return terms.every((t) => description.includes(t))
  })
}

export const distance = ({ event, session }: Replay) =>
  flickDistance(event, session.width / session.height)

/** Compare similar starting distances, without matching on how well the shot turned out. */
export function similarFlick(reference: Replay, choices: Replay[]) {
  const { session: original, event } = reference
  const from = distance(reference)
  if (from === undefined || original.reviewOnly || event.ignored) return
  // A difference of at most three percentage points of screen width.
  let closest: Replay | undefined
  let smallest = 0.03
  for (const choice of choices) {
    const { session: s, event: e } = choice
    if (
      s.reviewOnly ||
      e.ignored ||
      s.sensitivity === original.sensitivity ||
      s.dpi !== original.dpi ||
      s.mode !== original.mode ||
      e.direction !== event.direction ||
      s.width * original.height !== original.width * s.height
    )
      continue
    const start = distance(choice)
    if (start === undefined) continue
    const gap = Math.abs(from - start)
    if (gap <= smallest && (!closest || gap < smallest)) {
      smallest = gap
      closest = choice
    }
  }
  return closest
}

// Only replay the interval present in both recordings, relative to their first stops.
export function overlap(a: Replay, b: Replay) {
  return {
    start: -Math.min(0.6, a.event.time, b.event.time),
    end: Math.max(
      0,
      Math.min(0.45, a.session.duration - a.event.time, b.session.duration - b.event.time),
    ),
  }
}

export const mediaLanding = ({ session, event }: Replay) => (session.timeOrigin ?? 0) + event.time

// Prefer the closest match, then more recent attempts. Sort by starting
// distance within each direction so long histories don't require all pairs.
export function beforeAfter(all: Replay[]) {
  let pair: [Replay, Replay] | undefined
  let gap = Infinity
  type Candidate = { row: Replay; start: number; time: number; sensitivity: number }
  const groups = new Map<string, Candidate[]>()
  for (const row of all) {
    const { session: s, event: e } = row
    if (s.demo || s.reviewOnly || e.ignored || (e.feedback && e.feedback !== 'enemy')) continue
    const start = distance(row)
    if (start === undefined) continue
    const key = [s.mode, s.dpi, s.width, s.height, s.polling, s.quality, s.color, e.direction].join('/')
    const rows = groups.get(key) ?? []
    rows.push({ row, start, time: playedAt(s), sensitivity: s.sensitivity })
    groups.set(key, rows)
  }
  for (const rows of groups.values()) {
    rows.sort((a, b) => a.start - b.start || a.time - b.time)
    let nearest: Candidate[] = []
    for (const current of rows) {
      const match = nearest.find((r) => r.time !== current.time && r.sensitivity !== current.sensitivity)
      // The closest row may share a date or a setting with the next one.
      // For either conflict, keep the closest alternatives with two distinct
      // values of the other field. At most one of those can also conflict.
      const times = new Set<number>()
      const settings = new Set<number>()
      nearest = [
        current,
        ...nearest.filter((r) => {
          const bySetting = r.sensitivity !== current.sensitivity && times.size < 2 && !times.has(r.time)
          const byDate = r.time !== current.time && settings.size < 2 && !settings.has(r.sensitivity)
          if (bySetting) times.add(r.time)
          if (byDate) settings.add(r.sensitivity)
          return bySetting || byDate
        }),
      ]
      if (!match) continue
      const delta = current.start - match.start
      if (delta > 0.03) continue
      const a = match.row,
        b = current.row
      const next: [Replay, Replay] = playedAt(a.session) < playedAt(b.session) ? [a, b] : [b, a]
      if (
        !pair ||
        delta < gap ||
        (delta === gap && playedAt(next[1].session) > playedAt(pair[1].session))
      ) {
        pair = next
        gap = delta
      }
    }
  }
  return pair
}
