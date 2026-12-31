import { useMemo, useRef, useState } from 'react'
import { ChevronRight, Trash2 } from 'lucide-react'
import { clock, reach, shortDate } from './data'
import type { Session } from './types'
import {
  defaultHistoryFilters,
  historyScopes,
  historySorts,
  indexSessions,
  selectSessions,
  type HistoryFilters,
} from './sessionSearch'

const perPage = 30
const headings = [
  'Recording',
  'Recorded',
  'Duration',
  'Sensitivity',
  'Warm-up',
  'Flicks',
  'Accuracy',
  'Score',
  'Actions',
]

export function SessionSearch({
  list,
  detector,
  temporary,
  choose,
  review,
  edit,
  remove,
}: {
  list: Session[]
  detector: string
  temporary: ReadonlySet<string>
  choose: (s: Session) => void
  review: (s: Session) => void
  edit: (s: Session) => void
  remove: (s: Session) => void
}) {
  const [filters, setFilters] = useState(defaultHistoryFilters)
  const [page, go] = useState(0)
  const results = useRef<HTMLDivElement>(null)
  const index = useMemo(() => indexSessions(list, detector), [list, detector])
  const matches = useMemo(() => selectSessions(index, filters), [index, filters])
  const demo = list[0]?.demo
  const pageCount = Math.ceil(matches.length / perPage)
  const current = Math.min(page, Math.max(0, pageCount - 1))
  const first = current * perPage
  const rows = matches.slice(first, first + perPage)
  const changed =
    filters.query ||
    filters.mode ||
    filters.sensitivity ||
    filters.scope !== 'all' ||
    filters.sort !== 'saved'
  const hasVersions = rows.some((row) => row.version !== 'current')
  const sensitivities = new Set(index.map((row) => row.sensitivity).filter(Boolean))
  // Keep the active filter visible if the last matching session is deleted.
  if (filters.sensitivity) sensitivities.add(filters.sensitivity)

  function update(change: Partial<HistoryFilters>) {
    go(0)
    setFilters({ ...filters, ...change })
  }
  function turn(next: number) {
    go(next)
    results.current?.focus({ preventScroll: true })
    results.current?.scrollIntoView({ block: 'start' })
  }

  return (
    <div className="sessionSearch">
      {demo ? (
        <p>This sample stays out of your history.</p>
      ) : (
        <>
          {(list.length > 1 || changed) && (
            <>
              <div className="sessionFilters" role="search" aria-label="Recording history">
                <label>
                  Search recordings
                  <input
                    type="search"
                    placeholder="Name, map, agent or mode"
                    value={filters.query}
                    onChange={(e) => update({ query: e.target.value })}
                  />
                </label>
                <label>
                  Game mode
                  <select
                    aria-label="Game mode"
                    value={filters.mode}
                    onChange={(e) => update({ mode: e.target.value as HistoryFilters['mode'] })}
                  >
                    <option value="">All modes</option>
                    <option>Competitive</option>
                    <option>Deathmatch</option>
                    <option>Practice range</option>
                  </select>
                </label>
                <label>
                  Sensitivity
                  <select
                    aria-label="Sensitivity"
                    value={filters.sensitivity}
                    disabled={filters.scope === 'review'}
                    onChange={(e) => update({ sensitivity: e.target.value })}
                  >
                    <option value="">{filters.scope === 'review' ? 'Not used' : 'All settings'}</option>
                    {[...sensitivities]
                      .sort((a, b) => Number(a) - Number(b))
                      .map((value) => (
                        <option key={value}>{value}</option>
                      ))}
                  </select>
                </label>
                <label>
                  Show
                  <select
                    aria-label="Show"
                    value={filters.scope}
                    onChange={(e) => {
                      const scope = e.target.value as HistoryFilters['scope']
                      update({ scope, ...(scope === 'review' && { sensitivity: '' }) })
                    }}
                  >
                    {Object.entries(historyScopes).map(([value, text]) => (
                      <option key={value} value={value}>
                        {text}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Sort by
                  <select
                    aria-label="Sort by"
                    value={filters.sort}
                    onChange={(e) => update({ sort: e.target.value as HistoryFilters['sort'] })}
                  >
                    {Object.entries(historySorts).map(([value, text]) => (
                      <option key={value} value={value}>
                        {text}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="sessionCount" ref={results} tabIndex={-1}>
                <span role="status">
                  {matches.length
                    ? (pageCount > 1 ? first + 1 + '–' + (first + rows.length) + ' of ' : '') +
                      matches.length +
                      (matches.length === 1 ? ' recording' : ' recordings')
                    : 'No recordings match these filters.'}
                </span>
                {matches.length !== list.length && (
                  <span>Search and filters don’t limit backups or CSV exports.</span>
                )}
                {changed && (
                  <button className="smallBtn" onClick={() => update(defaultHistoryFilters)}>
                    Clear filters
                  </button>
                )}
              </div>
            </>
          )}
          {hasVersions && (
            <details className="sessionVersions">
              <summary>What do the detector labels mean?</summary>
              <p>
                “Other detector” means the scan used a different build. “No version” means the recording
                has no saved detector ID. To rescan, choose Edit and Run analysis again with the original
                file. Back up first. A successful rescan replaces corrections, exclusions and duel marks.
              </p>
            </details>
          )}
        </>
      )}
      {!!rows.length && (
        <div className="sessionList">
          <table role="table" aria-label="Recordings">
            <thead role="rowgroup">
              <tr role="row">
                {headings.map((name) => (
                  <th key={name} scope="col" role="columnheader">
                    {name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody role="rowgroup">
              {rows.map(({ session: s, pending, summary: m, version, sensitivity, date, played }) => {
                const time = new Date(played).toLocaleTimeString('en-US', {
                  hour: 'numeric',
                  minute: '2-digit',
                })
                return (
                  <tr role="row" key={s.id}>
                    <td role="cell" className="clipName">
                      <button className="link" title={s.name} onClick={() => choose(s)}>
                        <span className="truncate">{s.name}</span>
                        <ChevronRight size={15} />
                      </button>
                      <small>{[s.mode, s.map, s.agent].filter(Boolean).join(' · ')}</small>
                      <small>
                        {s.color} outlines · {s.quality}
                        {s.playedMinutes !== undefined && ' · ' + s.playedMinutes + ' min played'}
                      </small>
                      {(temporary.has(s.id) || version !== 'current') && (
                        <small className="scanState">
                          {[
                            temporary.has(s.id) && 'Temporary',
                            version !== 'current' && historyScopes[version],
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </small>
                      )}
                      {pending > 0 && (
                        <button className="link checkPending" onClick={() => review(s)}>
                          Check {pending} flagged {pending === 1 ? 'flick' : 'flicks'}
                        </button>
                      )}
                    </td>
                    <td role="cell" data-field="Recorded" title={'Analyzed ' + shortDate(s.date)}>
                      {date}
                      <small>
                        {s.recorded === undefined ? 'Saved ' : ''}
                        {time}
                      </small>
                    </td>
                    <td role="cell" data-field="Duration">
                      {clock(s.duration)}
                    </td>
                    <td role="cell" data-field="Sensitivity">
                      {s.reviewOnly ? (
                        'Review only'
                      ) : (
                        <>
                          {sensitivity} · {s.dpi} DPI<small>{reach(s)}</small>
                        </>
                      )}
                    </td>
                    <td role="cell" data-field="Warm-up">
                      <span>{s.warmup ? s.warmup + '/10' : '—'}</span>
                      {s.warmupMinutes !== undefined && <small>{s.warmupMinutes} min</small>}
                    </td>
                    <td role="cell" data-field="Flicks">
                      {m.count}
                    </td>
                    <td role="cell" data-field="Accuracy">
                      {m.count ? m.accurate + '%' : '—'}
                    </td>
                    <td role="cell" data-field="Score">
                      {m.count ? m.score : '—'}
                    </td>
                    <td role="cell" className="clipActions">
                      {!s.demo && (
                        <div className="actions">
                          <button
                            className="smallBtn"
                            onClick={() => edit(s)}
                            aria-label={'Edit ' + s.name}
                          >
                            Edit
                          </button>
                          <button
                            className="icon"
                            onClick={() => remove(s)}
                            aria-label={'Delete ' + s.name}
                          >
                            <Trash2 size={17} />
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {pageCount > 1 && (
        <div className="sessionPages">
          <button className="smallBtn" disabled={!current} onClick={() => turn(current - 1)}>
            Previous
          </button>
          <span>
            {current + 1} / {pageCount}
          </span>
          <button
            className="smallBtn"
            disabled={current + 1 >= pageCount}
            onClick={() => turn(current + 1)}
          >
            Next
          </button>
        </div>
      )}
    </div>
  )
}
