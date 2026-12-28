import { Curve, Readiness } from './insights'
import { Fragment, useState } from 'react'
import {
  AimProfile,
  FatigueTimeline,
  WarmupOptimizer,
  OptimizerSettings,
  LockNotice,
  useAnalysis,
} from './analysis'
import { LayoutEditor, visibleWidgets, type Lock } from './dashboardLayout'
import {
  ArrowRight,
  Check,
  Download,
  FileSpreadsheet,
  Play,
  Trash2,
  ChevronRight,
  Upload,
} from 'lucide-react'
import { Heatmap, Hint, Performance } from './charts'
import { clock, colors, playedAt, reach, sens, shortDate } from './data'
import { byDistance } from './fixes'
import { reactions } from './duelLogic'
import { summarize, type Comparison, type Priority, type Recommendation } from './optimizer'
import { RUN_FLICKS, startTrial, trackTrial, trialResult } from './trial'
import type { AimEvent, Session, Trial } from './types'

export function Advice({
  session,
  advice,
  open,
  lock,
  current,
  priority,
}: {
  session: Session
  advice: Recommendation
  current?: Comparison
  lock?: Lock
  priority?: Priority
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
      <h2>
        Sensitivity {priority && priority !== 'Balanced' && <small className="badge">{priority}</small>}
      </h2>
      <div className="comparison">
        <div>
          <span>Current</span>
          <strong>{sens(session.sensitivity)}</strong>
          <small>{reach(session)}</small>
        </div>
        <ArrowRight className="muted" size={24} />
        <div>
          <span>{lock ? 'Locked' : r.adjustment ? 'Try next' : 'Keep current'}</span>
          <strong className="lime">{sens(r.sensitivity)}</strong>
          <small>{reach(lock ?? { ...session, sensitivity: r.sensitivity })}</small>
        </div>
        {r.adjustment !== 0 && (
          <b className="change">
            {r.adjustment > 0 ? '+' : ''}
            {r.adjustment}%
          </b>
        )}
      </div>
      <p>{r.reason}</p>
      {!lock && (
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
      )}
      {current && !session.demo && (
        <div className="stability">
          <div>
            Stability score
            <Hint text="100 minus twice the standard deviation of your run scores at this setting. A high score means repeatable results, even if accuracy is low. Requires two runs of at least 15 flicks each and 40 flicks total." />
            <b>{current.stability === null ? 'Collecting' : current.stability + '/100'}</b>
          </div>
          <small>
            {current.qualified
              ? `${current.fullRuns} matching runs · ${current.fullFlicks} flicks at ${sens(current.sensitivity)}`
              : `${current.fullRuns} qualifying ${current.fullRuns === 1 ? 'run' : 'runs'} · Need two with 15+ flicks each and 40 total.`}
          </small>
        </div>
      )}
      {open && (
        <button className="btn coachBtn" onClick={open}>
          Open optimizer <ArrowRight size={16} />
        </button>
      )}
    </section>
  )
}

/** Show whether accuracy drops for far targets. */
function Distances({ session }: { session: Session }) {
  const { groups, unknown } = byDistance(session)
  return (
    <section className="card notes distances">
      <h2>
        Accuracy by distance{' '}
        <Hint text="How far the target was from your crosshair when the flick started, as a share of screen width." />
      </h2>
      {groups.map(({ label, hint, events }) => {
        const { accurate, over, under } = summarize(events)
        return (
          <div className="distance" key={label}>
            <div>
              {label} <small>{hint}</small>
              <b>{events.length ? accurate + '%' : '—'}</b>
            </div>
            <div className="track">
              <i style={{ width: (events.length ? accurate : 0) + '%' }} />
            </div>
            <small>
              {events.length
                ? `${events.length} ${events.length === 1 ? 'flick' : 'flicks'} · ${over}% over · ${under}% under`
                : 'No flicks'}
            </small>
          </div>
        )
      })}
      {unknown > 0 && (
        <p>
          {unknown} {unknown === 1 ? 'flick has' : 'flicks have'} no recorded start. Analyze an older
          recording again to include them.
        </p>
      )}
    </section>
  )
}

