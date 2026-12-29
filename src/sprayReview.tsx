import { useMemo, useState, type Ref } from 'react'
import { preciseClock } from './data'
import { MIN_SPRAY, position, readSpray, type SprayPoint, type spraySets, type Spray } from './spray'
import type { Shot } from './types'
import './spray.css'

type Sets = ReturnType<typeof spraySets>
type Reading = ReturnType<typeof readSpray>

function Path({ reading, active }: { reading: Reading; active: number }) {
  const { segments, points } = reading
  // Same scale on both axes. The central circle always spans one head radius.
  let scale = 45
  for (const p of points) if (p) scale = Math.min(scale, 158 / Math.abs(p.x), 90 / Math.abs(p.y))
  const x = (p: SprayPoint) => p.x * scale
  const y = (p: SprayPoint) => -p.y * scale
  const selected = points[active]
  return (
    <figure className="sprayPath">
      <svg
        viewBox="-185 -112 370 224"
        aria-label="Crosshair at each shot relative to the center of the head"
        role="img"
      >
        <path d="M-173 0H173 M0 -101V101" stroke="#ffffff30" strokeDasharray="3 4" />
        <circle
          r={scale}
          fill="var(--lime)"
          fillOpacity=".065"
          stroke="var(--lime)"
          strokeOpacity=".65"
          strokeDasharray="4 3"
        />
        <path d="M-4 0H4 M0 -4V4" stroke="var(--lime)" />
        <text x="-169" y="-90">
          High
        </text>
        <text x="-169" y="99">
          Low
        </text>
        {!reading.measured && (
          <text x="0" y="75" textAnchor="middle">
            No head positions measured
          </text>
        )}
        {segments.map((group) => (
          <polyline
            key={group[0].index}
            points={group.map((p) => x(p) + ',' + y(p)).join(' ')}
            fill="none"
            stroke="#cfced4"
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
        ))}
        {points.map(
          (p) =>
            p && (
              <circle
                key={p.index}
                cx={x(p)}
                cy={y(p)}
                r={3.8}
                fill={p.aligned ? 'var(--lime)' : '#f7f7fa'}
                stroke="#19191c"
                strokeWidth="1.3"
              >
                <title>{'Shot ' + (p.index + 1) + ' · ' + position(p)}</title>
              </circle>
            ),
        )}
        {selected && (
          <g transform={'translate(' + x(selected) + ' ' + y(selected) + ')'}>
            <circle r="8" fill="none" stroke="var(--lime)" strokeWidth="1.6" />
            <circle r="3" fill="var(--lime)" />
          </g>
        )}
      </svg>
      <figcaption>
        <span>Shot {active + 1}</span>
        {selected ? position(selected) : 'No head marker'}
      </figcaption>
    </figure>
  )
}

function brief(p?: SprayPoint) {
  if (!p) return 'No ring'
  if (p.aligned) return 'Inside'
  if (Math.abs(p.x) > Math.abs(p.y)) return p.x < 0 ? 'Left' : 'Right'
  return p.y < 0 ? 'Low' : 'High'
}

export function SprayNavigator({
  run,
  shotTime,
  open,
  back,
}: {
  run: Spray
  shotTime: number
  open: (shot: Shot) => void
  back: () => void
}) {
  const index = run.shots.findIndex((s) => s.time === shotTime)
  if (index < 0) return null
  return (
    <div className="sprayNavigator" role="group" aria-label="Spray playback">
      <span aria-live="polite">
        Shot {index + 1} of {run.shots.length} · {preciseClock(shotTime)}
      </span>
      <button className="link" onClick={back}>
        Back to pattern
      </button>
      <button className="smallBtn" disabled={!index} onClick={() => open(run.shots[index - 1])}>
        Previous shot
      </button>
      <button
        className="smallBtn"
        disabled={index === run.shots.length - 1}
        onClick={() => open(run.shots[index + 1])}
      >
        Next shot
      </button>
    </div>
  )
}

