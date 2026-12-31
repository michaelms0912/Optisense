import { useMemo, useState } from 'react'
import { timingChecks } from './aimHistory'
import { Picker } from './charts'
import { playedAt, shortDate, sens } from './data'
import type { ProgressRow } from './progress'
import type { Session } from './types'

// Use local dates to keep recordings on the right day across daylight saving changes.
function offsetDay(start: number, days: number) {
  const d = new Date(start)
  d.setDate(d.getDate() + days)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}
function groupDates(rows: ProgressRow[], period: (time: number) => number) {
  const groups = new Map<number, ProgressRow[]>()
  for (const row of rows) {
    const start = period(playedAt(row.session))
    const list = groups.get(start)
    if (list) list.push(row)
    else groups.set(start, [row])
  }
  return groups
}
export function monthStart(time: number, offset = 0) {
  const d = new Date(time)
  d.setMonth(d.getMonth() + offset, 1)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}
export const calendarMonths = (rows: ProgressRow[]) => groupDates(rows, monthStart)
const monthLabel = (time: number) =>
  new Date(time).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })

// Pool actual events. Averaging rounded percentages gives tiny clips too much weight.
function totals(rows: ProgressRow[]) {
  let count = 0,
    hits = 0,
    over = 0,
    under = 0,
    smoothness = 0,
    measured = 0,
    time = 0,
    timed = 0,
    consistent = 0
  for (const row of rows) {
    for (const check of timingChecks(row.session)) {
      timed++
      if (check.consistent) consistent++
    }
    for (const event of row.session.events) {
      count++
      if (event.outcome === 'accurate') hits++
      else if (event.outcome === 'over') over++
      else under++
      time += event.flickMs
      if (event.smoothness !== null) {
        measured++
        smoothness += event.smoothness
      }
    }
  }
  const percent = (n: number) => Math.round((n * 100) / count)
  return {
    clips: rows.length,
    count,
    accurate: percent(hits),
    over: percent(over),
    under: percent(under),
    flickMs: Math.round(time / count),
    consistency: timed ? Math.round((100 * consistent) / timed) : null,
    timed,
    smoothness: measured ? Math.round(smoothness / measured) : null,
  }
}

const metrics = [
  ['clips', 'Recordings', ''],
  ['count', 'Included flicks', ''],
  ['accurate', 'Accuracy', '%'],
  ['over', 'Overflicks', '%'],
  ['under', 'Underflicks', '%'],
  ['flickMs', 'Flick time', ' ms'],
  ['smoothness', 'Smoothness', ''],
  ['consistency', 'Timing consistency', '%'],
] as const

export function monthReport(groups: Map<number, ProgressRow[]>, start: number) {
  const rows = groups.get(start)
  if (!rows?.length) return
  const current = totals(rows)
  const prior = groups.get(monthStart(start, -1))
  const previous = prior && totals(prior)
  const readings = metrics.map(([key, label, unit]) => {
    const now = current[key]
    const then = previous?.[key] ?? null
    const delta = now === null || then === null ? null : now - then
    return {
      label,
      value: now === null ? '—' : now + unit,
      before: then === null ? '—' : then + unit,
      change: delta === null ? '—' : (delta > 0 ? '+' : '') + delta + (unit === '%' ? ' pt' : unit),
    }
  })
  return { rows, start, readings, current, previous, compared: !!previous }
}

type Report = NonNullable<ReturnType<typeof monthReport>>

const records = [
  ['accurate', 'Accuracy', '%'],
  ['smoothness', 'Smoothness', ''],
  ['score', 'Score', ''],
] as const

export function personalBests(rows: ProgressRow[], minimum: number) {
  return records.flatMap(([key, label, unit]) => {
    let best: ProgressRow | undefined
    for (const row of rows) {
      // Scores include path control, so require a full sample for those too.
      if ((key === 'accurate' ? row.count : row.measured) < minimum) continue
      const value = row.values[key]
      if (value === null) continue
      const high = best?.values[key] ?? -1
      if (value > high || (value === high && best && row.count > best.count)) best = row
    }
    return best ? [{ label, value: best.values[key] + unit, row: best }] : []
  })
}

