import { useMemo, useState } from 'react'
import { playedAt, sens, shortDate } from './data'
import { adaptation, fingerprint, profileRuns, situationResults, type Situation } from './playerProfile'
import type { Priority, Recommendation, Comparison } from './optimizer'
import type { Session } from './types'
import type { Observation } from './sensitivityLab'

type Props = { session: Session; history: Session[] }
const day = (s: Session) => shortDate(playedAt(s))
const delta = (n: number) => (n > 0 ? '+' : '') + n

export function Situations({
  session,
  history,
  priority,
  locked,
}: Props & { priority: Priority; locked: boolean }) {
  const results = useMemo(
    () => situationResults(session, history, priority, locked),
    [session, history, priority, locked],
  )
  const [kind, pick] = useState<Situation>()
  if (!results.length) return null
  const focus =
    results.find((s) => s.kind === kind) ??
    results.find((s) => s.test) ??
    results.find((s) => s.here) ??
    results[0]
  const { test, rows, here } = focus
  return (
    <section className="playerView" aria-label="Situational sensitivity">
      <h2>Sensitivity by situation</h2>
      <p>
        Compare the same kind of fight across settings. Select a row to see the evidence for that
        situation.
      </p>
      <div className="playerSplit">
        <div className="situationList">
          <div>
            <span>At {sens(session.sensitivity)}</span>
            <span>Flicks</span>
            <span>Accuracy</span>
          </div>
          {results.map((s) => (
            <button key={s.kind} aria-pressed={s === focus} onClick={() => pick(s.kind)}>
              <span>{s.kind}</span>
              <span>{s.here?.count ?? 0}</span>
              <b>{s.here ? s.here.accurate + '%' : '—'}</b>
            </button>
          ))}
        </div>
        <div className="playerFocus" aria-live="polite">
          <h3>{focus.kind}</h3>
          {rows.map((r) => (
            <div key={r.sensitivity} className="situationScore">
              <span>{sens(r.sensitivity)}</span>
              <div>
                <i style={{ width: r.score + '%' }} />
              </div>
              <b>{r.score}</b>
              <small>
                {r.accurate}% accurate · {r.flickMs} ms · {r.count} flicks ·{' '}
                {r.qualified ? 'Repeated' : 'Collecting'}
              </small>
            </div>
          ))}
          {rows.length > 0 && <p>{priority} score out of 100</p>}
          {locked ? (
            <p>Sensitivity advice is paused.</p>
          ) : test?.range ? (
            <p>
              <strong>
                {test.adjustment
                  ? 'Test ' + sens(test.sensitivity)
                  : 'Keep ' + sens(session.sensitivity)}{' '}
                for this drill.
              </strong>{' '}
              {test.reason} Check the overall recommendation before switching.
            </p>
          ) : (
            <p>
              {test?.reason ??
                (!here
                  ? 'No matching flicks at this setting.'
                  : 'Repeat this situation at two settings. Each needs two runs of at least 15 matching flicks and 40 in total.')}
            </p>
          )}
        </div>
      </div>
      <details>
        <summary>How fights are grouped</summary>
        <p>
          Tag holds, swings, transfers, strafes and pressure in Duels. Engagement tags take priority over
          movement labels. A marked transfer groups the duel by its initial flick. Near and far use the
          apparent head diameter at landing, at least 2.4% or at most 1.6% of frame width. Zoom changes
          that estimate. One flick can appear in several rows.
        </p>
      </details>
    </section>
  )
}

