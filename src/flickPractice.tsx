import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import {
  comparableRounds,
  outcomes,
  practiceAngles,
  practiceReps,
  roundCue,
  roundStats,
  scoreClick,
  targetFor,
  type Attempt,
  type Rep,
  type Result,
  type Target,
} from './aimRound'
import { labels } from './data'
import { flickDirection } from './fixes'
import { Modal } from './modal'
import { timestamp } from './replayPairs'
import type { AimEvent, Session } from './types'

type Review = { replay: (event: AimEvent) => void }

function Angles({ reps }: { reps: Rep[] }) {
  return (
    <svg
      className="aimAngles"
      viewBox="0 0 460 280"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
    >
      <circle cx="230" cy="140" r="113" strokeDasharray="2 12.79" strokeWidth="9" />
      <path d="M0 140H460 M230 0V280" strokeWidth="2" />
      {reps.map((rep, i) => {
        const target = targetFor(rep, 460, 280, false)
        return (
          <g key={i} stroke="var(--lime)" strokeWidth="3">
            <path d={`M230 140L${target.x} ${target.y}`} opacity=".4" />
            <circle cx={target.x} cy={target.y} r="12" fill="var(--card)" />
          </g>
        )
      })}
      <circle cx="230" cy="140" r="9" fill="white" stroke="none" />
    </svg>
  )
}

export function FlickPractice({ session, replay }: { session: Session } & Review) {
  const angles = useMemo(() => practiceAngles(session), [session])
  const directions = useMemo(() => new Set(angles.map((r) => flickDirection(r.x, r.y))), [angles])
  const [focus, choose] = useState('')
  const selected = [...directions].find((d) => d === focus) ?? ''
  const reps = useMemo(() => practiceReps(angles, selected), [angles, selected])
  const [open, setOpen] = useState(false)
  if (!reps.length) return null
  const count = new Set(reps.map((r) => r.event)).size
  const noun = reps[0].event.outcome === 'accurate' ? 'flick' : 'miss'
  const source =
    count === 1 ? 'one recorded ' + noun : count + ' recorded ' + (noun === 'miss' ? 'misses' : 'flicks')
  return (
    <section className="aimLaunch">
      <Angles reps={reps} />
      <div>
        <h2>Flick practice</h2>
        <p>
          10 reps based on {source}.{' '}
          {count < 10 ? 'Repeat angles at different distances.' : 'Retry the ones you miss.'}
        </p>
      </div>
      <div className="aimControls">
        {directions.size > 1 && (
          <select
            aria-label="Practice direction"
            value={selected}
            onChange={(e) => choose(e.currentTarget.value)}
          >
            <option value="">All directions</option>
            {(['left', 'right', 'up', 'down'] as const)
              .filter((d) => directions.has(d))
              .map((d) => (
                <option key={d} value={d}>
                  {d[0].toUpperCase() + d.slice(1)} only
                </option>
              ))}
          </select>
        )}
        <button className="btn" aria-haspopup="dialog" onClick={() => setOpen(true)}>
          Practice these flicks
        </button>
      </div>
      {open && (
        <Modal title="Flick practice" close={() => setOpen(false)}>
          <Round key={session.updated ?? session.date} reps={reps} replay={replay} />
        </Modal>
      )}
    </section>
  )
}

type Live = Pick<Attempt, 'target' | 'height' | 'width' | 'pointer'> & { start: number }
function mark(target: Target) {
  return { left: target.x, top: target.y, width: 2 * target.radius, height: 2 * target.radius }
}

