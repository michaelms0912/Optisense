import {
  ArrowRight,
  ArrowUpRight,
  ArrowDownRight,
  Crosshair,
  ScanLine,
  MoveRight,
  MoveLeft,
  Target,
  Sparkles,
  Activity,
  Waves,
  Timer,
  Zap,
  Gauge,
  MoveVertical,
  Ratio,
  MousePointer2,
  Repeat2,
  Play,
  Trash2,
  ChevronRight,
  Info,
} from 'lucide-react'
import { Heatmap, Hint, Performance, Spark } from './charts'
import { clock, colors, sens, shortDate } from './data'
import { compare, summarize, type Recommendation } from './optimizer'
import type { AimEvent, Session } from './types'

export function Advice({
  session,
  advice,
  open,
}: {
  session: Session
  advice: Recommendation
  open?: () => void
}) {
  const r = advice
  const Change = r.adjustment > 0 ? ArrowUpRight : ArrowDownRight
  return (
    <section className="card advice">
      <svg className="ripple" viewBox="0 0 260 160" aria-hidden>
        {Array.from({ length: 22 }, (_, i) => (
          <path
            key={i}
            fill="none"
            stroke="currentColor"
            strokeWidth=".8"
            d={`M 0 ${12 + i * 4} C 124 ${-87 + i * 5} 112 ${125 + i * 4} 296 ${-92 + i * 6}`}
          />
        ))}
      </svg>
      <h2>
        <Sparkles size={21} className="lime" /> Sensitivity coach
      </h2>
      <div className="comparison">
        <div>
          <span>Current</span>
          <strong>{sens(session.sensitivity)}</strong>
        </div>
        <ArrowRight className="muted" size={24} />
        <div>
          <span>{r.adjustment ? 'Recommended' : 'Hold steady'}</span>
          <strong className="lime">{sens(r.sensitivity)}</strong>
        </div>
        {r.adjustment !== 0 && (
          <b className="change">
            <Change size={16} />
            {r.adjustment > 0 ? '+' : ''}
            {r.adjustment}%
          </b>
        )}
      </div>
      <p>{r.reason}</p>
      <div className="confidence">
        <div>
          Confidence{' '}
          <Hint text="Evidence score based on sample size, repeated tests and consistency. This is not a probability." />
          <b>{r.confidence}%</b>
        </div>
        <div className="track">
          <i style={{ width: r.confidence + '%' }} />
        </div>
      </div>
      {open && (
        <button className="btn coachBtn" onClick={open}>
          Open optimizer <ArrowRight size={16} />
        </button>
      )}
    </section>
  )
}

export function Overview({
  session,
  advice,
  open,
  replay,
}: {
  session: Session
  advice: Recommendation
  open: () => void
  replay: (e: AimEvent) => void
}) {
  const m = summarize(session.events)
  const n = Math.min(28, Math.floor(m.count / 4))
  const groups = Array.from({ length: n }, (_, i) =>
    summarize(session.events.slice(Math.floor((i * m.count) / n), Math.floor(((i + 1) * m.count) / n))),
  )
  return (
    <>
      <div className="kpis">
        {(
          [
            ['accurate', 'Flick accuracy', Target, colors.accurate, '%'],
            ['over', 'Overflicks', MoveRight, colors.over, '%'],
            ['under', 'Underflicks', MoveLeft, colors.under, '%'],
            ['smoothness', 'Smoothness', Waves, '#57d6db', '/100'],
          ] as const
        ).map(([key, title, Icon, color, unit]) => (
          <section className="card kpi" key={key}>
            <div className="kpiLabel">
              <Icon color={color} size={19} />
              {title}
            </div>
            <div className="kpiValue">
              {m[key]}
              <span className={key === 'smoothness' ? 'unit' : ''}>{unit}</span>
            </div>
            <Spark data={groups.map((g) => g[key])} color={color} id={'s' + key} />
          </section>
        ))}
      </div>
      <div className="pair">
        <Heatmap session={session} replay={replay} />
        <Advice session={session} advice={advice} open={open} />
      </div>
      <div className="pair">
        <Performance session={session} />
        <section className="card metrics">
          <h2>
            Aim breakdown{' '}
            <Hint text="Estimated from the motion of outlined targets relative to the screen center. See Guide for definitions." />
          </h2>
          {(
            [
              [Zap, 'Reaction time', m.reactionMs === null ? '—' : m.reactionMs + ' ms'],
              [Timer, 'Flick time', m.flickMs + ' ms'],
              [Crosshair, 'Tracking accuracy', m.tracking + '%'],
              [Activity, 'Shakiness', m.jitter + '/100'],
              [MousePointer2, 'Micro-adjustments', m.corrections + ' / flick'],
              [MoveVertical, 'Head height error', m.placement + '%'],
              [
                Ratio,
                'Left / right accuracy',
                [m.left, m.right].map((x) => (x === null ? '—' : x + '%')).join(' / '),
              ],
            ] as const
          ).map(([Icon, title, value]) => (
            <div key={title} className="metric">
              <Icon size={16} />
              {title}
              <b>{value}</b>
            </div>
          ))}
        </section>
      </div>
      <section className="card notes">
        <h2>
          <ScanLine size={19} /> Coaching notes
        </h2>
        {advice.coaching.map((tip) => (
          <p key={tip}>{tip}</p>
        ))}
        <button
          className="link"
          onClick={() =>
            replay(session.events.find((e) => e.outcome !== 'accurate') ?? session.events[0])
          }
        >
          <Play size={15} /> Review flicks
        </button>
      </section>
    </>
  )
}

