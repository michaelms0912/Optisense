import { useMemo, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { Hint, Picker } from './charts'
import { PlayerReport, type ReportVideo } from './playerReport'
import { PlayerHistory } from './player'
import { Reports } from './reports'
import { mapPatterns } from './aimHistory'
import { PatternTable } from './patterns'
import { playedAt, reach, sens, shortDate } from './data'
import { included, summarize } from './optimizer'
import type { Session } from './types'

// Colors stay apart for common kinds of color blindness on this background.
// Lines are also labeled at their ends.
const series = [
  { key: 'accurate', label: 'Accuracy', unit: '%', color: '#b7f769' },
  { key: 'smoothness', label: 'Smoothness', unit: '', color: '#6dc9ec' },
  { key: 'score', label: 'Score', unit: '', color: '#ff9b79' },
] as const
type Key = (typeof series)[number]['key']

/** Sessions with fewer flicks than this swing widely, so they are drawn hollow. */
const ENOUGH = 10
const EARLIER = 5

export interface ProgressRow {
  session: Session
  count: number
  measured: number
  values: Record<Key, number | null>
}

const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length

/** Oldest first. Samples, clips of other players and empty sessions say nothing about progress. */
export function progressRows(history: Session[]): ProgressRow[] {
  return history
    .map(included)
    .filter((s) => !s.demo && !s.reviewOnly && s.events.length > 0)
    .sort((a, b) => playedAt(a) - playedAt(b) || a.date - b.date)
    .map((session) => {
      const m = summarize(session.events)
      return {
        session,
        count: m.count,
        measured: m.measured,
        values: {
          accurate: m.accurate,
          smoothness: m.measured ? m.smoothness : null,
          score: m.score,
        },
      }
    })
}

/** Pool the included flicks at each rating so short clips don't carry extra weight. */
export function warmupGroups(rows: ProgressRow[]) {
  const groups = new Map<number, { clips: number; flicks: number; accurate: number }>()
  for (const { session, count } of rows) {
    const { warmup, events } = session
    if (warmup === undefined) continue
    const group = groups.get(warmup) ?? { clips: 0, flicks: 0, accurate: 0 }
    group.clips++
    group.flicks += count
    for (const event of events) if (event.outcome === 'accurate') group.accurate++
    groups.set(warmup, group)
  }
  return [...groups]
    .sort(([a], [b]) => a - b)
    .map(([rating, { clips, flicks, accurate }]) => ({
      rating,
      clips,
      flicks,
      accuracy: Math.round((100 * accurate) / flicks),
    }))
}

/** Push labels apart that would overlap, keeping their order. Values are percentages of the height. */
function spread(labels: { key: Key; at: number }[], gap: number) {
  const sorted = [...labels].sort((a, b) => a.at - b.at)
  for (let i = 1; i < sorted.length; i++) sorted[i].at = Math.max(sorted[i].at, sorted[i - 1].at + gap)
  const over = Math.max(0, (sorted[sorted.length - 1]?.at ?? 0) - 100)
  for (let i = sorted.length - 1, limit = 100; over && i >= 0; i--, limit -= gap)
    sorted[i].at = Math.min(sorted[i].at, limit)
  return sorted
}

export function Progress({
  video,
  uid,
  history,
  choose,
}: {
  video?: ReportVideo
  uid?: string
  history: Session[]
  choose: (session: Session) => void
}) {
  const [mode, setMode] = useState('All modes')
  const [anchor, pickAnchor] = useState<string>()
  const [index, setIndex] = useState<number>()
  const all = useMemo(() => progressRows(history), [history])
  const modes = ['All modes', ...new Set(all.map((r) => r.session.mode))]
  const picked = modes.includes(mode) ? mode : 'All modes'
  const rows = useMemo(
    () => all.filter((r) => picked === 'All modes' || r.session.mode === picked),
    [all, picked],
  )
  const warmups = useMemo(() => warmupGroups(rows), [rows])
  const n = rows.length
  const left = (i: number) => (n < 2 ? 50 : (i / (n - 1)) * 100)
  const at = index === undefined ? undefined : rows[index]

  if (!all.length)
    return (
      <section className="card notes">
        <h2>No sessions to compare yet</h2>
        <p>
          Analyze your own recordings to follow your progress. The sample and review-only clips are left
          out.
        </p>
      </section>
    )

  const reference = rows.find((r) => r.session.id === anchor)?.session ?? rows[n - 1].session
  const tiles = series.map((s) => {
    const values = rows.map((r) => r.values[s.key])
    const latest = values[n - 1]
    const before = values.slice(Math.max(0, n - 1 - EARLIER), -1).filter((v) => v !== null)
    return {
      ...s,
      latest,
      compared: before.length,
      change:
        latest === null || !before.length ? undefined : Math.round(latest) - Math.round(mean(before)),
    }
  })
  const ends = spread(
    series.flatMap((s) => {
      const value = rows[n - 1].values[s.key]
      return value === null ? [] : [{ key: s.key, at: value }]
    }),
    9,
  )
  // Only label a date when it differs from the label before it.
  const ticks = [...new Set([0, 1, 2, 3, 4].map((f) => Math.round((f * (n - 1)) / 4)))].filter(
    (i, k, list) =>
      !k || shortDate(playedAt(rows[i].session)) !== shortDate(playedAt(rows[list[k - 1]].session)),
  )
  function keys(e: KeyboardEvent) {
    const move = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
    if (move) {
      e.preventDefault()
      setIndex(Math.max(0, Math.min(n - 1, (index ?? (move > 0 ? -1 : n)) + move)))
    } else if (e.key === 'Enter' && at) choose(at.session)
  }
  function pointIndex(e: MouseEvent<HTMLDivElement>) {
    const box = e.currentTarget.getBoundingClientRect()
    const i = Math.round(((n - 1) * (e.clientX - box.left)) / box.width)
    return Math.max(0, Math.min(n - 1, i))
  }
  return (
    <>
      <section className="distribution">
        <div className="kpis three">
          {tiles.map((t) => (
            <div className="reading" key={t.key}>
              <strong>
                {t.latest ?? '—'}
                {t.latest !== null && t.unit && <span>{t.unit}</span>}
              </strong>
              <div>
                {t.label}
                <small>
                  {t.change === undefined
                    ? 'Latest session'
                    : (t.change === 0
                        ? 'Same as'
                        : Math.abs(t.change) + (t.change > 0 ? ' higher than' : ' lower than')) +
                      (t.compared === 1 ? ' the one before' : ` the ${t.compared} before`)}
                </small>
              </div>
            </div>
          ))}
        </div>
      </section>
      <section className="card notes progress">
        <div className="cardtitle">
          <h2>
            Across sessions{' '}
            <Hint text="Each step is one recording, ordered by when it was recorded. Hollow points have fewer than 10 flicks, so they can swing by chance." />
          </h2>
          {modes.length > 2 && (
            <Picker
              label="Mode"
              value={picked}
              options={modes}
              change={(v) => {
                setIndex(undefined)
                setMode(v)
              }}
            />
          )}
        </div>
        <div className="legend" aria-hidden>
          {series.map((s) => (
            <span key={s.key}>
              <i style={{ background: s.color }} />
              {s.label}
            </span>
          ))}
        </div>
        {n < 2 ? (
          <p>Analyze one more recording to see a trend.</p>
        ) : (
          <div
            className="graph sessions"
            tabIndex={0}
            role="group"
            aria-label={`Accuracy, smoothness and score across ${n} sessions. Use the left and right arrow keys to read each one, and Enter to open it.`}
            onKeyDown={keys}
            onBlur={() => setIndex(undefined)}
            onPointerMove={(e) => setIndex(pointIndex(e))}
            onPointerLeave={() => setIndex(undefined)}
            onClick={(e) => choose(rows[pointIndex(e)].session)}
          >
            {[0, 25, 50, 75, 100].map((x) => (
              <div key={x} className="gridLine" style={{ bottom: x + '%' }}>
                <small>{x}</small>
              </div>
            ))}
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
              {series.map((s) => {
                let pen = 'M'
                const d = rows
                  .map((r, i) => {
                    const value = r.values[s.key]
                    if (value === null) {
                      pen = 'M'
                      return ''
                    }
                    const part = `${pen}${left(i)} ${100 - value}`
                    pen = 'L'
                    return part
                  })
                  .join('')
                return (
                  <path
                    key={s.key}
                    d={d}
                    fill="none"
                    stroke={s.color}
                    strokeWidth="2"
                    strokeLinejoin="round"
                    vectorEffect="non-scaling-stroke"
                  />
                )
              })}
            </svg>
            {series.map((s) =>
              rows.map((r, i) => {
                const value = r.values[s.key]
                if (value === null) return
                // Hide dense points only where a line still represents the measurement.
                const connected =
                  rows[i - 1]?.values[s.key] != null || rows[i + 1]?.values[s.key] != null
                if (n > 40 && i !== index && connected) return
                return (
                  <i
                    key={s.key + r.session.id}
                    className={'dot' + (i === index ? ' on' : '')}
                    style={{
                      left: left(i) + '%',
                      bottom: value + '%',
                      borderColor: s.color,
                      background: r.count < ENOUGH ? 'var(--base)' : s.color,
                    }}
                  />
                )
              }),
            )}
            {ends.map(({ key, at }) => (
              <small key={key} className="end" style={{ bottom: at + '%' }}>
                {series.find((s) => s.key === key)!.label}
              </small>
            ))}
            {ticks.map((i) => (
              <small key={i} className="tick" style={{ left: left(i) + '%' }}>
                {new Date(playedAt(rows[i].session)).toLocaleDateString('en-US', {
                  month: 'short',
                  day: 'numeric',
                })}
              </small>
            ))}
            {at && index !== undefined && (
              <div className="hoverLine" style={{ left: left(index) + '%' }}>
                <div
                  className="sessionTip"
                  role="status"
                  style={index > (n - 1) / 2 ? { right: 10 } : { left: 10 }}
                >
                  <b className="truncate">{at.session.name}</b>
                  <small>
                    {shortDate(playedAt(at.session))} · {at.count} {at.count === 1 ? 'flick' : 'flicks'}
                  </small>
                  {series.map((s) => (
                    <div key={s.key}>
                      <i style={{ background: s.color }} />
                      {s.label}
                      <b>
                        {at.values[s.key] ?? '—'}
                        {at.values[s.key] !== null && s.unit}
                      </b>
                    </div>
                  ))}
                  <small>{sens(at.session.sensitivity)} sens</small>
                  {at.session.warmup && <small>Warm-up {at.session.warmup}/10</small>}
                </div>
              </div>
            )}
          </div>
        )}
        <details className="asTable">
          <summary>Show as a table</summary>
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  {[
                    'Recorded',
                    'Recording',
                    'Sensitivity',
                    'Warm-up',
                    'Flicks',
                    'Accuracy',
                    'Smoothness',
                    'Score',
                  ].map((t) => (
                    <th key={t}>{t}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {[...rows].reverse().map(({ session, count, values }) => (
                  <tr key={session.id}>
                    <td>{shortDate(playedAt(session))}</td>
                    <td>
                      <button className="link" onClick={() => choose(session)}>
                        <span className="truncate">{session.name}</span>
                      </button>
                      <small>{session.mode}</small>
                    </td>
                    <td>
                      {sens(session.sensitivity)}
                      <small>{reach(session)}</small>
                    </td>
                    <td>{session.warmup ? session.warmup + '/10' : '—'}</td>
                    <td>{count}</td>
                    <td>{values.accurate}%</td>
                    <td>{values.smoothness ?? '—'}</td>
                    <td>{values.score}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </section>
      <label className="profilePicker">
        Recording for your profile and report
        <select value={reference.id} onChange={(e) => pickAnchor(e.target.value)}>
          {[...rows].reverse().map(({ session: s }) => (
            <option key={s.id} value={s.id}>
              {shortDate(playedAt(s))} · {sens(s.sensitivity)} · {s.name}
            </option>
          ))}
        </select>
      </label>
      <PlayerHistory key={reference.id} history={history} session={reference} choose={choose} />
      <PlayerReport
        key={'report' + reference.id}
        session={reference}
        video={video}
        uid={uid}
        history={history}
      />
      <Reports key={picked} rows={rows} mode={picked} choose={choose} minimum={ENOUGH} />
      <MapInsights rows={rows} choose={choose} />
      <section className="notes" aria-labelledby="warmup-heading">
        <h2 id="warmup-heading">Accuracy by warm-up rating</h2>
        <p>
          {warmups.length
            ? 'Each flick in a rated clip counts once. Compare similar drills and settings to see how your aim varies.'
            : 'Rate how warmed up you felt when you import a recording, or choose Edit in History to rate an earlier clip.'}
        </p>
        {warmups.map(({ rating, clips, flicks, accuracy }) => (
          <div className="distance" key={rating}>
            <div>
              <span>{rating}/10</span>
              <small>
                {clips} {clips === 1 ? 'clip' : 'clips'} · {flicks} {flicks === 1 ? 'flick' : 'flicks'}
              </small>
              <b>{accuracy}%</b>
            </div>
            <div className="track" aria-hidden>
              <i style={{ width: accuracy + '%' }} />
            </div>
          </div>
        ))}
      </section>
    </>
  )
}

function MapInsights({ rows, choose }: { rows: ProgressRow[]; choose: (s: Session) => void }) {
  const maps = useMemo(() => mapPatterns(rows.map((row) => row.session)), [rows])
  const [selected, pick] = useState('')
  const map = maps.find((m) => m.label === selected) ?? maps[0]
  return (
    <div className="halves mapPatterns">
      <section>
        <div className="cardtitle">
          <h2>Map patterns</h2>
          {map && (
            <Picker
              label="Map patterns"
              options={maps.map((m) => m.label)}
              value={map.label}
              change={pick}
            />
          )}
        </div>
        {!map ? (
          <p>Add a map in History to compare your accuracy on stairs, ramps and other angles.</p>
        ) : (
          <>
            <p>
              {map.clips.length} {map.clips.length === 1 ? 'recording' : 'recordings'} · All dates and
              settings in this mode. Tag terrain and the angle you held or swung in Duels.
            </p>
            <PatternTable label="Terrain" rows={map.terrain} />
            <PatternTable label="Engagement" rows={map.engagement} />
            <details>
              <summary>Open a recording</summary>
              {[...map.clips].reverse().map((s) => (
                <button key={s.id} className="openWeekClip" onClick={() => choose(s)}>
                  <span className="truncate">{s.name}</span>
                  <span>{shortDate(playedAt(s))}</span>
                </button>
              ))}
            </details>
          </>
        )}
      </section>
      {map && (
        <section>
          <h2>Angles and elevation</h2>
          {map.height.length ? (
            <>
              <PatternTable label="Angle" rows={map.angle} />
              <PatternTable label="Aim height" rows={map.height} />
              <p>
                Angles use the starting position of the target. Wide starts 20% of the screen width from
                center. Height measures your crosshair above or below the target in head radii. Only tags
                identify terrain.
              </p>
            </>
          ) : (
            <p>
              This map has no measured starting positions. Analyze another recording to compare higher
              and lower targets.
            </p>
          )}
          <p>
            Comparisons highlight accuracy gaps of ten points or more, with at least five flicks in each
            group.
          </p>
        </section>
      )}
    </div>
  )
}
