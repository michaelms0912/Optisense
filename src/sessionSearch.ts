import { playedAt, sens, shortDate } from './data'
import { included, summarize } from './optimizer'
import { needsReview } from './reviewQueue'
import type { Session } from './types'

export const historyScopes = {
  all: 'All clips',
  personal: 'My clips',
  review: 'Review only',
  flagged: 'Needs review',
  empty: 'No scored flicks',
  different: 'Other detector',
  unknown: 'No version',
} as const

export const historySorts = {
  saved: 'Latest saved',
  newest: 'Newest played',
  oldest: 'Oldest played',
  accuracy: 'Best accuracy',
  score: 'Highest score',
  flicks: 'Most flicks',
} as const

export type HistoryFilters = {
  query: string
  mode: Session['mode'] | ''
  sensitivity: string
  scope: keyof typeof historyScopes
  sort: keyof typeof historySorts
}

export const defaultHistoryFilters: HistoryFilters = {
  query: '',
  mode: '',
  sensitivity: '',
  scope: 'all',
  sort: 'saved',
}

function normalize(text: string) {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

// Summarize each recording once per history update. A search should never
// revisit every frame, re-score flicks or mutate the saved order.
export function indexSessions(list: Session[], detector: string) {
  return list.map((s) => {
    const played = playedAt(s)
    const date = shortDate(played)
    const summary = summarize(included(s).events)
    const version: 'current' | 'different' | 'unknown' =
      s.demo || s.detector === detector ? 'current' : s.detector ? 'different' : 'unknown'
    const sensitivity = s.reviewOnly ? '' : sens(s.sensitivity)
    const text = normalize(
      [
        s.name,
        s.map,
        s.agent,
        s.mode,
        date,
        s.color,
        s.quality,
        s.reviewOnly ? 'review only' : sensitivity + ' ' + s.dpi + ' dpi',
      ].join(' '),
    )
    const pending = s.demo ? 0 : s.events.filter(needsReview).length
    return { session: s, pending, summary, date, played, version, text, sensitivity }
  })
}

type Row = ReturnType<typeof indexSessions>[number]

export function selectSessions(index: Row[], filters: HistoryFilters) {
  const { query, mode, sensitivity, scope, sort } = filters
  const terms = normalize(query).split(/\s+/).filter(Boolean)
  const results = index.filter((row) => {
    const s = row.session
    if (mode && mode !== s.mode) return false
    if (sensitivity && sensitivity !== row.sensitivity) return false
    if (scope === 'personal' && (s.reviewOnly || s.demo)) return false
    if (scope === 'review' && !s.reviewOnly) return false
    if (scope === 'flagged' && !row.pending) return false
    if (scope === 'empty' && row.summary.count) return false
    if ((scope === 'unknown' || scope === 'different') && scope !== row.version) return false
    return terms.every((term) => row.text.includes(term))
  })
  const metric = ({ summary }: Row) => {
    if (sort === 'flicks') return summary.count
    if (!summary.count) return -1
    return sort === 'accuracy' ? summary.accurate : summary.score
  }
  return results.sort((a, b) => {
    if (sort === 'saved') return b.session.date - a.session.date
    if (sort === 'oldest') return a.played - b.played || a.session.date - b.session.date
    const diff = sort === 'newest' ? 0 : metric(b) - metric(a)
    return diff || b.played - a.played || b.session.date - a.session.date
  })
}
