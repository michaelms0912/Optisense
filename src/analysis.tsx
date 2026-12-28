import { useMemo } from 'react'
import { LockKeyhole, LockKeyholeOpen, Play } from 'lucide-react'
import { clock, playedAt, sens } from './data'
import { Hint, Picker } from './charts'
import { type Lock, useDashboard } from './dashboardLayout'
import { warmupPlan } from './insightLogic'
import {
  compare,
  fatigueTimeline,
  included,
  matched,
  priorities,
  recommend,
  type Priority,
  type Recommendation,
} from './optimizer'
import { aimFingerprint } from './practice'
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

function atSetting({ session, history }: Props) {
  return matched(session, history).filter((s) => s.sensitivity === session.sensitivity)
}

export function aimProfile(props: Props) {
  const { session } = props
  if (session.demo || session.reviewOnly) return
  const clips = atSetting(props)
  const events = clips.flatMap((s) => s.events)
  if (!events.length) return
  const skills = aimFingerprint({ ...session, events })
  const ranked = skills
    .filter((s) => s.count >= 10 && s.score !== null)
    .sort((a, b) => b.score! - a.score!)
  const earlier = clips.filter((s) => playedAt(s) < playedAt(session) && s.events.length >= 15)
  const accuracy = (events: AimEvent[]) =>
    (100 * events.filter((e) => e.outcome === 'accurate').length) / events.length
  const current = included(session)
  const before =
    earlier.length >= 2 && current.events.length >= 15
      ? earlier.reduce((n, s) => n + accuracy(s.events), 0) / earlier.length
      : null
  const qualified = clips.filter((s) => s.events.length >= 15)
  const repeated = qualified.length >= 2 && qualified.reduce((n, s) => n + s.events.length, 0) >= 40
  return {
    clips: clips.length,
    count: events.length,
    reviewed: events.filter((e) => e.feedback === 'enemy' || e.detected || e.added).length,
    accuracy: Math.round(accuracy(events)),
    delta: before === null ? null : Math.round(accuracy(current.events) - before),
    best: repeated && ranked.length > 1 ? ranked[0] : undefined,
    focus:
      repeated && ranked.length > 1 && ranked.at(-1)!.score! < ranked[0].score!
        ? ranked.at(-1)
        : undefined,
    skills,
  }
}

export function AimProfile({ session, history }: Props) {
  const profile = useMemo(() => aimProfile({ session, history }), [session, history])
  if (session.reviewOnly) return null
  return (
    <section className="card notes aimProfile" aria-label="Personal aim profile">
      <h2>Personal aim profile</h2>
      {!profile ? (
        <p>Analyze your own recordings to build a profile. Sample clips stay separate.</p>
      ) : (
        <>
          <p>
            {profile.clips} matching {profile.clips === 1 ? 'run' : 'runs'} at{' '}
            {sens(session.sensitivity)} · {profile.count} included · {profile.reviewed} confirmed or
            edited
          </p>
          <div className="profileStats">
            {profile.skills.map((skill) => (
              <div key={skill.name}>
                <span>{skill.name}</span>
                <strong>{skill.score === null ? '—' : skill.score + '%'}</strong>
                <small>{skill.count} measured</small>
              </div>
            ))}
          </div>
          <p>
            <strong>{profile.accuracy}% flick accuracy.</strong>{' '}
            {profile.delta !== null &&
              (profile.delta === 0
                ? 'This session matched your earlier average. '
                : `This session was ${Math.abs(profile.delta)} points ${profile.delta > 0 ? 'above' : 'below'} your earlier average. `)}
            {profile.focus ? (
              <>
                Your highest mark was {profile.best!.name.toLowerCase()}. Try{' '}
                <strong>{profile.focus.drill.name}</strong> for {profile.focus.drill.minutes} minutes to
                work on {profile.focus.name.toLowerCase()}.
              </>
            ) : profile.best ? (
              'The skills with enough measurements are tied.'
            ) : (
              'Skill comparisons need two runs of at least 15 flicks, 40 total and ten measurements per skill.'
            )}
          </p>
          {profile.focus && (
            <details>
              <summary>How to practice</summary>
              <p>{profile.focus.drill.how}</p>
            </details>
          )}
        </>
      )}
    </section>
  )
}

export function WarmupOptimizer({ session, history }: Props) {
  const plan = useMemo(() => warmupPlan(atSetting({ session, history })), [session, history])
  if (session.reviewOnly) return null
  return (
    <section className="card notes warmupOptimizer">
      <h2>Warm-up optimizer</h2>
      <p>Matching runs at {sens(session.sensitivity)} with at least 15 flicks. Each run counts once.</p>
      {plan.groups.length > 0 && (
        <div>
          {plan.groups.map((g) => (
            <div className="metric" key={g.label}>
              <span>{g.label}</span>
              <small>
                {g.clips} {g.clips === 1 ? 'run' : 'runs'} · {g.flicks} flicks
              </small>
              <b>{g.accuracy}%</b>
            </div>
          ))}
        </div>
      )}
      {plan.target && <strong className="warmupTarget">Retest · {plan.target.label}</strong>}
      <p>{plan.note}</p>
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