function Round({ reps, replay }: { reps: Rep[] } & Review) {
  const field = useRef<HTMLDivElement>(null)
  const [queue, setQueue] = useState(reps)
  const [attempts, setAttempts] = useState<Attempt[]>([])
  const [previous, remember] = useState<Attempt[]>([])
  const [live, aim] = useState<Live>()
  const [interrupted, interrupt] = useState(false)
  const stats = roundStats(attempts)
  const last = attempts.at(-1)
  const done = attempts.length === queue.length
  const rep = queue[attempts.length]

  // Only listen while a target is visible. Losing focus never costs a miss
  // and time spent outside the tab cannot appear in the round's median.
  useEffect(() => {
    if (!live) return
    function pause() {
      aim(undefined)
      interrupt(true)
    }
    window.addEventListener('blur', pause)
    window.addEventListener('resize', pause)
    document.addEventListener('visibilitychange', pause)
    return () => {
      window.removeEventListener('blur', pause)
      window.removeEventListener('resize', pause)
      document.removeEventListener('visibilitychange', pause)
    }
  }, [live])

  function start(pointer: string) {
    const { width, height } = field.current!.getBoundingClientRect()
    interrupt(false)
    aim({
      width,
      height,
      pointer,
      target: targetFor(rep, width, height, pointer === 'touch'),
      start: performance.now(),
    })
  }

  function shoot(e: PointerEvent<HTMLDivElement>) {
    if (!e.isPrimary || e.button !== 0 || !live || live.pointer !== e.pointerType) return
    const bounds = e.currentTarget.getBoundingClientRect()
    if (bounds.width !== live.width || bounds.height !== live.height) {
      aim(undefined)
      interrupt(true)
      return
    }
    const click = { x: e.clientX - bounds.left, y: e.clientY - bounds.top }
    const result = scoreClick(rep, live.target, click)
    setAttempts([
      ...attempts,
      { ...live, rep, click, result, ms: Math.round(performance.now() - live.start) },
    ])
    aim(undefined)
  }

  function restart(missesOnly: boolean) {
    if (queue === reps) remember(attempts)
    setQueue(missesOnly ? stats.misses.map((a) => a.rep) : reps)
    setAttempts([])
  }

  if (done)
    return (
      <Results
        attempts={attempts}
        restart={restart}
        replay={replay}
        previous={queue === reps && comparableRounds(previous, attempts) ? previous : undefined}
      />
    )

  const status = live
    ? 'Click the target'
    : interrupted
      ? 'Rep paused. Start it again.'
      : last
        ? outcomes[last.result] + ' · ' + last.ms + ' ms'
        : 'Click the center to start'
  return (
    <div className="aimRound">
      <div className="aimReadout">
        <span>
          Rep {attempts.length + 1} / {queue.length}
        </span>
        <strong role="status" data-result={!live && !interrupted ? last?.result : undefined}>
          {status}
        </strong>
        <span>
          {stats.hits} {stats.hits === 1 ? 'hit' : 'hits'}
        </span>
      </div>
      <div className="aimField" ref={field} onPointerDown={shoot}>
        <svg aria-hidden="true" width="100%" height="100%" fill="none" stroke="currentColor">
          <circle cx="50%" cy="50%" r="34%" strokeDasharray="2 9" />
          <circle cx="50%" cy="50%" r="17%" />
          <line x1="50%" x2="50%" y1="0" y2="100%" />
          <line x1="0" x2="100%" y1="50%" y2="50%" />
          <circle cx="50%" cy="50%" r="2" fill="currentColor" />
        </svg>
        {live ? (
          <span aria-hidden="true" className="aimTarget" style={mark(live.target)} />
        ) : (
          <>
            {last && !interrupted && (
              <svg
                className="aimImpact"
                width="100%"
                height="100%"
                viewBox={`0 0 ${last.width} ${last.height}`}
                aria-hidden="true"
                data-result={last.result}
              >
                <line
                  x1="50%"
                  y1="50%"
                  x2={last.target.x}
                  y2={last.target.y}
                  stroke="currentColor"
                  opacity=".5"
                  strokeDasharray="4 4"
                />
                <circle
                  cx={last.target.x}
                  cy={last.target.y}
                  r={last.target.radius}
                  strokeWidth="2"
                  fill="none"
                  stroke="var(--lime)"
                />
                <line
                  x1={last.target.x}
                  y1={last.target.y}
                  x2={last.click.x}
                  y2={last.click.y}
                  stroke="currentColor"
                />
                <circle cx={last.click.x} cy={last.click.y} r="4.5" fill="currentColor" stroke="#000" />
              </svg>
            )}
            <button
              className="aimOrigin"
              aria-label="Start rep"
              onPointerDown={(e) => {
                if (e.isPrimary && e.button === 0) start(e.pointerType)
              }}
              onClick={(e) => {
                if (e.detail === 0) start('mouse')
              }}
            >
              <svg
                width="24"
                height="24"
                viewBox="0 0 24 24"
                aria-hidden="true"
                stroke="currentColor"
                strokeWidth="2"
              >
                <path d="M12 2v7m0 6v7M2 12h7m6 0h7" />
              </svg>
            </button>
          </>
        )}
      </div>
      <div className="aimSteps" aria-hidden="true">
        {queue.map((_, i) => (
          <i key={i} data-result={attempts[i]?.result} />
        ))}
      </div>
      <p>Click the center cross, then the target. Return to the cross for each rep.</p>
      <small>
        This uses your normal pointer and scaled distances. Practice scores stay separate from your
        sensitivity recommendation.
      </small>
    </div>
  )
}

