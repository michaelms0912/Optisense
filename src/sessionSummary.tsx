import { useMemo, useState } from 'react'
import { Modal } from './modal'
import { playedAt, sens, shortDate } from './data'
import { priorities, scoreBreakdown } from './sensitivity'
import { type nextStep, previousRun } from './sessionBrief'
import type { Session } from './types'

type Action = ReturnType<typeof nextStep>['action']

export function SessionBrief({
  step,
  act,
  mistakes,
}: {
  mistakes?: () => void
  step: ReturnType<typeof nextStep>
  act: (action: Action) => void
}) {
  const { action, title, detail, button, progress } = step
  return (
    <section className="nextSessionStep" aria-label="Next step">
      <div>
        <h2>{title}</h2>
        <p>{detail}</p>
      </div>
      <div className="stepActions">
        <button className="btn primary" onClick={() => act(action)}>
          {button}
          <span aria-hidden>→</span>
        </button>
        {mistakes && (
          <button className="link" onClick={mistakes}>
            Review mistakes
          </button>
        )}
      </div>
      {progress !== undefined && (
        <div aria-hidden className="stepMeter">
          <i style={{ width: progress * 100 + '%' }} />
        </div>
      )}
    </section>
  )
}

const parts = [
  ['accuracy', 'Accuracy'],
  ['control', 'Control'],
  ['speed', 'Speed'],
  ['consistency', 'Timing consistency'],
] as const
function signed(value: number) {
  return (value > 0 ? '+' : value < 0 ? '−' : '') + Math.abs(value)
}

function Details({
  session,
  prior,
  open,
}: {
  session: Session
  prior?: Session
  open: (s: Session) => void
}) {
  const data = scoreBreakdown(session.events)
  const previous = prior && scoreBreakdown(prior.events)
  const maxPoints =
    (100 * Math.max(...priorities.Balanced)) / Math.min(data.denominator, previous?.denominator ?? 100)
  const score = Math.round(data.score)
  const delta = previous && score - Math.round(previous.score)
  const count = session.events.length
  const hits = session.events.filter((e) => e.outcome === 'accurate').length
  const explanation = {
    accuracy: hits + ' of ' + count + ' first stops were marked accurate. This can’t confirm a hit.',
    control: data.paths
      ? 'Combines smoothness with steadiness after landing. ' +
        data.paths +
        (data.paths === 1 ? ' flick had' : ' flicks had') +
        ' a measured path.'
      : 'No measured paths. The other factors share this weight.',
    speed:
      'Average time to first stop was ' +
      Math.round(data.average) +
      ' ms. The speed score falls from 100 at 100 ms to zero at 450 ms.',
    consistency:
      count < 2
        ? 'Timing consistency needs at least two flicks. The other factors share this weight.'
        : 'Flick times varied by ' +
          Math.round(data.deviation) +
          ' ms (standard deviation). The score falls as variation grows relative to average flick time.',
  }
  return (
    <div className="scoreMath">
      <div className="scoreHeadline">
        <div>
          <strong>{score}</strong> / 100
        </div>
        <span>
          {count} included {count === 1 ? 'flick' : 'flicks'}
          {!session.reviewOnly && !session.demo && ' at ' + sens(session.sensitivity)}
        </span>
      </div>
      <p>
        Each bar shows points earned out of the points available. The session score always uses balanced
        weights. Training priority affects comparisons in Optimizer.
      </p>
      {prior && previous && delta !== undefined ? (
        <div className="scoreReference">
          <strong>
            {delta ? signed(delta) + (Math.abs(delta) === 1 ? ' point' : ' points') : 'Same score'} since
            the last matching run
          </strong>
          <button className="link" onClick={() => open(prior)}>
            Open {prior.name} <span aria-hidden>→</span>
          </button>
          <p>
            {shortDate(playedAt(prior))} · {prior.events.length} flicks · {Math.round(previous.score)}
            /100. Same mode, settings and analysis quality. The thin marks show its points.
          </p>
        </div>
      ) : (
        !session.reviewOnly &&
        !session.demo && (
          <p>
            To compare scores, record two clips with at least 15 included flicks each at the same
            sensitivity and setup.
          </p>
        )
      )}
      <dl>
        {parts.map(([key, label], i) => {
          const value = data.values[key]
          const weight = priorities.Balanced[i]
          const available = (weight * 100) / data.denominator
          const earned = ((value ?? 0) * weight) / data.denominator
          const before = previous?.values[key]
          const mark =
            before !== null && before !== undefined && previous
              ? (before * weight) / previous.denominator
              : undefined
          return (
            <div key={key}>
              <dt>
                {label}
                <span>
                  {value === null ? (
                    key === 'consistency' ? (
                      'Needs two flicks'
                    ) : (
                      'No path'
                    )
                  ) : (
                    <>
                      <b>{Number(earned.toFixed(1))}</b> / {Number(available.toFixed(2))}
                    </>
                  )}
                </span>
              </dt>
              {value !== null && (
                <dd aria-hidden="true" className="factorTrack">
                  <div style={{ width: (100 * available) / maxPoints + '%' }}>
                    <i style={{ width: value + '%' }} />
                  </div>
                  {mark !== undefined && <span style={{ left: (100 * mark) / maxPoints + '%' }} />}
                </dd>
              )}
              <dd>
                {mark !== undefined && (
                  <span>Previous run earned {Number(mark.toFixed(1))} points. </span>
                )}
                {explanation[key]}
              </dd>
            </div>
          )
        })}
      </dl>
      <p>
        Points are rounded for display. The total uses the original values. Different targets can change
        the score even with the same settings.
      </p>
    </div>
  )
}

export function ScoreButton({
  session,
  history,
  score,
  open,
}: {
  session: Session
  history: Session[]
  score: number
  open: (s: Session) => void
}) {
  const [opened, set] = useState(false)
  const prior = useMemo(() => previousRun(session, history), [session, history])
  return (
    <>
      <button className="scoreButton" onClick={() => set(true)} aria-haspopup="dialog">
        Session score <b>{score}</b> / 100 <span>See breakdown</span>
      </button>
      {opened && (
        <Modal title="How your score adds up" close={() => set(false)}>
          <Details
            session={session}
            prior={prior}
            open={(s) => {
              set(false)
              open(s)
            }}
          />
        </Modal>
      )}
    </>
  )
}