export function TestedBand({
  range,
  rows,
  sets,
  inspect,
}: {
  range: Recommendation['range']
  rows: Comparison[]
  sets: Map<number, Observation[]>
  inspect: (row: Comparison) => void
}) {
  if (!range) return null
  const tested = rows.filter(
    (r) => r.qualified && r.sensitivity >= range[0] && r.sensitivity <= range[1],
  )
  if (!tested.length) return null
  return (
    <div className="testedBand">
      <div>
        <span>{tested.length > 1 ? 'Best supported range' : 'Best supported setting'}</span>
        <strong>{tested.length > 1 ? range.map(sens).join(' – ') : sens(range[0])}</strong>
        <p>
          Within three score points of the leader. Lines show the lowest and highest full run scores.
          Dots show the mean. Gaps between tested settings are unverified.
        </p>
      </div>
      <div>
        {tested.map((row) => {
          const runs = (sets.get(row.sensitivity) ?? [])
            .filter((r) => r.clip.events.length >= 15)
            .map((r) => Math.round(r.score))
          if (!runs.length) return null
          const low = Math.min(...runs),
            high = Math.max(...runs)
          return (
            <button
              key={row.sensitivity}
              onClick={() => inspect(row)}
              aria-label={
                'Inspect supported setting ' +
                sens(row.sensitivity) +
                ', mean ' +
                row.score +
                ', scores ' +
                low +
                ' to ' +
                high
              }
            >
              <span>{sens(row.sensitivity)}</span>
              <div>
                <i style={{ left: low + '%', width: high - low + '%' }} />
                <b style={{ left: row.score + '%' }} />
              </div>
              <span>{low === high ? low : low + '–' + high}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

function SwitchHistory({ session, history, choose }: Props & { choose: (s: Session) => void }) {
  const data = useMemo(() => adaptation(session, history), [session, history])
  return (
    <section className="playerView" aria-label="Sensitivity adaptation">
      <h2>After a sensitivity change</h2>
      {!data ? (
        <p>
          Record the same drill at another sensitivity with matching settings to start tracking
          adaptation.
        </p>
      ) : (
        <>
          <h3>
            {sens(data.before)} → {sens(session.sensitivity)} · {day(data.after[0])}
          </h3>
          <p>
            {data.baseline === null
              ? 'The previous setting needs two runs of 15 or more flicks with 40 in total to establish a baseline.'
              : 'Baseline ' +
                data.baseline +
                ' across ' +
                data.old.length +
                ' earlier runs. ' +
                (data.change === null
                  ? 'Add a run with at least 15 flicks to compare.'
                  : 'First full run ' +
                    delta(data.change) +
                    ' points. ' +
                    (data.recovered
                      ? (data.change < -3 ? 'Recovered' : 'Held baseline') +
                        ' by run ' +
                        data.recovered.run +
                        ' (' +
                        data.elapsed +
                        ' full days since the switch).'
                      : 'Waiting for two consecutive full runs within three points of baseline or higher.'))}
          </p>
          {!!data.scores.length && (
            <div className="switchChart" aria-label="Runs since the last switch">
              {data.scores.map(({ session: s, run, score }) => (
                <button key={s.id} title={day(s) + ' · ' + s.name} onClick={() => choose(s)}>
                  <b>{score}</b>
                  <i style={{ height: score + 'px' }} />
                  <span>#{run}</span>
                  {data.baseline !== null && <em style={{ bottom: 24 + data.baseline + 'px' }} />}
                </button>
              ))}
            </div>
          )}
          <p>
            Balanced score through the selected recording. The baseline uses up to five previous full
            runs. Each full run has 15+ flicks. Differences in opponents and warm-up can affect the
            score.
          </p>
        </>
      )}
    </section>
  )
}

export function PlayerHistory({ history, choose, session }: Props & { choose: (s: Session) => void }) {
  const [matchOnly, restrict] = useState(true)
  const clips = useMemo(() => profileRuns(session, history, matchOnly), [session, history, matchOnly])
  const [start, from] = useState(0),
    [end, to] = useState<number>()
  const [selected, select] = useState(0)
  const last = Math.min(end ?? clips.length - 1, clips.length - 1)
  const first = Math.min(start, last)
  const profile = useMemo(() => fingerprint(clips.slice(first, last + 1)), [clips, first, last])
  const before = useMemo(
    () => fingerprint(clips.slice(Math.max(0, first - (last - first + 1)), first)),
    [clips, first, last],
  )
  if (!clips.length) return null
  const metric = profile.metrics[selected],
    prior = before.metrics[selected]
  const comparable = metric.name !== 'Spray alignment' || profile.spraySource === before.spraySource
  return (
    <>
      <section className="playerView" aria-label="Aim fingerprint">
        <div className="cardtitle">
          <h2>Aim fingerprint</h2>
          <label>
            <input
              type="checkbox"
              checked={matchOnly}
              onChange={(e) => {
                restrict(e.target.checked)
                from(0)
                to(undefined)
              }}
            />{' '}
            Only {sens(session.sensitivity)}
          </label>
        </div>
        <p>
          {session.mode} · {session.dpi} DPI · {profile.clips} of {clips.length} matching runs ·{' '}
          {profile.count} flicks
        </p>
        <div className="playerSplit">
          <div className="profilePlot">
            {profile.metrics.map((m, i) => {
              const old = before.metrics[i].value
              return (
                <button key={m.name} aria-pressed={i === selected} onClick={() => select(i)}>
                  <span>{m.name}</span>
                  <div>
                    {m.value !== null && <i style={{ width: m.value + '%' }} />}
                    {old !== null &&
                      (i !== profile.metrics.length - 1 ||
                        profile.spraySource === before.spraySource) && <b style={{ left: old + '%' }} />}
                  </div>
                  <span>{m.value === null ? '—' : m.value}</span>
                </button>
              )
            })}
          </div>
          <div className="playerFocus">
            <div aria-live="polite">
              <h3>
                {metric.name} · {metric.value ?? '—'}
              </h3>
              <p>
                {metric.detail} {metric.count} measurements.
              </p>
              {comparable && prior.value !== null && metric.value !== null && (
                <p>
                  <strong>{delta(metric.value - prior.value)} points</strong> vs. {prior.value} across
                  the previous {before.clips} recordings.
                </p>
              )}
            </div>
            {clips.length > 1 ? (
              <div className="profileSliders">
                <label>
                  From #{first + 1} · {day(clips[first])}
                  <input
                    type="range"
                    aria-label="First fingerprint run"
                    min={1}
                    max={clips.length}
                    value={first + 1}
                    onChange={(e) => from(Math.min(last, e.target.valueAsNumber - 1))}
                  />
                </label>
                <label>
                  Through #{last + 1} · {day(clips[last])}
                  <input
                    type="range"
                    min={1}
                    max={clips.length}
                    aria-label="Last fingerprint run"
                    value={last + 1}
                    onChange={(e) => to(Math.max(first, e.target.valueAsNumber - 1))}
                  />
                </label>
                <button
                  className="link"
                  onClick={() => {
                    from(first === 0 ? Math.ceil(clips.length / 2) : 0)
                    to(undefined)
                  }}
                >
                  {first === 0 ? 'Compare halves' : 'Show all runs'}
                </button>
                <p>
                  Drag to change the time window. White marks show the preceding runs, up to the same
                  number. All scales run from 0 to 100.
                </p>
              </div>
            ) : (
              <p>Record another matching session to compare time periods.</p>
            )}
          </div>
        </div>
      </section>
      <SwitchHistory history={history} choose={choose} session={session} />
    </>
  )
}