export function SprayReview({
  sets,
  aspect,
  open,
  attached,
  cursor,
  ref,
}: {
  sets: Sets
  aspect: number
  open: (run: Spray, shot: Shot) => void
  attached: boolean
  cursor: { time: number; spray?: Spray }
  ref?: Ref<HTMLElement>
}) {
  const [choice, choose] = useState<keyof Sets>()
  const source = choice && sets[choice].length ? choice : sets.marks.length ? 'marks' : 'estimates'
  const runs = sets[source]
  const readings = useMemo(() => runs.map((run) => readSpray(run, aspect)), [runs, aspect])
  const [selection, select] = useState<{ start: number; target: number }>()
  const [preview, previewShot] = useState<number>()
  // Start with the longest supported stretch, which may not be the longest
  // spray. Keep an explicit selection stable when editing other shots.
  const selected = runs.findIndex(
    (r) => r.shots[0].time === selection?.start && r.event.time === selection.target,
  )
  const index =
    selected >= 0
      ? selected
      : readings.reduce((best, r, i) => (r.best.length > readings[best].best.length ? i : best), 0)
  const run = runs[index]
  const reading = readings[index]
  if (!run)
    return (
      <section className="sprayReview" ref={ref} tabIndex={-1} aria-label="Spray control">
        <h2>Spray control</h2>
        <p>
          No spray matched a target in this clip. Optisense looks for four or more ammo drops up to 250
          ms apart on the standard 16:9 HUD.
        </p>
        <p>
          To check a sequence yourself, pause on the first shot and choose <b>Mark first bullet</b>.
          Choose <b>Spray</b> for the next shots and use <b>Add shot</b>. Click the head before marking
          any frame where the ring is missing.
        </p>
      </section>
    )
  const { best, measured, aligned, finding, points } = reading
  const start = run.shots[0].time
  const pinned = run === cursor.spray ? run.shots.findIndex((s) => s.time === cursor.time) : -1
  const active =
    preview !== undefined && run.shots[preview] ? preview : pinned >= 0 ? pinned : finding.focus
  const shot = run.shots[active]
  const point = points[active]
  const duration = Math.round((run.shots.at(-1)!.time - start) * 1000)
  const within = best.length > 0 && best.length < points.length
  function jump(i: number) {
    const chosen = run.shots[i]
    previewShot(undefined)
    select({ start, target: run.event.time })
    open(run, chosen)
  }
  return (
    <section className="sprayReview" ref={ref} tabIndex={-1} aria-label="Spray control">
      <div className="duelTags">
        <h2>Spray control</h2>
        {sets.marks.length > 0 && sets.estimates.length > 0 ? (
          <select
            aria-label="Spray source"
            value={source}
            onChange={(e) => {
              choose(e.target.value as keyof Sets)
              select(undefined)
            }}
          >
            <option value="estimates">Ammo estimates</option>
            <option value="marks">My marks</option>
          </select>
        ) : (
          <span>{source === 'marks' ? 'My marks' : 'Ammo estimates'}</span>
        )}
        {runs.length > 1 ? (
          <select
            aria-label="Spray to review"
            value={index}
            onChange={(e) => {
              const next = runs[Number(e.target.value)]
              select({ start: next.shots[0].time, target: next.event.time })
            }}
          >
            {runs.map((r, i) => (
              <option key={i} value={i}>
                {i + 1} of {runs.length} · {preciseClock(r.shots[0].time)} · {r.shots.length} shots
              </option>
            ))}
          </select>
        ) : (
          <span>
            {preciseClock(start)} · {run.shots.length} shots
          </span>
        )}
      </div>
      <div className="sprayPlot">
        <Path reading={reading} active={active} />
        <div className="sprayFinding" aria-live="polite">
          <p>
            {duration} ms · {measured} of {points.length} measured
            {measured > 0 && ' · ' + aligned + ' inside the ring'}
          </p>
          <h3>{finding.title}</h3>
          {within && best.length >= MIN_SPRAY && (
            <small>
              Based on shots {best[0].index + 1}–{best.at(-1)!.index + 1} only
            </small>
          )}
          <p>{finding.detail}</p>
          <p>{finding.tip}</p>
          <button className="link" onClick={() => jump(finding.focus)}>
            Review shot {finding.focus + 1} at {preciseClock(run.shots[finding.focus].time)}{' '}
            <span aria-hidden>→</span>
          </button>
        </div>
      </div>
      <div className="spraySteps" role="group" aria-label="Jump to a shot">
        {run.shots.map((s, i) => (
          <button
            key={i}
            aria-current={active === i ? 'true' : undefined}
            aria-label={
              'Shot ' +
              (i + 1) +
              ' at ' +
              preciseClock(s.time) +
              ' · ' +
              (points[i] ? position(points[i]) : 'No head marker')
            }
            title={preciseClock(s.time) + ' · ' + (points[i] ? position(points[i]) : 'No head marker')}
            onPointerEnter={(e) => {
              if (e.pointerType === 'mouse') previewShot(i)
            }}
            onPointerLeave={() => previewShot(undefined)}
            onFocus={() => previewShot(i)}
            onBlur={() => previewShot(undefined)}
            onClick={() => jump(i)}
          >
            <span>{i + 1}</span>
            {brief(points[i])}
          </button>
        ))}
      </div>
      <p className="sprayReadout">
        {preciseClock(shot.time)} · {point?.source ?? 'Timing only'} ·{' '}
        {active === 0
          ? 'First shot.'
          : Math.round((shot.time - start) * 1000) + ' ms after the first shot.'}{' '}
        {attached
          ? 'Select a shot to pause on its frame.'
          : 'Choose the recording above to see the frames.'}
      </p>
      <p>
        The dots show crosshair position relative to the head. One r is the ring radius. Gaps break the
        line. Movement and recoil can both shift the aim. The recording can’t confirm bullet impacts.
      </p>
    </section>
  )
}
