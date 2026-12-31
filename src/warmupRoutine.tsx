import { useEffect, useState } from 'react'
import { clock } from './data'
import {
  advancePlan,
  durations,
  minutesByDrill,
  restorePlan,
  startPlan,
  type Timer,
} from './warmupTimer'

interface Drill {
  evidence?: string
  name: string
  how: string
}

const starter: Drill = {
  name: 'Find your pace',
  how: 'Alternate between two bots at a comfortable pace. Widen the gap after five clean stops.',
}

const retest: Drill = {
  name: 'Check the same drill',
  how: 'Record five or more attempts at the same distance and settings. Import the clip to compare.',
}

interface Props {
  drills: Drill[]
  storage: string
  trackable: boolean
  replacesComparison: boolean
  begin: (minutes: Timer['minutes'], started: number) => void
  reset: (started?: number) => void
}

function load(storage: string, pair: boolean) {
  try {
    return restorePlan(sessionStorage.getItem(storage), pair)
  } catch {
    return startPlan(5, pair)
  }
}

export function WarmupRoutine({ drills, storage, trackable, replacesComparison, begin, reset }: Props) {
  const steps = [
    ...(drills.length ? drills : [starter]),
    trackable
      ? retest
      : {
          ...retest,
          how: 'Repeat five attempts at the original distance. Check where you stop on each one. Comparisons need five included flicks in your own recording.',
        },
  ]
  const pair = drills.length === 2
  const [saved, save] = useState(() => load(storage, pair))
  const [now, setNow] = useState(Date.now)
  const { minutes, remaining, since } = advancePlan(saved, now)
  const running = since !== null
  const allotment = minutesByDrill(minutes, pair)
  const active = remaining.findIndex(Boolean)
  const complete = active < 0
  const left = remaining.reduce((a, b) => a + b, 0)
  const started = saved.startedAt !== undefined || left < minutes * 60000 || running
  const [temporary, setTemporary] = useState(false)
  useEffect(() => {
    if (!running) return
    const tick = () => setNow(Date.now())
    let interval: number | undefined
    const visible = () => {
      window.clearInterval(interval)
      if (document.hidden) return
      tick()
      interval = window.setInterval(tick, 1000)
    }
    visible()
    document.addEventListener('visibilitychange', visible)
    return () => {
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [running])

  function commit(next: Timer, stamp: number) {
    save(next)
    setNow(stamp)
    try {
      sessionStorage.setItem(storage, JSON.stringify(next))
      setTemporary(false)
    } catch {
      setTemporary(true)
    }
  }
  function restart(duration: Timer['minutes']) {
    if (started) reset(saved.startedAt)
    commit(startPlan(duration, pair), Date.now())
  }
  function toggle() {
    const stamp = Date.now()
    const current = advancePlan(saved, stamp)
    if (!current.remaining.some(Boolean)) {
      commit(current, stamp)
      return
    }
    if (!started) begin(minutes, stamp)
    commit(
      { ...current, startedAt: started ? saved.startedAt : stamp, since: running ? null : stamp },
      stamp,
    )
  }
  function check(index: number, checked: boolean) {
    const stamp = Date.now()
    const current = advancePlan(saved, stamp)
    const next = current.remaining.map((ms, i) =>
      index === i ? (checked ? 0 : allotment[i] * 60000) : ms,
    )
    if (!running && next.every((ms, i) => ms === allotment[i] * 60000)) {
      restart(minutes)
      return
    }
    if (!started) begin(minutes, stamp)
    commit(
      {
        ...current,
        remaining: next,
        startedAt: started ? saved.startedAt : stamp,
        since: next.some(Boolean) ? current.since : null,
      },
      stamp,
    )
  }

  return (
    <section className="practicePlan">
      <div className="cardtitle">
        <h2>{minutes}-minute warm-up</h2>
        <div className="planLengths" role="group" aria-label="Warm-up length">
          {durations.map((n) => (
            <button
              key={n}
              aria-pressed={n === minutes}
              disabled={running}
              onClick={() => {
                if (n !== minutes) restart(n)
              }}
            >
              {n} min
            </button>
          ))}
        </div>
      </div>
      <p>
        {drills.length
          ? 'Based on your lowest scores across at least five attempts per skill.'
          : 'Use this general drill until a skill scores below 100% over at least five attempts.'}{' '}
        {trackable && !started
          ? replacesComparison
            ? 'Starting this routine replaces your saved comparison.'
            : 'Start the timer or check a drill to set this clip as your baseline.'
          : trackable && !replacesComparison
            ? 'Reset the timer and start again to use this clip as a baseline.'
            : 'The timer advances automatically. You can also check off drills yourself.'}
      </p>
      <div className="routineClock">
        <span role="timer" aria-label="Time left in this drill">
          {clock(complete ? 0 : Math.ceil(remaining[active] / 1000))}
        </span>
        <div aria-live="polite">
          <strong>{complete ? 'Warm-up complete' : steps[active].name}</strong>
          <span>
            {remaining.filter((ms) => !ms).length} of {steps.length} done
          </span>
        </div>
        <div className="routineActions">
          {!complete && (
            <button className="btn primary" onClick={toggle}>
              {running ? 'Pause timer' : started ? 'Resume timer' : 'Start timer'}
            </button>
          )}
          {started && (
            <button className="link" onClick={() => restart(minutes)}>
              Reset timer
            </button>
          )}
        </div>
      </div>
      <div className="planProgress" aria-hidden="true">
        {allotment.map((mins, i) => (
          <span key={i} style={{ flex: mins }}>
            <i style={{ width: (1 - remaining[i] / (mins * 60000)) * 100 + '%' }} />
          </span>
        ))}
      </div>
      {temporary && (
        <p role="status">Browser storage is unavailable. Keep this page open for the timer.</p>
      )}
      {started && !running && !complete && (
        <p>Choosing another length resets this timer and checklist.</p>
      )}
      {steps.map((d, i) => (
        <label key={d.name} className={active === i && started ? 'currentDrill' : undefined}>
          <input
            type="checkbox"
            checked={remaining[i] === 0}
            onChange={(e) => check(i, e.currentTarget.checked)}
            aria-label={d.name}
          />
          <span>
            <strong>{d.name}</strong>
            {d.evidence && <small>{d.evidence}</small>}
            {d.how}
          </span>
          <b>{allotment[i]} min</b>
        </label>
      ))}
    </section>
  )
}
