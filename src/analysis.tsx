import { useMemo } from 'react'
import { LockKeyhole, LockKeyholeOpen, Play } from 'lucide-react'
import { clock, sens } from './data'
import { Hint, Picker } from './charts'
import { type Lock, useDashboard } from './dashboardLayout'
import {
  compare,
  fatigueTimeline,
  priorities,
  recommend,
  type Priority,
  type Recommendation,
} from './optimizer'
import type { AimEvent, Session } from './types'

type Props = { session: Session; history: Session[] }

export function useAnalysis({
  session,
  history,
  advice,
  uid,
}: Props & { advice: Recommendation; uid?: string }) {
  const dashboard = useDashboard(uid)
  const personal = !session.demo && !session.reviewOnly
  const priority = personal ? dashboard.prefs.priority : 'Balanced'
  const lock = personal ? dashboard.prefs.lock : undefined
  const rows = useMemo(() => compare(session, history, priority), [session, history, priority])
  const current = rows.find((row) => row.sensitivity === session.sensitivity)
  const suggestion = useMemo(() => {
    if (lock)
      return {
        ...advice,
        sensitivity: lock.sensitivity,
        adjustment: 0,
        range: null,
        reason:
          'Sensitivity recommendations and guided tests are paused on this device. Your recordings and coaching still update.',
      }
    return priority === 'Balanced' ? advice : recommend(session, history, priority)
  }, [session, history, priority, lock, advice])
  return { dashboard, priority, lock, rows, current, suggestion }
}

export function OptimizerSettings({
  analysis,
  session,
}: {
  analysis: ReturnType<typeof useAnalysis>
  session: Session
}) {
  if (session.demo || session.reviewOnly) return null
  const { dashboard, lock, priority } = analysis
  const { save, warning } = dashboard
  const weights = priorities[priority]
  return (
    <div className="optimizerSettings">
      <div>
        <div className="priorityChoice">
          <strong>Training priority</strong>
          <Picker
            value={priority}
            options={Object.keys(priorities)}
            label="Training priority"
            change={(v) => save({ priority: v as Priority })}
          />
        </div>
        <p aria-live="polite">
          Test score · {weights[0]}% accuracy, {weights[1]}% control, {weights[2]}% speed, {weights[3]}%
          timing consistency. Session scores stay balanced.
        </p>
      </div>
      <button
        className="smallBtn"
        onClick={() =>
          save({ lock: lock ? undefined : { sensitivity: session.sensitivity, dpi: session.dpi } })
        }
      >
        {lock ? (
          <>
            <LockKeyholeOpen size={15} />
            Unlock sensitivity
          </>
        ) : (
          <>
            <LockKeyhole size={15} />
            Lock sensitivity
          </>
        )}
      </button>
      {warning}
    </div>
  )
}

export function LockNotice({ lock, trial }: { lock: Lock; trial: boolean }) {
  return (
    <section className="card notes guided">
      <h2>Sensitivity lock</h2>
      <p>
        Locked at {sens(lock.sensitivity)} with {lock.dpi} DPI. Unlock to{' '}
        {trial ? 'resume your guided test' : 'compare another setting'}. This only changes advice in
        Optisense.
      </p>
    </section>
  )
}

export function FatigueTimeline({
  session,
  replay,
}: {
  session: Session
  replay?: (e: AimEvent) => void
}) {
  const { segments, signal } = useMemo(() => fatigueTimeline(session), [session])
  return (
    <section className="card notes fatigueTimeline">
      <h2>
        Fatigue timeline{' '}
        <Hint text="Three groups in flick order. A possible drop requires a loss of ten balanced score points and either eight more points of shakiness or eight fewer points of smoothness." />
      </h2>
      {segments.length > 0 && (
        <div className="timelineSegments">
          {segments.map((s, i) => (
            <div key={i}>
              <strong>{['Early', 'Middle', 'Late'][i]}</strong>
              <time>
                {clock(s.start.time)}–{clock(s.end)}
              </time>
              <div className="track" aria-hidden>
                <i style={{ width: s.score + '%' }} />
              </div>
              <span>
                Score <b>{s.score}</b>
              </span>
              <span>
                Accuracy <b>{s.accuracy}%</b>
              </span>
              <span>
                Smoothness <b>{s.smoothness ?? '—'}</b>
              </span>
              <span>
                Shakiness <b>{s.jitter ?? '—'}</b>
              </span>
              <small>{s.count} flicks</small>
            </div>
          ))}
        </div>
      )}
      <p>
        {signal === null
          ? 'A fatigue check needs 36 flicks spanning two minutes and eight measured paths in both the first and last thirds.'
          : signal
            ? 'Possible fatigue. Score and control fell in the last third. Rest and repeat the same drill to rule out harder targets.'
            : 'Score and control showed no clear combined drop from the first to the final third.'}
      </p>
      {segments.length > 0 && replay && (
        <button className="link" onClick={() => replay(segments[2].start)}>
          <Play size={14} />
          Review final third
        </button>
      )}
    </section>
  )
}
