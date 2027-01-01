import { mistakeReel } from './replayStudio'
import { nextStep } from './sessionBrief'
import { ScoreButton, SessionBrief } from './sessionSummary'
import { Situations } from './player'
import { Curve, Readiness } from './insights'
import { useMemo, useState } from 'react'
import { FatigueTimeline, OptimizerSettings, LockNotice, useAnalysis } from './analysis'
import { type Lock } from './dashboardLayout'
import { ArrowRight, Check, Download, FileSpreadsheet, Play, Upload } from 'lucide-react'
import { Heatmap, Hint, Performance } from './charts'
import { colors, reach, sens } from './data'
import { SessionSearch } from './sessionSearchTable'
import { byDistance } from './fixes'
import { reactions } from './duelLogic'
import { summarize, type Comparison, type Priority, type Recommendation } from './optimizer'
import { RUN_FLICKS, startTrial, trackTrial, trialResult } from './trial'
import type { AimEvent, Session, Trial } from './types'

export function Advice({
  session,
  advice,
  open,
  planning,
  lock,
  current,
  priority,
}: {
  session: Session
  advice: Recommendation
  current?: Comparison
  lock?: Lock
  priority?: Priority
  planning?: boolean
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
  const changing = r.sensitivity !== session.sensitivity || (lock && lock.dpi !== session.dpi)
  const reason = session.demo
    ? 'This is an example. Analyze your own recording for a personal recommendation.'
    : r.reason
  const confidenceHelp =
    'This score measures the amount and consistency of comparable evidence. It cannot predict your accuracy.'
  const stabilityHelp =
    'How closely your scores agree at the current sensitivity. A high score means repeatable results, even if accuracy is low.'
  if (open) {
    return (
      <section className="advice" aria-label="Sensitivity advice">
        <div className="comparison">
          <div>
            <h2>
              {session.demo
                ? 'Example setting'
                : lock
                  ? 'Locked'
                  : r.adjustment
                    ? 'Sensitivity to test'
                    : 'Keep your sensitivity'}
            </h2>
            <strong className="lime">{sens(r.sensitivity)}</strong>
            <small>
              {lock ? (
                <>
                  {lock.dpi} DPI
                  {changing && (
                    <span>
                      Recorded at {sens(session.sensitivity)} · {session.dpi} DPI
                    </span>
                  )}
                </>
              ) : changing ? (
                <>
                  From {sens(session.sensitivity)}{' '}
                  <b>
                    · {r.adjustment > 0 ? '+' : ''}
                    {r.adjustment}%
                  </b>
                </>
              ) : (
                reach(session)
              )}
            </small>
          </div>
        </div>
        <div className="reason">
          <h2>Why{priority && priority !== 'Balanced' && ' · ' + priority}</h2>
          <p>{reason}</p>
          {!lock && !session.demo && current && (
            <div className="evidenceLine">
              <span className="confidence">
                Confidence <b>{r.confidence}/100</b> <Hint text={confidenceHelp} />
              </span>
              <span>
                {current.count} {current.count === 1 ? 'flick' : 'flicks'} in {current.sessions}{' '}
                {current.sessions === 1 ? 'recording' : 'recordings'}
              </span>
              {current.stability !== null && (
                <span className="stability">
                  Stability <b>{current.stability}/100</b>
                  <Hint text={stabilityHelp} />
                </span>
              )}
            </div>
          )}
          {!planning && (
            <button className="link" onClick={open}>
              Open optimizer <ArrowRight size={15} />
            </button>
          )}
        </div>
      </section>
    )
  }

  return (
    <section className="card advice">
      <h2>
        Sensitivity {priority && priority !== 'Balanced' && <small className="badge">{priority}</small>}
      </h2>
      <div className="comparison">
        {changing && (
          <>
            <div>
              <span>Current</span>
              <strong>{sens(session.sensitivity)}</strong>
              <small>{reach(session)}</small>
            </div>
            <ArrowRight className="muted" size={24} />
          </>
        )}
        <div>
          <span>
            {session.demo
              ? 'Example setting'
              : lock
                ? 'Locked'
                : r.adjustment
                  ? 'Try next'
                  : 'Keep current'}
          </span>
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
      <p>{reason}</p>
      {!lock && !session.demo && (
        <div className="confidence">
          <div>
            Confidence <Hint text={confidenceHelp} />
            <b>{r.confidence}/100</b>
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
  open,
  duels,
  replay,
  history = [],
  choose,
  pending,
  review,
  trial,
  repeat,
  nextRun,
  practice,
  uid,
}: {
  choose: (session: Session) => void
  pending: number
  review: () => void
  trial?: Trial
  repeat: () => void
  nextRun: () => void
  practice: () => void
  session: Session
  history?: Session[]
  uid?: string
  open: () => void
  duels: (spray?: boolean) => void
  replay: (e: AimEvent, mistakes?: boolean) => void
}) {
  const { priority, lock, current, suggestion } = useAnalysis({
    session,
    history,
    uid,
  })
  const m = useMemo(() => summarize(session.events), [session])
  const reaction = useMemo(
    () => reactions([...session.events, ...(session.encounters ?? [])]),
    [session],
  )
  const groups = (['accurate', 'over', 'under'] as const).map((key) => ({
    key,
    count: session.events.filter((e) => e.outcome === key).length,
  }))
  const mistake = useMemo(() => mistakeReel(session)[0]?.event, [session])
  const step = useMemo(
    () =>
      nextStep({
        session,
        history,
        recommendation: suggestion,
        locked: !!lock,
        pending,
        trial,
        fatigue: m.fatigue,
      }),
    [session, history, suggestion, lock, pending, trial, m.fatigue],
  )
  return (
    <>
      <div className="decision">
        <Advice
          session={session}
          advice={suggestion}
          open={open}
          planning={step.action === 'optimizer'}
          current={current}
          priority={priority}
          lock={lock}
        />
        <SessionBrief
          step={step}
          mistakes={
            mistake && !pending && !session.demo && !session.reviewOnly
              ? () => replay(mistake, true)
              : undefined
          }
          act={(action) =>
            ({
              review,
              repeat,
              run: nextRun,
              practice,
              duels,
              optimizer: open,
              landing: () => replay(session.events[0]),
            })[action]()
          }
        />
      </div>
      <div className="overviewToolbar">
        <ScoreButton session={session} history={history} score={m.score} open={choose} />
        <span>
          Game {session.width} × {session.height}
          {session.sourceWidth &&
          session.sourceHeight &&
          (session.sourceWidth !== session.width || session.sourceHeight !== session.height)
            ? ' · Recording ' + session.sourceWidth + ' × ' + session.sourceHeight
            : ''}
          {session.sourceFps ? ' · ' + session.sourceFps + ' fps' : ''}
        </span>
      </div>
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

      <div className="pair overviewRow">
        <Heatmap session={session} replay={replay} />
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
          ).map(([title, value], i) => (
            <details key={title} className="metricDetail">
              <summary className="metric">
                {title}
                <b>{value}</b>
              </summary>
              <p>
                {
                  [
                    'Half of measured responses were at or below the median. Nine in ten were at or below p90. Check the first visible frame in Duels.',
                    'Average time from the start of the flick to its first stop. Compare similar distances before working on speed.',
                    'Share of tracked samples inside the head ring just after landing, averaged across measured flicks. Target movement also matters.',
                    'Short, uneven changes in the tracked path after the stop. Lower values indicate less jitter.',
                    'Average number of small corrections after a landing. Look for a second reversal in the replay.',
                    'Average vertical gap at the start of a flick as a percentage of screen height. Compare similar elevations.',
                    'The share of accurate first stops for each horizontal direction. Retest with equal counts on each side.',
                  ][i]
                }
              </p>
            </details>
          ))}
          <div className="actions">
            <button className="link" onClick={() => duels()}>
              Review duels <ArrowRight size={15} />
            </button>
            <button className="link" onClick={() => duels(true)}>
              Spray control <ArrowRight size={15} />
            </button>
          </div>
        </section>
      </div>
      {suggestion.coaching.length > 0 && (
        <section className="card notes coachNotes">
          <h2>{session.reviewOnly ? 'Review' : 'Coaching notes'}</h2>
          {suggestion.coaching.map((tip) => (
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
      )}
      <details className="sessionDetails">
        <summary>Session trend, distance and fatigue</summary>
        <div className="pair overviewRow">
          <Performance session={session} />
          <Distances session={session} />
        </div>
        <FatigueTimeline session={session} replay={replay} />
      </details>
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
  onOpen,
  session,
  history,
  trial,
  setTrial,
  start,
  startRun,
  uid,
}: {
  uid?: string
  session: Session
  history: Session[]
  trial?: Trial
  setTrial: (trial?: Trial) => void
  start: () => void
  onOpen?: (session: Session) => void
  startRun: () => void
}) {
  const analysis = useAnalysis({ session, history, uid })
  const { rows, priority, lock, current, suggestion } = analysis
  if (session.reviewOnly)
    return (
      <section className="card notes">
        <h2>Review only</h2>
        <p>{suggestion.reason}</p>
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
      <Curve
        recommendation={suggestion}
        priority={priority}
        locked={!!lock}
        onOpen={onOpen}
        session={session}
        history={history}
        rows={rows}
        range={range}
      />
      <Situations session={session} history={history} priority={priority} locked={!!lock} />
      <Readiness session={session} history={history} />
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
  detector,
  review,
  temporary,
  choose,
  edit,
  remove,
  backup,
  restore,
  exportCsv,
}: {
  list: Session[]
  detector: string
  review: (session: Session) => void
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
          {!list[0]?.demo && (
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
      <SessionSearch
        list={list}
        detector={detector}
        review={review}
        temporary={temporary}
        choose={choose}
        edit={edit}
        remove={remove}
      />
    </section>
  )
}