function Results({ report, mode }: { report: Report; mode: string }) {
  return (
    <table aria-label={'Monthly results · ' + mode}>
      <thead>
        <tr>
          <th>{mode}</th>
          <th>Selected</th>
          {report.compared && (
            <>
              <th>Prior</th>
              <th>Change</th>
            </>
          )}
        </tr>
      </thead>
      <tbody>
        {report.readings.map((r) => (
          <tr key={r.label}>
            <th scope="row">{r.label}</th>
            <td>{r.value}</td>
            {report.compared && (
              <>
                <td>{r.before}</td>
                <td>{r.change}</td>
              </>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export function Reports({
  rows,
  mode,
  choose,
  minimum,
}: {
  rows: ProgressRow[]
  mode: string
  choose: (s: Session) => void
  minimum: number
}) {
  const bests = useMemo(() => personalBests(rows, minimum), [rows, minimum])
  return (
    <>
      {bests.length > 0 && (
        <section className="reports personalBests" aria-labelledby="best-heading">
          <h2 id="best-heading">Personal bests</h2>
          <p>
            {mode} · Recordings need {minimum} included flicks for accuracy and {minimum} measured paths
            for smoothness and score.
          </p>
          <div>
            {bests.map(({ label, value, row: { session: s, count } }) => (
              <button className="recordLine" key={label} onClick={() => choose(s)}>
                <strong>{value}</strong>
                <span>
                  {label}
                  <span className="truncate">{s.name}</span>
                  <small>
                    {shortDate(playedAt(s))} · {count} flicks · {sens(s.sensitivity)} sens
                  </small>
                </span>
              </button>
            ))}
          </div>
        </section>
      )}
      {rows.length > 1 && <Monthly rows={rows} mode={mode} choose={choose} />}
    </>
  )
}

export function calendarDays(rows: ProgressRow[]) {
  const days = groupDates(rows, (t) => offsetDay(t, 0))
  return [...days]
    .sort(([a], [b]) => a - b)
    .map(([time, runs]) => {
      const average = (field: 'warmup' | 'warmupMinutes') => {
        const values = runs.flatMap((r) => r.session[field] ?? [])
        return values.length
          ? Number((values.reduce((sum, x) => sum + x, 0) / values.length).toFixed(1))
          : null
      }
      return {
        time,
        runs,
        ...totals(runs),
        warmup: average('warmup'),
        minutes: average('warmupMinutes'),
      }
    })
}

function trend({ current, previous }: Report) {
  if (!previous) return 'No matching recordings from the prior calendar month.'
  const change = current.accurate - previous.accurate
  const movement = current.flickMs - previous.flickMs
  const rate = !change
    ? 'Accuracy held steady'
    : 'Accuracy ' +
      (change > 0 ? 'rose ' : 'fell ') +
      Math.abs(change) +
      (Math.abs(change) === 1 ? ' point' : ' points')
  const speed = !movement
    ? 'Average flick time stayed the same.'
    : 'Flicks averaged ' + Math.abs(movement) + (movement > 0 ? ' ms slower.' : ' ms faster.')
  return rate + ' compared with the prior month. ' + speed
}

function Monthly({
  rows,
  mode,
  choose,
}: {
  rows: ProgressRow[]
  mode: string
  choose: (s: Session) => void
}) {
  const [month, setMonth] = useState<number>()
  const [day, setDay] = useState<number>()
  const [metric, setMetric] = useState('Accuracy')
  const months = useMemo(() => calendarMonths(rows), [rows])
  const starts = [...months.keys()].sort((a, b) => b - a)
  const start = month !== undefined && months.has(month) ? month : starts[0]
  const report = useMemo(() => monthReport(months, start), [months, start])
  const days = useMemo(() => calendarDays(report?.rows ?? []), [report])
  const active = days.find((d) => d.time === day) ?? days.at(-1)
  if (!report || !active) return null
  const count = new Date(offsetDay(monthStart(start, 1), -1)).getDate()
  const pad = (new Date(start).getDay() + 6) % 7
  return (
    <div className="halves reports monthly">
      <section aria-label="Aim consistency calendar">
        <h2>Aim consistency calendar</h2>
        <div className="cardtitle">
          {starts.length > 1 ? (
            <select
              aria-label="Report month"
              value={start}
              onChange={(e) => {
                setDay(undefined)
                setMonth(Number(e.target.value))
              }}
            >
              {starts.map((t) => (
                <option value={t} key={t}>
                  {monthLabel(t)}
                </option>
              ))}
            </select>
          ) : (
            <span>{monthLabel(start)}</span>
          )}
          <Picker
            label="Calendar metric"
            options={['Accuracy', 'Consistency', 'Warm-up rating']}
            value={metric}
            change={setMetric}
          />
        </div>
        <div className="aimCalendar">
          {['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((label) => (
            <span key={label}>{label}</span>
          ))}
          {Array.from({ length: pad }, (_, i) => (
            <span key={'pad' + i} />
          ))}
          {Array.from({ length: count }, (_, i) => {
            const t = offsetDay(start, i)
            const date = days.find((d) => d.time === t)
            if (!date)
              return (
                <span className="emptyDay" key={t}>
                  {i + 1}
                </span>
              )
            const rating = metric === 'Warm-up rating'
            const value = rating ? date.warmup : metric === 'Accuracy' ? date.accurate : date.consistency
            const level = value === null ? 0 : rating ? value * 10 : value
            const display = value === null ? '—' : value + (rating ? '' : '%')
            return (
              <button
                key={t}
                aria-pressed={date === active}
                style={{
                  background: 'color-mix(in srgb, var(--lime) ' + (6 + level * 0.32) + '%, var(--card))',
                }}
                aria-label={
                  shortDate(t) + ', ' + metric + ' ' + (value === null ? 'unavailable' : display)
                }
                onClick={() => setDay(t)}
              >
                {i + 1}
                <b>{display}</b>
              </button>
            )
          })}
        </div>
        <div aria-live="polite">
          <p>
            <strong>{shortDate(active.time)}</strong> · {active.count}{' '}
            {active.count === 1 ? 'flick' : 'flicks'} · {active.accurate}% accuracy
            <br />
            {[
              active.warmup !== null && 'Warm-up ' + active.warmup + '/10',
              active.minutes !== null && active.minutes + ' min',
              active.consistency !== null && 'Consistency ' + active.consistency + '%',
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          {active.runs.map(({ session, values }) => (
            <button key={session.id} className="openWeekClip" onClick={() => choose(session)}>
              <span className="truncate">{session.name}</span>
              <span>{values.accurate}%</span>
            </button>
          ))}
        </div>
        <details>
          <summary>How to read the calendar</summary>
          <p>
            Select a day to open its recordings. Brighter cells show higher values. A dash means no
            measurement. Warm-up averages use only recordings with that detail.
          </p>
          <p>
            Consistency shows how often flick time was within 20% of the median for the same distance
            group. Each group needs five measured starts per recording. {active.timed} flicks qualified
            on this day.
          </p>
        </details>
      </section>
      <section>
        <h2>Monthly improvement</h2>
        <p>
          {monthLabel(start)} · {days.length} {days.length === 1 ? 'active day' : 'active days'}.{' '}
          {trend(report)}
        </p>
        <Results report={report} mode={mode} />
        <p>Each included flick counts once. Different drills or settings can change the result.</p>
      </section>
    </div>
  )
}
