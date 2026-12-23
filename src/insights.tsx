import { useMemo, useState } from 'react'
import { Picker } from './charts'
import { sens } from './data'
import { missPatterns, readinessGroups, readinessNote } from './insightLogic'
import { compare, included, matched, summarize, type Comparison, type Recommendation } from './optimizer'
import type { Session } from './types'

type Props = { session: Session; history: Session[] }

const metrics = [
  { key: 'score', label: 'Score', unit: '' },
  { key: 'accurate', label: 'Accuracy', unit: '%' },
  { key: 'smoothness', label: 'Smoothness', unit: '' },
  { key: 'flickMs', label: 'Flick time', unit: ' ms' },
] as const

/** Chart and table share a source. No session scores are predicted between settings. */
export function Curve({
  session,
  history,
  rows,
  range,
}: Props & { rows?: Comparison[]; range?: Recommendation['range'] }) {
  const [metric, pick] = useState('Score')
  const [selected, select] = useState<number>()
  const ordered = useMemo(
    () => [...(rows ?? compare(session, history))].sort((a, b) => a.sensitivity - b.sensitivity),
    [session, history, rows],
  )
  if (!ordered.length || session.reviewOnly) return null
  const { key, unit } = metrics.find((m) => m.label === metric)!
  const low = ordered[0].sensitivity
  const high = ordered.at(-1)!.sensitivity
  const focus = ordered.find((r) => r.sensitivity === (selected ?? session.sensitivity)) ?? ordered[0]
  const maximum =
    key === 'flickMs'
      ? Math.max(100, 100 * Math.ceil(Math.max(...ordered.map((r) => r.flickMs)) / 100))
      : 100
  const left = (s: number) => (low === high ? 50 : (100 * (s - low)) / (high - low))
  const top = (n: number) => 100 * (1 - n / maximum)
  const ticks = low === high ? [low] : [low, high]
  const points = ordered.flatMap((r, i) => {
    const y = r[key]
    const prev = ordered[i - 1]
    if (y === null) return []
    return [{ r, x: left(r.sensitivity), y: top(y), value: y, line: prev && prev[key] !== null }]
  })
  return (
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
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
              <path
                d={points.map((p) => (p.line ? 'L' : 'M') + p.x + ' ' + p.y).join(' ')}
                fill="none"
                stroke="var(--lime)"
                strokeWidth="1.5"
                vectorEffect="non-scaling-stroke"
              />
            </svg>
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
            </dl>
            <p>
              {focus.count} {focus.count === 1 ? 'flick' : 'flicks'} · {focus.sessions}{' '}
              {focus.sessions === 1 ? 'clip' : 'clips'} · {focus.qualified ? 'Repeated' : 'Collecting'}
            </p>
          </div>
        </div>
      </div>
      <p className="insightCopy">
        {ordered.length === 1
          ? 'Analyze a second sensitivity with the same setup to see how the scores compare. '
          : 'Select a point to inspect one of your tested settings. '}
        Solid points require two or more runs of at least 15 flicks each and at least 40 flicks across
        those runs.{' '}
        {range && range[0] !== range[1] ? 'The shaded band spans the supported settings. ' : ''}
        {key === 'flickMs' ? 'Flick times are in milliseconds. Lower times mean faster movements.' : ''}
      </p>
    </section>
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
