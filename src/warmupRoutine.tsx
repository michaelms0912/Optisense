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
  how: 'Alternate between two range bots. Start at a pace that lets you stop on each head. Increase the gap when five stops in a row feel easy.',
}

const retest: Drill = {
  name: 'Check the same drill',
  how: 'Record at least five attempts with the original settings and target distances. Import the clip and open Practice to check your results.',
}

interface Props {
  drills: Drill[]
  storage: string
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

export function WarmupRoutine({ drills, storage, begin, reset }: Props) {
  const steps = [...(drills.length ? drills : [starter]), retest]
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
          ? 'These drills target your lowest scores from at least five attempts each.'
          : 'Try a general routine until a skill scores below 100% across at least five attempts.'}{' '}
        The timer moves through each drill automatically. You can also tick them off at your own pace.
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