export function Optimizer({
  session,
  advice,
  history,
  start,
}: {
  session: Session
  advice: Recommendation
  history: Session[]
  start: () => void
}) {
  const rows = compare(session, history)
  const range = advice.range
  return (
    <>
      <div className="halves">
        <Advice session={session} advice={advice} />
        <section className="card notes">
          <h2>
            <Repeat2 size={20} className="lime" /> Controlled test
          </h2>
          <p>
            Alternate between {sens(session.sensitivity)} and{' '}
            {advice.adjustment ? sens(advice.sensitivity) : 'a nearby setting'} using the same drill and
            setup. Enter each value in your game manually.
          </p>
          <p>
            Record two sessions of 20 or more flicks per setting. Rest between runs and keep target
            distance, weapon and movement consistent.
          </p>
          <button className="btn" onClick={start}>
            Analyze a test run <ArrowRight size={16} />
          </button>
        </section>
      </div>
      <section className="card notes">
        <h2>Test results</h2>
        <p>
          Matching {session.mode} sessions at {session.dpi} DPI, {session.width} × {session.height},{' '}
          {session.polling} Hz, {session.color} outlines and {session.quality} analysis.
          {session.demo ? ' These examples are separate from your results.' : ''}
        </p>
        <div className="scroll">
          <table>
            <thead>
              <tr>
                {[
                  'Sensitivity',
                  'Sessions',
                  'Flicks',
                  'Accuracy',
                  'Flick time',
                  'Smoothness',
                  'Score',
                  'Evidence',
                ].map((t) => (
                  <th key={t}>{t}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.sensitivity}>
                  <td>{sens(row.sensitivity)}</td>
                  <td>{row.sessions}</td>
                  <td>{row.count}</td>
                  <td>{row.accurate}%</td>
                  <td>{row.flickMs} ms</td>
                  <td>{row.smoothness}</td>
                  <td className="lime">{row.score}</td>
                  <td>{row.qualified ? 'Repeated' : 'Collecting'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="info">
          <Info size={16} />
          {range
            ? 'Best supported ' +
              (range[0] === range[1]
                ? 'setting ' + sens(range[0])
                : 'range ' + range.map(sens).join(' – '))
            : 'Repeat at least two settings including your current one to estimate a range.'}
        </p>
      </section>
      <section className="card notes">
        <h2>
          <Gauge size={19} /> Coaching notes
        </h2>
        {advice.coaching.map((t) => (
          <p key={t}>{t}</p>
        ))}
      </section>
    </>
  )
}

export function History({
  list,
  choose,
  remove,
}: {
  list: Session[]
  choose: (session: Session) => void
  remove: (session: Session) => void
}) {
  return (
    <section className="card notes">
      <h2>Session history</h2>
      <p>
        {list[0].demo
          ? 'Showing illustrative sessions. Import a recording to start your own history.'
          : 'Select a session to see its dashboard. Recordings stay on your device and can be reselected for replay.'}
      </p>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              {[
                'Recording',
                'Analyzed',
                'Duration',
                'Sensitivity',
                'Flicks',
                'Accuracy',
                'Score',
                '',
              ].map((t) => (
                <th key={t}>{t}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {list.map((s) => {
              const m = summarize(s.events)
              return (
                <tr key={s.id}>
                  <td>
                    <button className="link" onClick={() => choose(s)}>
                      <span className="truncate">{s.name}</span>
                      <ChevronRight size={15} />
                    </button>
                    <small>
                      {s.mode} · {s.dpi} DPI
                    </small>
                  </td>
                  <td>{shortDate(s.date)}</td>
                  <td>{clock(s.duration)}</td>
                  <td>{sens(s.sensitivity)}</td>
                  <td>{m.count}</td>
                  <td>{m.accurate}%</td>
                  <td>{m.score}</td>
                  <td>
                    {!s.demo && (
                      <button className="icon" onClick={() => remove(s)} aria-label={'Delete ' + s.name}>
                        <Trash2 size={17} />
                      </button>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </section>
  )
}