// Keep both the click and the target in view, even for a wide miss.
function Landing({ attempt }: { attempt: Attempt }) {
  const { click, target, result } = attempt
  const x = click.x - target.x
  const y = click.y - target.y
  const scale = 31 / Math.max(target.radius * 1.4, Math.abs(x), Math.abs(y))
  return (
    <svg
      className="aimLanding"
      width="76"
      height="76"
      viewBox="-38 -38 76 76"
      data-result={result}
      aria-hidden="true"
    >
      <path d="M-38 0H38 M0 -38V38" stroke="var(--line)" />
      <circle
        cx="0"
        cy="0"
        r={Math.max(1, target.radius * scale)}
        fill="none"
        stroke="var(--lime)"
        strokeWidth="1.5"
      />
      <line x1="0" y1="0" x2={x * scale} y2={y * scale} stroke="currentColor" />
      <circle cx={x * scale} cy={y * scale} r="4" fill="currentColor" stroke="#000" />
    </svg>
  )
}

const short: Record<Result, string> = { hit: 'Hit', over: 'Past', under: 'Short', side: 'Off line' }

function Results({
  attempts,
  previous,
  restart,
  replay,
}: Review & {
  attempts: Attempt[]
  previous?: Attempt[]
  restart: (missesOnly: boolean) => void
}) {
  const [index, select] = useState(() =>
    Math.max(
      0,
      attempts.findIndex((a) => a.result !== 'hit'),
    ),
  )
  const { hits, median, misses } = roundStats(attempts)
  const last = previous && roundStats(previous)
  const chosen = attempts[index]
  const event = chosen.rep.event
  return (
    <div className="aimRound aimResults">
      <div role="status">
        <div className="aimScore">
          <strong>
            {hits}/{attempts.length}
          </strong>{' '}
          on target <span>{median} ms median click time</span>
        </div>
        {last && (
          <small>
            Previous round · {last.hits}/10 on target · {last.median} ms median
          </small>
        )}
        <p>{roundCue(attempts)}</p>
      </div>
      <div className="aimPicks" role="group" aria-label="Inspect a rep">
        {attempts.map((a, i) => (
          <button key={i} aria-pressed={i === index} data-result={a.result} onClick={() => select(i)}>
            <span>{i + 1}</span>
            {short[a.result]}
          </button>
        ))}
      </div>
      <div className="aimSource">
        <Landing attempt={chosen} />
        <div aria-live="polite">
          <strong>
            Rep {index + 1} · {outcomes[chosen.result]}
          </strong>
          <p>
            {chosen.ms} ms ·{' '}
            {Math.round(Math.hypot(chosen.click.x - chosen.target.x, chosen.click.y - chosen.target.y))}{' '}
            px from center
          </p>
          <p>
            Original · {timestamp(event.time)} · {labels[event.outcome]}
          </p>
        </div>
        <button className="link" onClick={() => replay(event)}>
          Review original
        </button>
      </div>
      <div className="aimAgain">
        {!!misses.length && (
          <button className="btn primary" onClick={() => restart(true)}>
            Retry misses
          </button>
        )}
        <button className={misses.length ? 'btn' : 'btn primary'} onClick={() => restart(false)}>
          Repeat all
        </button>
      </div>
    </div>
  )
}
