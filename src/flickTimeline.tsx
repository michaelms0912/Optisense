import { useMemo } from 'react'
import { clock, colors, labels, preciseClock } from './data'
import type { AimEvent, Session } from './types'

// Use one SVG path per category instead of thousands of individual controls.
// The transparent slider supports touch and jumps to the nearest actual event.
export function FlickTimeline({
  session,
  event,
  select,
}: {
  session: Session
  event: AimEvent
  select: (e: AimEvent) => void
}) {
  const { events, duration } = session
  const paths = useMemo(() => {
    const paths = { over: '', under: '', accurate: '', excluded: '' }
    for (const e of events) {
      const key = e.ignored ? 'excluded' : e.outcome
      const y = key === 'over' ? 2 : key === 'under' ? 30 : key === 'accurate' ? 16 : 21
      paths[key] += 'M' + ((e.time / duration) * 1000).toFixed(2) + ' ' + y + 'v' + (e.ignored ? 4 : 12)
    }
    return Object.entries(paths)
  }, [events, duration])
  if (events.length < 2 || !duration) return null
  const description = (e: AimEvent) => (e.ignored ? 'Excluded' : labels[e.outcome])
  return (
    <div className="flickTimeline">
      <div>
        <b>Match timeline</b>
        <time>
          {preciseClock(event.time)} / {clock(duration)}
        </time>
      </div>
      <div className="trackLanes">
        <svg viewBox="0 0 1000 44" preserveAspectRatio="none" aria-hidden="true">
          {paths.map(([key, d]) => (
            <path
              key={key}
              d={d}
              stroke={key === 'excluded' ? '#999' : colors[key as AimEvent['outcome']]}
              strokeWidth="3"
              vectorEffect="non-scaling-stroke"
            />
          ))}
        </svg>
        <i style={{ left: (event.time / duration) * 100 + '%' }} />
        <input
          type="range"
          aria-label="Jump to flick"
          aria-valuetext={preciseClock(event.time) + ' ' + description(event)}
          min={0}
          max={duration}
          step="any"
          value={event.time}
          onKeyDown={(e) => {
            const delta = ['ArrowRight', 'ArrowUp'].includes(e.key)
              ? 1
              : ['ArrowLeft', 'ArrowDown'].includes(e.key)
                ? -1
                : 0
            if (delta) {
              e.preventDefault()
              const next = events[events.indexOf(event) + delta]
              if (next) select(next)
            }
          }}
          onChange={(e) => {
            const t = e.target.valueAsNumber
            const hit = events.reduce((a, b) => (Math.abs(t - a.time) < Math.abs(t - b.time) ? a : b))
            if (hit !== event) select(hit)
          }}
        />
      </div>
      <div>
        {(['over', 'accurate', 'under'] as const).map((key) => (
          <span key={key} style={{ color: colors[key] }}>
            {labels[key]}
          </span>
        ))}
        {events.some((e) => e.ignored) && <span>Excluded</span>}
      </div>
    </div>
  )
}