export function Overview({
  session,
  advice,
  open,
  duels,
  replay,
  history = [],
  uid,
}: {
  session: Session
  advice: Recommendation
  history?: Session[]
  uid?: string
  open: () => void
  duels: () => void
  replay: (e: AimEvent) => void
}) {
  const { dashboard, priority, lock, current, suggestion } = useAnalysis({
    session,
    history,
    advice,
    uid,
  })
  const m = summarize(session.events)
  const reaction = reactions([...session.events, ...(session.encounters ?? [])])
  const groups = (['accurate', 'over', 'under'] as const).map((key) => ({
    key,
    count: session.events.filter((e) => e.outcome === key).length,
  }))
  const cards = {
    readings: (
      <section className="distribution sessionReadings" aria-label="Flick results">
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
            <strong>{m.measured ? m.smoothness : '—'}</strong>
            <div>
              Smoothness<small>{m.measured ? 'out of 100' : 'No path data'}</small>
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
    ),
    heatmap: <Heatmap session={session} replay={replay} />,
    advice: (
      <Advice
        session={session}
        advice={suggestion}
        open={open}
        current={current}
        priority={priority}
        lock={lock}
      />
    ),
    trend: <Performance session={session} />,
    metrics: (
      <section className="card metrics">
        <h2>
          Aim breakdown{' '}
          <Hint text="Estimated from the motion of outlined targets relative to the screen center. See Guide for definitions." />
        </h2>
        {(
          [
            [
              'Reaction · median / p90',
              reaction.median === null || reaction.p90 === null
                ? '—'
                : Math.round(reaction.median) + ' / ' + Math.round(reaction.p90) + ' ms',
            ],
            ['Flick time', m.flickMs + ' ms'],
            ['Tracking accuracy', m.measured ? m.tracking + '%' : '—'],
            ['Shakiness', m.measured ? m.jitter + '/100' : '—'],
            ['Micro-adjustments', m.measured ? m.corrections + ' / flick' : '—'],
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
        <button className="link" onClick={duels}>
          Review duels <ArrowRight size={15} />
        </button>
      </section>
    ),
    distances: <Distances session={session} />,
    coaching: (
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
    ),
    profile: <AimProfile session={session} history={history} />,
    fatigue: <FatigueTimeline session={session} replay={replay} />,
    warmup: <WarmupOptimizer session={session} history={history} />,
  }
  const { prefs } = dashboard
  const keys = visibleWidgets(prefs, session.reviewOnly).filter((key) => !prefs.hidden.includes(key))
  const rows = []
  // Keep the readings full width wherever the player puts them.
  for (let i = 0; i < keys.length; i++) {
    const first = keys[i]
    if (first === 'readings') {
      rows.push(<Fragment key={first}>{cards.readings}</Fragment>)
      continue
    }
    const second = keys[i + 1] === 'readings' ? undefined : keys[i + 1]
    rows.push(
      <div className="pair overviewRow" key={first}>
        {cards[first]}
        {second && cards[second]}
      </div>,
    )
    if (second) i++
  }
  return (
    <>
      <LayoutEditor dashboard={dashboard} score={m.score} reviewOnly={session.reviewOnly} />
      {!keys.includes('readings') && <section className="sessionReadings" hidden />}
      {rows}
    </>
  )
}

/** Walk through a fair comparison of two settings, one recording at a time. */
function GuidedTest({
  session,
  advice,
  history,
  trial,
  setTrial,
  start,
  priority,
}: {
  priority: Priority
  session: Session
  advice: Recommendation
  history: Session[]
  trial?: Trial
  setTrial: (trial?: Trial) => void
  start: () => void
}) {
  const [second, setSecond] = useState(() => {
    const suggested = sens(advice.adjustment ? advice.sensitivity : session.sensitivity * 0.95)
    const current = Number(sens(session.sensitivity))
    if (Number(suggested) !== current) return suggested
    return sens(current > 0.001 ? current - 0.001 : 0.002)
  })
  const [problem, setProblem] = useState('')
  if (!trial || session.demo)
    return (
      <section className="card notes guided">
        <h2>Guided test</h2>
        <p>
          Compare {sens(session.sensitivity)} with one other setting over four recordings. Optisense
          tells you what to play next and tracks which runs are done. You change the value in your game
          yourself.
        </p>
        {!session.demo && (
          <p>
            {advice.adjustment
              ? 'Confirm the suggested value by alternating settings. Each run needs at least 20 included flicks.'
              : 'The second value is an editable example. Use the same drill and include 20 flicks per run.'}
          </p>
        )}
        {session.demo ? (
          <p>Analyze your own recording to start a test.</p>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              const value = Number(Number(second).toFixed(3))
              if (!(value >= 0.001 && value <= 10)) return setProblem('Enter a sensitivity up to 10.')
              if (value === Number(session.sensitivity.toFixed(3)))
                return setProblem('Choose a setting that differs from your current one.')
              setProblem('')
              setTrial(startTrial(session, value))
            }}
          >
            <label>
              Compare with
              <input
                name="second"
                type="number"
                step="0.001"
                min="0.001"
                max="10"
                required
                value={second}
                onChange={(e) => setSecond(e.target.value)}
              />
            </label>
            <button className="btn">Start test</button>
            {problem && <p role="alert">{problem}</p>}
          </form>
        )}
      </section>
    )
  const { steps, next, short } = trackTrial(trial, history)
  const result = trialResult(steps, priority)
  const { settings } = trial
  return (
    <section className="card notes guided">
      <h2>
        Guided test{' '}
        <small>{next === undefined ? 'Finished' : `Run ${next + 1} of ${steps.length}`}</small>
      </h2>
      <p>
        {next === undefined
          ? 'All four runs are in.'
          : `Play at ${sens(steps[next].sensitivity)}, then analyze the recording. Use the same drill each time, record at least ${RUN_FLICKS} flicks and rest between runs.`}
      </p>
      <ol>
        {steps.map((step, i) => (
          <li key={i} aria-current={i === next ? 'step' : undefined}>
            <span>{step.session ? <Check size={14} aria-label="Done" /> : i + 1}</span>
            <b>{sens(step.sensitivity)}</b>
            <small className="truncate">
              {step.session
                ? `${step.session.events.length} flicks · ${summarize(step.session.events).accurate}% accurate`
                : i === next
                  ? 'Up next'
                  : 'Waiting'}
            </small>
          </li>
        ))}
      </ol>
      <p>
        {settings.mode} at {settings.dpi} DPI, {settings.width} × {settings.height}, {settings.polling}{' '}
        Hz, {settings.color} outlines, {settings.quality} analysis. Record new runs in the order shown
        with these settings.
      </p>
      {next !== undefined && short.length > 0 && (
        <p role="status">
          {short.length === 1 ? '1 matching run has' : short.length + ' matching runs have'} fewer than{' '}
          {RUN_FLICKS} flicks and cannot count.
        </p>
      )}
      {result && (
        <p className="result">
          {result.adjustment ? (
            <>
              <b>{sens(result.sensitivity)} did better.</b>{' '}
            </>
          ) : (
            <>
              <b>Keep {sens(trial.first)}.</b>{' '}
            </>
          )}
          {result.reason}
        </p>
      )}
      <div className="actions">
        <button className="smallBtn" onClick={() => setTrial(undefined)}>
          {next === undefined ? 'Start another test' : 'End test'}
        </button>
        {next !== undefined && (
          <button className="btn primary" onClick={start}>
            Analyze run {next + 1} <ArrowRight size={16} />
          </button>
        )}
      </div>
    </section>
  )
}

export function Optimizer({
  session,
  advice,
  history,
  trial,
  setTrial,
  start,
  startRun,
  uid,
}: {
  uid?: string
  session: Session
  advice: Recommendation
  history: Session[]
  trial?: Trial
  setTrial: (trial?: Trial) => void
  start: () => void
  startRun: () => void
}) {
  const analysis = useAnalysis({ session, history, advice, uid })
  const { rows, priority, lock, current, suggestion } = analysis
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
  const range = suggestion.range
  return (
    <>
      <OptimizerSettings analysis={analysis} session={session} />
      <div className="halves">
        <Advice session={session} advice={suggestion} lock={lock} current={current} />
        {lock ? (
          <LockNotice lock={lock} trial={!!trial} />
        ) : (
          <GuidedTest
            key={session.id + priority}
            priority={priority}
            session={session}
            advice={suggestion}
            history={history}
            trial={trial}
            setTrial={setTrial}
            start={startRun}
          />
        )}
      </div>
      <Curve session={session} history={history} rows={rows} range={range} />
      <div className="halves analysisRow">
        <AimProfile session={session} history={history} />
        <FatigueTimeline session={session} />
      </div>
      <WarmupOptimizer session={session} history={history} />
      <Readiness session={session} history={history} />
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
                  'Stability',
                  'Evidence',
                ].map((t) => (
                  <th key={t}>{t}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.sensitivity}>
                  <td>
                    {sens(row.sensitivity)}
                    <small>{reach({ dpi: session.dpi, sensitivity: row.sensitivity })}</small>
                  </td>
                  <td>{row.sessions}</td>
                  <td>{row.count}</td>
                  <td>{row.accurate}%</td>
                  <td>{row.flickMs} ms</td>
                  <td>{row.smoothness ?? '—'}</td>
                  <td className="lime">{row.score}</td>
                  <td>{row.stability === null ? '—' : row.stability + '/100'}</td>
                  <td>{row.qualified ? 'Repeated' : 'Collecting'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="info">
          {lock
            ? 'Unlock sensitivity to resume range recommendations.'
            : range
              ? 'Best supported ' +
                (range[0] === range[1]
                  ? 'setting ' + sens(range[0])
                  : 'range ' + range.map(sens).join(' – '))
              : rows.filter((row) => row.qualified).length >= 2
                ? 'Repeat the tests to confirm a range.'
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

export function Restore({ restore, className }: { restore: (file: File) => void; className: string }) {
  return (
    <label className={className}>
      <Upload size={14} /> Restore backup
      <input
        type="file"
        className="hidden"
        accept=".json,application/json"
        data-restore
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) restore(file)
        }}
      />
    </label>
  )
}

export function History({
  list,
  temporary,
  choose,
  edit,
  remove,
  backup,
  restore,
  exportCsv,
}: {
  list: Session[]
  temporary: ReadonlySet<string>
  choose: (session: Session) => void
  edit: (session: Session) => void
  remove: (session: Session) => void
  backup: () => void
  restore: (file: File) => void
  exportCsv: () => void
}) {
  return (
    <section className="card notes">
      <div className="cardtitle wrap">
        <h2>Recordings</h2>
        <div className="actions">
          {!list[0].demo && (
            <>
              <button className="smallBtn" onClick={backup}>
                <Download size={14} /> Back up
              </button>
              <button className="smallBtn" onClick={exportCsv}>
                <FileSpreadsheet size={14} /> Export CSV
              </button>
            </>
          )}
          <Restore restore={restore} className="smallBtn" />
        </div>
      </div>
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
                'Recorded',
                'Duration',
                'Sensitivity',
                'Warm-up',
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
                      {[s.mode, s.map, s.agent].filter(Boolean).join(' · ')}
                      {!s.reviewOnly && ' · ' + s.dpi + ' DPI'}
                      {temporary.has(s.id) && ' · Temporary'}
                    </small>
                  </td>
                  <td title={'Analyzed ' + shortDate(s.date)}>{shortDate(playedAt(s))}</td>
                  <td>{clock(s.duration)}</td>
                  <td>
                    {s.reviewOnly ? 'Review only' : sens(s.sensitivity)}
                    {!s.reviewOnly && <small>{reach(s)}</small>}
                  </td>
                  <td>{s.warmup ? s.warmup + '/10' : '—'}</td>
                  <td>{m.count}</td>
                  <td>{m.count ? m.accurate + '%' : '—'}</td>
                  <td>{m.count ? m.score : '—'}</td>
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
