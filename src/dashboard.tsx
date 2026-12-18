import { ArrowRight, Play, Trash2, ChevronRight } from 'lucide-react'
import { Heatmap, Hint, Performance } from './charts'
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
  if (session.reviewOnly)
    return (
      <section className="card notes">
        <h2>Review only</h2>
        <p>{advice.reason}</p>
        <p>Choose a point on the heatmap to review a landing.</p>
      </section>
    )
  const r = advice

  return (
    <section className="card advice">
      <h2>Sensitivity</h2>
      <div className="comparison">
        <div>
          <span>Current</span>
          <strong>{sens(session.sensitivity)}</strong>
        </div>
        <ArrowRight className="muted" size={24} />
        <div>
          <span>{r.adjustment ? 'Try next' : 'Keep current'}</span>
          <strong className="lime">{sens(r.sensitivity)}</strong>
        </div>
        {r.adjustment !== 0 && (
          <b className="change">
            {r.adjustment > 0 ? '+' : ''}
            {r.adjustment}%
          </b>
        )}
      </div>
      <p>{r.reason}</p>
      <div className="confidence">
        <div>
          Confidence{' '}
          <Hint text="This score reflects how much consistent evidence you have across comparable sessions." />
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
  const groups = (['accurate', 'over', 'under'] as const).map((key) => ({
    key,
    count: session.events.filter((e) => e.outcome === key).length,
  }))
  return (
    <>
      <section className="distribution">
        <div className="kpis">
          {groups.map(({ key, count }) => (
            <div className="reading" key={key}>
              <strong style={{ color: colors[key] }}>
                {m[key]}
                <span>%</span>
              </strong>
              <div>
                {key === 'accurate' ? 'Flick accuracy' : key === 'over' ? 'Overflicks' : 'Underflicks'}
                <small>
                  {count} of {m.count}
                </small>
              </div>
            </div>
          ))}
          <div className="reading">
            <strong>{m.smoothness}</strong>
            <div>
              Smoothness<small>out of 100</small>
            </div>
          </div>
        </div>
        <div className="balance" aria-hidden>
          {groups.map(
            ({ key, count }) =>
              count > 0 && <i key={key} style={{ flexGrow: count, background: colors[key] }} />,
          )}
        </div>
      </section>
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
              ['Reaction time', m.reactionMs === null ? '—' : m.reactionMs + ' ms'],
              ['Flick time', m.flickMs + ' ms'],
              ['Tracking accuracy', m.tracking + '%'],
              ['Shakiness', m.jitter + '/100'],
              ['Micro-adjustments', m.corrections + ' / flick'],
              ['Head height error', m.placement + '%'],
              [
                'Left / right accuracy',
                [m.left, m.right].map((x) => (x === null ? '—' : x + '%')).join(' / '),
              ],
            ] as const
          ).map(([title, value]) => (
            <div key={title} className="metric">
              {title}
              <b>{value}</b>
            </div>
          ))}
        </section>
      </div>
      <section className="card notes">
        <h2>{session.reviewOnly ? 'Review' : 'Coaching notes'}</h2>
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
  if (session.reviewOnly)
    return (
      <section className="card notes">
        <h2>Review only</h2>
        <p>{advice.reason}</p>
        <button className="btn" onClick={start}>
          Analyze my own recording
        </button>
      </section>
    )
  const rows = compare(session, history)
  const range = advice.range
  return (
    <>
      <div className="halves">
        <Advice session={session} advice={advice} />
        <section className="card notes">
          <h2>Controlled test</h2>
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
          {session.demo ? ' Sample runs stay separate from your results.' : ''}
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
          {range
            ? 'Best supported ' +
              (range[0] === range[1]
                ? 'setting ' + sens(range[0])
                : 'range ' + range.map(sens).join(' – '))
            : 'Repeat at least two settings including your current one to estimate a range.'}
        </p>
      </section>
      <section className="card notes">
        <h2>{session.reviewOnly ? 'Review' : 'Coaching notes'}</h2>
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
  edit,
  remove,
}: {
  list: Session[]
  choose: (session: Session) => void
  edit: (session: Session) => void
  remove: (session: Session) => void
}) {
  return (
    <section className="card notes">
      <h2>Recordings</h2>
      <p>
        {list[0].demo
          ? 'This sample stays out of your history.'
          : 'Open a recording to review its results.'}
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
                      {s.mode}
                      {!s.reviewOnly && ' · ' + s.dpi + ' DPI'}
                    </small>
                  </td>
                  <td>{shortDate(s.date)}</td>
                  <td>{clock(s.duration)}</td>
                  <td>{s.reviewOnly ? 'Review only' : sens(s.sensitivity)}</td>
                  <td>{m.count}</td>
                  <td>{m.accurate}%</td>
                  <td>{m.score}</td>
                  <td>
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
    </section>
  )
}
