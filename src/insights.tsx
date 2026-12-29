import { useMemo, useState } from 'react'
import { ArrowUpRight, ChevronDown } from 'lucide-react'
import { Hint, Picker } from './charts'
import { playedAt, reach, sens, shortDate } from './data'
import { missPatterns, readinessGroups, readinessNote } from './insightLogic'
import {
  compare,
  included,
  matched,
  summarize,
  type Comparison,
  type Priority,
  type Recommendation,
} from './optimizer'
import { WhyRecommendation } from './whyRecommendation'
import { movementComparison } from './sensitivity'
import { estimate, estimateIntervals, metrics, observations, type Observation } from './sensitivityLab'
import type { Session } from './types'

type Props = { session: Session; history: Session[] }
type Open = (clip: Session) => void
type LabProps = Props & {
  recommendation?: Recommendation
  rows?: Comparison[]
  range?: Recommendation['range']
  priority?: Priority
  locked?: boolean
  onOpen?: Open
}

function Recordings({
  runs,
  row,
  original,
  onOpen,
}: {
  runs: Observation[]
  row: Comparison
  original: Map<string, Session>
  onOpen?: Open
}) {
  return (
    <div
      className="labRecordings"
      role="region"
      id="labRecordings"
      aria-label={`Recordings at ${sens(row.sensitivity)}`}
    >
      <div className="labRecordingHeader">
        <h3>Recordings at {sens(row.sensitivity)}</h3>
        <span>
          {row.qualified
            ? 'Full runs count equally toward the score.'
            : 'Provisional score across all clips.'}
        </span>
      </div>
      <ul>
        {runs.map(({ clip, score, accurate, flickMs }) => (
          <li key={clip.id}>
            <div>
              <strong>{clip.name}</strong>
              <small>
                {shortDate(playedAt(clip))} · {clip.events.length} included{' '}
                {clip.events.length === 1 ? 'flick' : 'flicks'}
              </small>
            </div>
            <span>
              {Math.round(accurate)}% · {Math.round(flickMs)} ms
            </span>
            <span>
              {row.qualified && clip.events.length < 15 ? 'Stats only' : 'Score ' + Math.round(score)}
            </span>
            {onOpen && !clip.demo && (
              <button
                type="button"
                className="link"
                aria-label={`Open ${clip.name} in Overview`}
                onClick={() => onOpen(original.get(clip.id)!)}
              >
                Open <ArrowUpRight size={14} />
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

/** The plotted points and the table always use the measured comparisons.
 * A separate cursor explores untested values without adding to the results. */
export function Curve({
  session,
  history,
  rows,
  range,
  priority = 'Balanced',
  locked,
  recommendation,
  onOpen,
}: LabProps) {
  const [metric, pick] = useState('Score')
  const [selected, select] = useState<number>()
  const [expanded, expand] = useState(false)
  const [probe, setProbe] = useState<number>()
  const { key, unit } = metrics.find((m) => m.label === metric)!
  const results = useMemo(
    () => rows ?? compare(session, history, priority),
    [session, history, rows, priority],
  )
  const ordered = useMemo(() => [...results].sort((a, b) => a.sensitivity - b.sensitivity), [results])
  const sets = useMemo(() => observations(session, history, priority), [session, history, priority])
  // Keep the original recording, including excluded flicks, for reopening it.
  const original = useMemo(
    () => new Map([...history, session].map((s) => [s.id, s])),
    [history, session],
  )
  const intervals = useMemo(
    () => estimateIntervals(ordered, sets, priority, key),
    [ordered, sets, priority, key],
  )
  const current = results.find((r) => r.sensitivity === session.sensitivity)
  const focus = ordered.find((r) => r.sensitivity === selected) ?? current ?? ordered[0]
  const other = focus !== current ? focus : results.find((r) => r !== current && r.qualified)
  const movement = useMemo(() => {
    if (!other?.qualified || !current?.qualified) return
    const clips = (r: Comparison) => sets.get(r.sensitivity)!.map((item) => item.clip)
    return movementComparison(clips(current), clips(other), priority)
  }, [other, current, sets, priority])

  if (!ordered.length || session.reviewOnly) return null
  const low = ordered[0].sensitivity
  const high = ordered.at(-1)!.sensitivity
  const first = intervals[0]
  const last = intervals.at(-1)
  const capable = last !== undefined
  const cursor =
    capable && probe !== undefined && probe >= first.low.sensitivity && probe <= last.high.sensitivity
      ? probe
      : first
        ? Number(((first.high.sensitivity + first.low.sensitivity) / 2).toFixed(3))
        : low
  const prediction = estimate(intervals, cursor, key)
  const tested = ordered.find((r) => r.sensitivity === cursor)
  const maximum =
    key === 'flickMs'
      ? 100 *
        Math.ceil(
          Math.max(
            100,
            ...ordered.map((r) => r.flickMs),
            ...intervals.map(({ low, high, margin }) => Math.max(low.flickMs, high.flickMs) + margin),
          ) / 100,
        )
      : 100
  const left = (s: number) => (low === high ? 50 : (100 * (s - low)) / (high - low))
  const top = (n: number) => 100 * (1 - n / maximum)
  const ticks = low === high ? [low] : [low, high]
  const edge = (r: Comparison, offset: number) => {
    const value = Math.max(0, Math.min(maximum, r[key]! + offset))
    return left(r.sensitivity) + ',' + top(value)
  }
  const points = ordered.flatMap((r, i) => {
    const y = r[key]
    const prev = ordered[i - 1]
    if (y === null) return []
    return [{ r, x: left(r.sensitivity), y: top(y), value: y, line: prev && prev[key] !== null }]
  })
  function inspect(row: Comparison) {
    expand(row !== focus || !expanded)
    select(row.sensitivity)
  }
  const { days, consistency } = focus.daily
  return (
    <>
      {current && recommendation && !locked && !session.demo && (
        <WhyRecommendation
          key={session.id}
          session={session}
          history={history}
          current={current}
          results={results}
          priority={priority}
          recommendation={recommendation}
          onOpen={onOpen}
        />
      )}
      <section className="curve" aria-label="Sensitivity performance curve">
        <div className="cardtitle">
          <h2>Sensitivity curve</h2>
          <Picker
            label="Curve metric"
            value={metric}
            options={metrics.map((m) => m.label)}
            change={pick}
          />
        </div>
        <p className="insightCopy">
          {locked ? (
            'Unlock sensitivity to resume range recommendations.'
          ) : range ? (
            <>
              <strong>
                {range[0] === range[1]
                  ? 'Best supported setting ' + sens(range[0])
                  : 'Best supported range ' + range.map(sens).join(' – ')}
              </strong>{' '}
              · Based on repeated tests within three score points of the leader.
            </>
          ) : results.filter((row) => row.qualified).length >= 2 ? (
            'Repeat the tests to confirm a range.'
          ) : (
            'Repeat at least two settings including your current one to estimate a range.'
          )}
        </p>
        <div className="curveLayout">
          {points.length ? (
            <div className="curvePlot">
              {range && range[0] !== range[1] && (
                <div
                  className="curveBand"
                  aria-hidden
                  style={{ left: left(range[0]) + '%', width: left(range[1]) - left(range[0]) + '%' }}
                />
              )}
              {[0, 0.25, 0.5, 0.75, 1].map((fraction) => (
                <div className="yTick" key={fraction} style={{ top: top(fraction * maximum) + '%' }}>
                  <span>{fraction * maximum}</span>
                </div>
              ))}
              {ticks.map((s) => (
                <span key={s} className="xTick" style={{ left: left(s) + '%' }}>
                  {sens(s)}
                </span>
              ))}
              <svg key={key} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                {intervals.map(({ low, high, margin }) => (
                  <polygon
                    key={low.sensitivity}
                    fill="currentColor"
                    opacity=".14"
                    points={[
                      edge(low, margin),
                      edge(high, margin),
                      edge(high, -margin),
                      edge(low, -margin),
                    ].join(' ')}
                  />
                ))}
                <path
                  d={points.map((p) => (p.line ? 'L' : 'M') + p.x + ' ' + p.y).join(' ')}
                  fill="none"
                  stroke="var(--lime)"
                  strokeWidth="1.5"
                  vectorEffect="non-scaling-stroke"
                />
              </svg>
              {prediction && (
                <div className="labCursor" aria-hidden style={{ left: left(cursor) + '%' }}>
                  <span style={{ top: top(prediction.value) + '%' }} />
                </div>
              )}
              {points.map(({ r, x, y, value }) => (
                <button
                  type="button"
                  key={r.sensitivity}
                  aria-label={`${sens(r.sensitivity)} sensitivity, ${metric} ${value}${unit}`}
                  aria-pressed={focus === r}
                  style={{ left: x + '%', top: y + '%' }}
                  onClick={() => select(r.sensitivity)}
                >
                  <i className={r.qualified ? 'solid' : ''} />
                </button>
              ))}
            </div>
          ) : (
            <p>Smoothness needs a detected path. Manually added flicks only have a start and a stop.</p>
          )}
          <div className="curveDetail">
            <Picker
              label="Inspect sensitivity"
              value={sens(focus.sensitivity)}
              options={ordered.map((r) => sens(r.sensitivity))}
              change={(s) => select(Number(s))}
            />
            <div aria-live="polite">
              <dl>
                {metrics.map((m) => (
                  <div key={m.key}>
                    <dt>{m.label}</dt>
                    <dd data-selected={key === m.key}>
                      {focus[m.key] === null ? '—' : String(focus[m.key]) + m.unit}
                    </dd>
                  </div>
                ))}
                <div>
                  <dt>
                    Daily consistency{' '}
                    <Hint text="100 minus twice the spread (population standard deviation) of daily average test scores. Each local day counts once. Requires at least two days with a full run and 40 included flicks across full runs." />
                  </dt>
                  <dd>{consistency === null ? '—' : consistency + '/100'}</dd>
                </div>
              </dl>
              <p>
                {focus.count} {focus.count === 1 ? 'flick' : 'flicks'} · {focus.sessions}{' '}
                {focus.sessions === 1 ? 'clip' : 'clips'} · {focus.qualified ? 'Repeated' : 'Collecting'}
              </p>
              {days.length > 0 && (
                <details className="labDaily">
                  <summary>
                    Daily scores · {days.length} {days.length === 1 ? 'day' : 'days'}
                  </summary>
                  {[...days].reverse().map((d) => (
                    <div key={d.date}>
                      <span>
                        {shortDate(d.date)} · {d.runs} {d.runs === 1 ? 'run' : 'runs'}
                      </span>
                      <b>{Math.round(d.score)}</b>
                    </div>
                  ))}
                </details>
              )}
            </div>
          </div>
        </div>
        <p className="insightCopy">
          {ordered.length === 1
            ? 'Analyze a second sensitivity with the same setup to compare results. '
            : 'Select a measured point to inspect a setting. '}
          Solid points require two runs of at least 15 flicks each and 40 total.{' '}
          {range && range[0] !== range[1] ? 'The vertical band marks the supported range. ' : ''}
          {key === 'flickMs' && 'Lower flick times mean faster movements.'}
        </p>
        <div className="labEstimate">
          <div className="labRecordingHeader">
            <h3>Explore untested settings</h3>
            {capable && (
              <output aria-live="polite">
                {sens(cursor)} · {metric}{' '}
                {prediction ? (
                  <>
                    <b>
                      ≈ {prediction.value}
                      {unit}
                    </b>{' '}
                    · Estimate {prediction.lower}–{prediction.upper}
                    {unit}
                  </>
                ) : tested?.[key] != null ? (
                  <b>
                    {tested[key]}
                    {unit} · Measured
                  </b>
                ) : (
                  '· Insufficient evidence'
                )}
              </output>
            )}
          </div>
          {capable ? (
            <>
              <input
                type="range"
                aria-label="Estimate sensitivity"
                min={first.low.sensitivity}
                max={last.high.sensitivity}
                step="0.001"
                value={cursor}
                onChange={(e) => setProbe(e.currentTarget.valueAsNumber)}
              />
              <p>
                {prediction &&
                  `Interpolated between ${sens(prediction.low)} and ${sens(prediction.high)}. `}
                {prediction && 'The diamond marks the estimate. '} The gray band reflects variation
                across runs and how closely the middle test fits the line between its neighbors.
                Estimates never affect recommendations.
              </p>
            </>
          ) : (
            <p>
              Estimates need three nearby repeated settings with comparable conditions and enough
              measurements for this metric. Each step between settings can be at most 20%.
            </p>
          )}
        </div>
        <div className="labMovement">
          <h3>
            Movement-adjusted comparison{' '}
            <Hint text="Both settings receive the same mix of movement types or starting distances. Each group needs at least four flicks in each of two runs at both settings. Shared groups must cover 60% of the flicks in full runs at each setting." />
          </h3>
          {current && other && movement?.scores ? (
            <>
              <p>
                Matching the mix of {movement.basis}, {sens(current.sensitivity)} scored{' '}
                <strong>{movement.scores.first}</strong> and {sens(other.sensitivity)} scored{' '}
                <strong>{movement.scores.second}</strong>.
              </p>
              <details>
                <summary>
                  Compare {movement.groups.length} {movement.groups.length === 1 ? 'group' : 'groups'}
                </summary>
                <div className="scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>Group</th>
                        <th>{sens(current.sensitivity)}</th>
                        <th>{sens(other.sensitivity)}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {movement.groups.map((g) => (
                        <tr key={g.label}>
                          <td>{g.label}</td>
                          <td>
                            {Math.round(g.left)} · {g.n} flicks
                          </td>
                          <td>
                            {Math.round(g.right)} · {g.m} flicks
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            </>
          ) : (
            <p>
              {movement
                ? `Too few matching ${movement.basis}. Repeat the same drill on both settings.`
                : 'Repeat two settings with comparable target distances or tag your movements in Duels to see whether the lead holds.'}
            </p>
          )}
        </div>
      </section>
      <section className="card notes labResults">
        <h2>Test results</h2>
        <p>
          Matching {session.mode} sessions at {session.dpi} DPI, {session.width} × {session.height},{' '}
          {session.polling} Hz, {session.color} outlines and {session.quality} analysis.
          {session.demo ? ' Sample runs stay separate from your results.' : ''} Select a row to inspect
          its recordings.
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
              {results.map((row) => (
                <tr key={row.sensitivity} onClick={() => inspect(row)} data-selected={row === focus}>
                  <td>
                    <button
                      type="button"
                      aria-controls={row === focus && expanded ? 'labRecordings' : undefined}
                      aria-expanded={row === focus && expanded}
                      aria-label={`Inspect recordings at ${sens(row.sensitivity)}`}
                    >
                      {sens(row.sensitivity)} <ChevronDown size={14} />
                    </button>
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
        {expanded && (
          <Recordings
            runs={sets.get(focus.sensitivity)!}
            row={focus}
            original={original}
            onOpen={onOpen}
          />
        )}
      </section>
    </>
  )
}

const contexts = [
  { key: 'warmup', label: 'Warm-up rating' },
  { key: 'warmupMinutes', label: 'Warm-up duration' },
  { key: 'playedMinutes', label: 'Time already played' },
] as const

/** Keep the setting fixed when comparing how a player felt on different days. */
export function Readiness({ session, history }: Props) {
  const [context, pick] = useState(contexts[0].label as string)
  const key = contexts.find((c) => c.label === context)!.key
  const clips = useMemo(
    () => matched(session, history).filter((s) => s.sensitivity === session.sensitivity),
    [session, history],
  )
  const bands = useMemo(() => readinessGroups(clips, key), [clips, key])
  const patterns = useMemo(() => missPatterns(clips.flatMap((s) => s.events)), [clips])
  const stats = useMemo(() => summarize(included(session).events), [session])
  if (session.reviewOnly) return null
  const note = readinessNote(bands, key)
  return (
    <>
      <section className="readiness" aria-label="Warm-up and fatigue">
        <div className="cardtitle">
          <h2>Warm-up and fatigue</h2>
          <Picker
            label="Compare by"
            options={contexts.map((c) => c.label)}
            value={context}
            change={pick}
          />
        </div>
        <p className="insightCopy">
          Average accuracy at {sens(session.sensitivity)} for matching runs of at least 15 flicks. Each
          clip counts once.{' '}
          {key === 'playedMinutes' && 'Time is measured at the start of the recording.'}
        </p>
        <div aria-live="polite">
          {bands.length > 0 ? (
            <div className="contextRows">
              {bands.map((g) => (
                <div key={g.label}>
                  <span>{g.label}</span>
                  <div className="track" aria-hidden>
                    <i className={g.repeated ? 'supported' : ''} style={{ width: g.accuracy + '%' }} />
                  </div>
                  <b>{g.accuracy}%</b>
                  <small>
                    {g.clips} {g.clips === 1 ? 'clip' : 'clips'} · {g.flicks} flicks ·{' '}
                    {g.repeated ? 'Repeated' : 'Collecting'}
                  </small>
                </div>
              ))}
            </div>
          ) : null}
          <p className="insightCopy">
            {session.demo
              ? 'The sample has no warm-up history. Record your own practice sessions to compare them.'
              : !bands.length
                ? 'Add this detail during import or edit it in History. Clips without a value stay out of this comparison.'
                : (note ??
                  'Repeat two different groups with at least two clips and 40 flicks per group before drawing conclusions.')}
          </p>
        </div>
        {stats.fatigue && (
          <p className="insightCopy">
            <strong>Possible fatigue.</strong> Your score and control dropped in the final third of this
            recording. Rest before testing another setting.
          </p>
        )}
      </section>
      <section className="readiness" aria-label="Miss patterns">
        <h2>What else could explain misses?</h2>
        {patterns.length === 0 ? (
          <p className="insightCopy">
            No clear pattern yet at {sens(session.sensitivity)}. Each check needs at least eight attempts
            on both sides of the comparison with the relevant measurements.
          </p>
        ) : (
          patterns.map((p) => (
            <p key={p.name} className="insightCopy">
              <strong>{p.name}.</strong> Accuracy was {p.drop} points lower with {p.cue} ({p.exposed}{' '}
              flicks compared with {p.control} others).
            </p>
          ))
        )}
        <p className="insightCopy">
          These comparisons check initial crosshair height, movement control and response time. Video
          alone cannot tell what caused a miss.
        </p>
      </section>
    </>
  )
}
