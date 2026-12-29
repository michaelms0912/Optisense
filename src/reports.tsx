import { useMemo, useState } from 'react'
import { download } from './backup'
import { timingChecks } from './aimHistory'
import { Picker } from './charts'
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
export const calendarWeeks = (rows: ProgressRow[]) => groupDates(rows, weekStart)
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
    outcomes: { hits, over, under },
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

function periodReport(groups: Map<number, ProgressRow[]>, start: number, priorStart: number) {
  const rows = groups.get(start)
  if (!rows?.length) return
  const current = totals(rows)
  const prior = groups.get(priorStart)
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

export const weekReport = (weeks: Map<number, ProgressRow[]>, start: number) =>
  periodReport(weeks, start, offsetDay(start, -7))

export const monthReport = (months: Map<number, ProgressRow[]>, start: number) =>
  periodReport(months, start, monthStart(start, -1))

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

function Results({ report, mode, period }: { report: Report; mode: string; period: string }) {
  return (
    <table aria-label={period + ' results · ' + mode}>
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
  const [picked, pick] = useState<number>()
  const weeks = useMemo(() => calendarWeeks(rows), [rows])
  const starts = [...weeks.keys()].sort((a, b) => b - a)
  const start = picked !== undefined && weeks.has(picked) ? picked : starts[0]
  const report = useMemo(() => weekReport(weeks, start), [weeks, start])
  const bests = useMemo(() => personalBests(rows, minimum), [rows, minimum])
  if (!report) return null
  return (
    <>
      <Monthly rows={rows} mode={mode} choose={choose} />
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
          <Results report={report} mode={mode} period="Weekly" />
          <p>
            {report.compared
              ? 'Prior covers the previous Monday through Sunday. Accuracy and miss rates change in percentage points.'
              : 'No matching recordings from the previous week.'}{' '}
            Each included flick counts once. The weekly download includes recording names.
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
    </>
  )
}

// Only fixed labels and calculated numbers enter the image. Leave dates, names,
// settings, map/agent tags and all per-recording details out of the file.
export function anonymousReport({ current, readings }: Pick<Report, 'current' | 'readings'>) {
  const n = current.count
  const bars = [
    [current.outcomes.hits, '#bafa62'],
    [current.outcomes.over, '#ff806e'],
    [current.outcomes.under, '#6dc9ec'],
  ] as const
  let x = 60
  const chart = bars
    .map(([value, color]) => {
      const w = (840 * value) / n
      const bar = `<rect x="${x}" y="236" width="${w}" height="10" fill="${color}"/>`
      x += w
      return bar
    })
    .join('')
  const lines = readings
    .slice(2)
    .map(
      (r, i) => `
  <g transform="translate(60 ${365 + i * 57})">
    <text fill="${bars[i]?.[1] ?? '#e1e1e5'}">${r.label}</text>
    <text x="445" text-anchor="end">${r.value}</text>
    <text x="638" text-anchor="end" fill="#c2c2c8">${r.before}</text>
    <text x="840" text-anchor="end" fill="#c2c2c8">${r.change}</text>
    <path d="M0 17H840" stroke="#36363c"/>
  </g>`,
    )
    .join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="765" viewBox="0 0 960 765">
  <title>Optisense · Monthly performance report</title>
  <rect width="960" height="765" fill="#131315"/>
  <g fill="#f6f6f8" font-family="Arial,sans-serif" font-size="24">
    <text x="60" y="72" font-weight="bold">Optisense</text>
    <text x="900" y="72" text-anchor="end" fill="#c2c2c8">Monthly performance</text>
    <text x="56" y="185" font-weight="bold" font-size="84" fill="#bafa62">${current.accurate}%</text>
    <text x="900" y="145" text-anchor="end">First-stop accuracy</text>
    <text x="900" y="185" text-anchor="end" fill="#c2c2c8">${n} ${n === 1 ? 'flick' : 'flicks'} · ${current.clips} ${current.clips === 1 ? 'recording' : 'recordings'}</text>
    ${chart}
    <g transform="translate(60 304)" fill="#a0a0a7" font-size="20">
      <text>Metric</text>
      <text x="445" text-anchor="end">Month</text>
      <text x="638" text-anchor="end">Prior month</text>
      <text x="840" text-anchor="end">Change</text>
    </g>${lines}
    <text x="60" y="722" fill="#a0a0a7" font-size="19">Rates are rounded independently. A dash means the measurement is unavailable.</text>
  </g></svg>`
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
            Warm-up {active.warmup ?? '—'}/10 · {active.minutes ?? '—'} min · Consistency{' '}
            {active.consistency === null ? '—' : active.consistency + '%'}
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
        <Results report={report} mode={mode} period="Monthly" />
        <p>Each included flick counts once. Different drills or settings can change the result.</p>
        <button
          className="smallBtn"
          onClick={() =>
            download('optisense-performance.svg', anonymousReport(report), 'image/svg+xml;charset=utf-8')
          }
        >
          Download anonymous report
        </button>
        <p>
          Share a monthly SVG image with aggregate results only. It omits names, dates, settings and
          footage.
        </p>
      </section>
    </div>
  )
}
