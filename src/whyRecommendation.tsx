import { useMemo, useState } from 'react'
import { playedAt, sens, shortDate } from './data'
import type { Priority, Comparison, Recommendation } from './optimizer'
import { biasSample, checkImpact, evidenceFor } from './recommendationEvidence'
import type { Session } from './types'

interface Props {
  session: Session
  history: Session[]
  current: Comparison
  results: Comparison[]
  priority: Priority
  recommendation: Recommendation
  onOpen?: (s: Session) => void
}

const flicks = (n: number) => n + (n === 1 ? ' flick' : ' flicks')
const groups = {
  current: 'This setting',
  other: 'Other settings',
  excluded: 'Left out',
}

function Decision({
  current,
  results,
  evidence,
}: {
  current: Comparison
  results: Comparison[]
  evidence: ReturnType<typeof evidenceFor>
}) {
  const { left, right, over, under } = evidence
  const other = current.qualified && results.find((r) => r.qualified && r !== current)
  const more = biasSample(current.count, left, right)
  const sides = [more.left && more.left + ' left', more.right && more.right + ' right'].filter(Boolean)
  return other ? (
    <>
      <h3>Repeated tests</h3>
      <dl>
        <div>
          <dt>Score at {sens(current.sensitivity)}</dt>
          <dd>{current.score}</dd>
        </div>
        <div>
          <dt>Best other score at {sens(other.sensitivity)}</dt>
          <dd>{other.score}</dd>
        </div>
      </dl>
      <p>
        A switch needs a lead of more than three points. A lead can disappear when comparing similar
        movements or counting each day equally.
      </p>
    </>
  ) : (
    <>
      <h3>Where flicks land</h3>
      <dl>
        <div>
          <dt>Past target / short of target</dt>
          <dd>
            {over} / {under}
          </dd>
        </div>
        <div>
          <dt>Left / right attempts</dt>
          <dd>
            {left} / {right}
          </dd>
        </div>
      </dl>
      <p>
        {more.needed ? (
          <>
            The first check needs at least {more.needed} more {more.needed === 1 ? 'flick' : 'flicks'} at{' '}
            {sens(current.sensitivity)}
            {sides.length ? ', including ' + sides.join(' and ') : ''}.
          </>
        ) : (
          <>
            There are enough attempts to check for a bias. A small adjustment needs a clear pattern of
            stopping short or going past the target on both sides.
          </>
        )}
      </p>
    </>
  )
}

function Evidence({
  session,
  history,
  current,
  results,
  priority,
  recommendation: result,
  onOpen,
}: Props) {
  const [group, pick] = useState<keyof typeof groups>('current')
  const [omit, simulate] = useState<string>()
  const evidence = useMemo(() => evidenceFor(session, history), [session, history])
  const rows = evidence.groups[group]
  const impact = useMemo(
    () => (omit ? checkImpact(session, history, priority, result, omit) : undefined),
    [session, history, priority, result, omit],
  )
  return (
    <div className="whyColumns">
      <div>
        <Decision current={current} results={results} evidence={evidence} />
        <details className="whyConfidence">
          <summary>How confidence reached {result.confidence}/100</summary>
          <p>
            {flicks(current.count)} and {current.fullRuns} full {current.fullRuns === 1 ? 'run' : 'runs'}{' '}
            at {sens(current.sensitivity)} give a starting score of {evidence.baseline}/100. The first
            100 flicks contribute up to 55 points. Each of the first four runs with at least 15 flicks
            adds 10.
          </p>
          <p>
            {evidence.baseline > result.confidence && (
              <>
                Confidence is limited to {result.confidence}/100 for this result. {result.reason}{' '}
              </>
            )}
            Confidence measures available evidence. It cannot predict your chance of improving.
          </p>
        </details>
      </div>
      <div>
        <div className="whyFilters" role="group" aria-label="Filter recommendation evidence">
          {(Object.keys(groups) as (keyof typeof groups)[]).map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={group === key}
              onClick={() => {
                simulate(undefined)
                pick(key)
              }}
            >
              {groups[key]} <span>{evidence.groups[key].length}</span>
            </button>
          ))}
        </div>
        <p role="status">
          {group === 'excluded'
            ? rows.length
              ? 'Differences show each clip’s setup first and yours second. Correct entry mistakes in History → Edit.'
              : 'All recordings match this setup.'
            : group === 'other'
              ? rows.length
                ? 'These match your setup. Each sensitivity has a separate score.'
                : 'Record the same drill at another sensitivity with the rest of the setup unchanged to compare.'
              : current.qualified
                ? 'Runs with 15 or more flicks count equally toward the score. Shorter clips still count toward accuracy.'
                : 'Every clip counts toward the provisional score. A repeated test needs two or more runs of 15+ flicks with at least 40 flicks across those runs.'}
        </p>
        {rows.length > 0 && (
          <ul className="whyList" key={group}>
            {rows.map(({ clip, count, reasons }) => (
              <li key={clip.id}>
                <div className="whyClip">
                  <div>
                    <strong>{clip.name}</strong>
                    <small>
                      {clip.id === session.id && 'Selected · '}
                      {shortDate(playedAt(clip))} · {!clip.reviewOnly && sens(clip.sensitivity) + ' · '}
                      {flicks(count)}
                    </small>
                    {reasons.length > 0 && <small>{reasons.join(' · ')}</small>}
                  </div>
                  {clip.id !== session.id && (
                    <div className="actions">
                      {group !== 'excluded' && (
                        <button
                          className="smallBtn"
                          type="button"
                          aria-pressed={omit === clip.id}
                          aria-label={
                            (omit === clip.id ? 'Close check for ' : 'Check impact of ') + clip.name
                          }
                          onClick={() => simulate(omit === clip.id ? undefined : clip.id)}
                        >
                          {omit === clip.id ? 'Close check' : 'Check impact'}
                        </button>
                      )}
                      {onOpen && (
                        <button
                          className="link"
                          type="button"
                          aria-label={'Review ' + clip.name + ' in Overview'}
                          onClick={() => onOpen(clip)}
                        >
                          Review
                        </button>
                      )}
                    </div>
                  )}
                </div>
                {omit === clip.id && impact && (
                  <p role="status" className="whyImpact">
                    Without this clip, the recommended sensitivity would{' '}
                    {impact.changed
                      ? 'change from ' + sens(result.sensitivity) + ' to ' + sens(impact.sensitivity)
                      : 'stay the same'}
                    . Confidence{' '}
                    {impact.confidence === result.confidence
                      ? 'would stay at ' + result.confidence + '/100'
                      : 'would move from ' + result.confidence + '/100 to ' + impact.confidence + '/100'}
                    . This check leaves your history unchanged.
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

export function WhyRecommendation(props: Props) {
  const [show, toggle] = useState(false)
  const { current } = props
  return (
    <details className="whyRecommendation" onToggle={(e) => toggle(e.currentTarget.open)}>
      <summary>
        Why this recommendation?{' '}
        <small>
          {flicks(current.count)} at {sens(current.sensitivity)} · {current.sessions}{' '}
          {current.sessions === 1 ? 'clip' : 'clips'}
        </small>
      </summary>
      {show && <Evidence {...props} />}
    </details>
  )
}
