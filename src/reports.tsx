import { useMemo, useState } from 'react'
import { download } from './backup'
import { playedAt, shortDate, sens } from './data'
import type { ProgressRow } from './progress'
import type { Session } from './types'

// Calendar arithmetic in local time keeps Sunday evening in the right week,
// even when the clocks changed or importing a batch on a different day.
function offsetDay(start: number, days: number) {
  const d = new Date(start)
  d.setDate(d.getDate() + days)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}
export function weekStart(time: number) {
  return offsetDay(time, -((new Date(time).getDay() + 6) % 7))
}
const weekLabel = (start: number) => shortDate(start) + ' – ' + shortDate(offsetDay(start, 6))

export function calendarWeeks(rows: ProgressRow[]) {
  const weeks = new Map<number, ProgressRow[]>()
  for (const row of rows) {
    const monday = weekStart(playedAt(row.session))
    const list = weeks.get(monday)
    if (list) list.push(row)
    else weeks.set(monday, [row])
  }
  return weeks
}

// Pool actual events. Averaging rounded percentages gives tiny clips too much weight.
function totals(rows: ProgressRow[]) {
  let count = 0,
    hits = 0,
    over = 0,
    under = 0,
    smoothness = 0,
    measured = 0,
    time = 0
  for (const row of rows)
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
  const percent = (n: number) => Math.round((n * 100) / count)
  return {
    clips: rows.length,
    count,
    accurate: percent(hits),
    over: percent(over),
    under: percent(under),
    time: Math.round(time / count),
    smoothness: measured ? Math.round(smoothness / measured) : null,
  }
}

const metrics = [
  ['clips', 'Recordings', ''],
  ['count', 'Included flicks', ''],
  ['accurate', 'Accuracy', '%'],
  ['over', 'Overflicks', '%'],
  ['under', 'Underflicks', '%'],
  ['time', 'Flick time', ' ms'],
  ['smoothness', 'Smoothness', ''],
] as const

export function weekReport(weeks: ReturnType<typeof calendarWeeks>, start: number) {
  const rows = weeks.get(start)
  if (!rows?.length) return
  const current = totals(rows)
  const prior = weeks.get(offsetDay(start, -7))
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
  return { rows, start, readings, compared: !!previous }
}

type Report = NonNullable<ReturnType<typeof weekReport>>

export function reportText(report: Report, mode: string) {
  return [
    'Optisense · Weekly report',
    weekLabel(report.start) + ' · ' + mode,
    '',
    'Metric\tSelected week\tPrevious week\tChange',
    ...report.readings.map((r) => [r.label, r.value, r.before, r.change].join('\t')),
    ...(report.compared ? [] : ['No recordings in this mode for the previous week.']),
    '',
    'Recorded\tRecording\tMode\tSensitivity\tDPI\tFlicks\tAccuracy\tScore',
    ...report.rows.map(({ session: s, count, values }) =>
      [
        shortDate(playedAt(s)),
        s.name.replace(/[\r\n\t]/g, ' ').replace(/^(?=\s*[=+@-])/, "'"),
        s.mode,
        sens(s.sensitivity),
        s.dpi,
        count,
        values.accurate + '%',
        values.score,
      ].join('\t'),
    ),
    '',
    'Each included flick counts once. Smoothness uses measured paths only.',
  ].join('\n')
}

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
  const [picked, pick] = useState<number>()
  const weeks = useMemo(() => calendarWeeks(rows), [rows])
  const starts = [...weeks.keys()].sort((a, b) => b - a)
  const start = picked !== undefined && weeks.has(picked) ? picked : starts[0]
  const report = useMemo(() => weekReport(weeks, start), [weeks, start])
  const bests = useMemo(() => personalBests(rows, minimum), [rows, minimum])
  if (!report) return null
  return (
    <div className="halves reports">
      <section aria-labelledby="weekly-heading">
        <div className="cardtitle">
          <h2 id="weekly-heading">Weekly report</h2>
          <button
            className="smallBtn"
            onClick={() => {
              const date = new Date(start)
              const pad = (n: number) => String(n).padStart(2, '0')
              const stamp =
                date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate())
              download(
                'optisense-week-' + stamp + '.txt',
                reportText(report, mode),
                'text/plain;charset=utf-8',
              )
            }}
          >
            Download report
          </button>
        </div>
        <select aria-label="Report week" value={start} onChange={(e) => pick(Number(e.target.value))}>
          {starts.map((time) => (
            <option key={time} value={time}>
              {weekLabel(time)}
            </option>
          ))}
        </select>
        <table aria-label={'Weekly results · ' + mode}>
          <thead>
            <tr>
              <th>{mode}</th>
              <th>Selected</th>
              <th>Prior</th>
              <th>Change</th>
            </tr>
          </thead>
          <tbody>
            {report.readings.map((r) => (
              <tr key={r.label}>
                <th scope="row">{r.label}</th>
                <td>{r.value}</td>
                <td>{r.before}</td>
                <td>{r.change}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>
          {report.compared
            ? 'Prior covers the previous Monday through Sunday. Accuracy and miss rates change in percentage points.'
            : 'No matching recordings from the previous week.'}{' '}
          Each included flick counts once.
        </p>
        <details>
          <summary>Recordings in selected week ({report.rows.length})</summary>
          {report.rows.map(({ session: s, values }) => (
            <button className="openWeekClip" key={s.id} onClick={() => choose(s)}>
              <span className="truncate">{s.name}</span>
              <span>{values.accurate}%</span>
            </button>
          ))}
        </details>
      </section>
      <section aria-labelledby="best-heading">
        <h2 id="best-heading">Personal bests</h2>
        <p>
          {mode} · All weeks. Recordings need {minimum} included flicks for accuracy and {minimum}{' '}
          measured paths for smoothness and score.
        </p>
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
        {!bests.length && <p>Your first qualifying recording will set your baseline.</p>}
      </section>
    </div>
  )
}
