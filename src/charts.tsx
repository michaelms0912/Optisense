import { useMemo, useState } from 'react'
import { ChevronDown, CircleHelp } from 'lucide-react'
import { clock, colors, labels, preciseClock } from './data'
import { flickStart } from './fixes'
import { estimateHead } from './trace'
import type { AimEvent, Session } from './types'
import { summarize } from './optimizer'

const target = new URL('./target.webp', import.meta.url).href

export function Hint({ text }: { text: string }) {
  return (
    <span tabIndex={0} aria-label={text} role="note" className="hint">
      <CircleHelp size={15} />
      <span>{text}</span>
    </span>
  )
}

export function Picker({
  value,
  options,
  change,
  label,
}: {
  value: string
  options: string[]
  change: (value: string) => void
  label: string
}) {
  return (
    <span className="picker">
      <select aria-label={label} value={value} onChange={(e) => change(e.target.value)}>
        {options.map((o) => (
          <option key={o}>{o}</option>
        ))}
      </select>
      <ChevronDown size={14} />
    </span>
  )
}

// The same fixed reference sits behind measured positions in both views.
export function FlickTarget() {
  return (
    <g fill="none" stroke="#696a6e" strokeWidth=".8" pointerEvents="none">
      <image href={target} x="-172" y="-145" width="344" height="344" opacity=".82" />
      <path d="M-510 0H510M0 -240V240" strokeDasharray="2 6" />
      <circle r="138" opacity=".45" />
      <circle r="149" strokeDasharray="1 7" />
      <path d="M-110 -96v-36h36M110 -96v-36h-36M-110 96v36h36M110 96v36h-36" stroke="#dadbdf" />
    </g>
  )
}

// The crosshair is fixed in the recording. Invert the tracked head motion
// to show its path relative to the target, ending at the first landing.
function landingPath(event: AimEvent, scale: number, aspect: number) {
  if (event.added || !event.trace) return
  const start = flickStart(event)
  if (!start) return
  const samples = event.trace.filter((p) => p.time >= start.time && p.time <= event.time + 0.001)
  if (samples.length < 3 || Math.abs(samples.at(-1)!.time - event.time) > 0.001) return
  // Use the replay's gap policy. Never draw through a missing stretch of footage.
  if (samples.some((p, i) => i && !estimateHead(event, (samples[i - 1].time + p.time) / 2))) return
  return samples
    .map((p, i) => (i ? 'L' : 'M') + (0.5 - p.x) * scale + ' ' + (0.5 - p.y) * scale * aspect)
    .join(' ')
}

export function Heatmap({ session, replay }: { session: Session; replay: (e: AimEvent) => void }) {
  const [direction, setDir] = useState('All directions')
  const [selected, setSelected] = useState<AimEvent['outcome']>()
  const [cursor, setCursor] = useState(0)
  const aspect = session.height / session.width
  const { events, scale } = useMemo(() => {
    const events = session.events.filter(
      (e) =>
        (!selected || selected === e.outcome) &&
        (direction === 'All directions' || direction.toLowerCase().startsWith(e.direction)),
    )
    let scale = 5650
    for (const e of events) scale = Math.min(scale, 240 / Math.abs(e.x), 116 / Math.abs(e.y * aspect))
    return { events, scale }
  }, [session.events, direction, selected, aspect])
  // A long recording can have thousands of points. Only the selected path
  // and its marker need to change as the pointer moves between landings.
  const points = useMemo(
    () =>
      events.map((e, i) => (
        <circle
          className="point"
          cx={e.x * scale}
          cy={e.y * scale * aspect}
          key={e.time}
          r="3.8"
          stroke="#080809"
          strokeOpacity=".55"
          strokeWidth="1.5"
          fill={colors[e.outcome]}
          fillOpacity=".82"
          onClick={() => replay(e)}
          onMouseEnter={() => setCursor(i)}
        />
      )),
    [events, scale, aspect, replay],
  )
  // A sync can replace this recording with a shorter set of included flicks.
  const index = cursor < events.length ? cursor : 0
  const landing = events[index]
  const filterable = session.events.length > 1 || !!selected || direction !== 'All directions'
  const trace = landing && landingPath(landing, scale, aspect)
  function move(step: number) {
    setCursor((index + step + events.length) % events.length)
  }
  return (
    <section className="card heat">
      <div className="cardtitle">
        <h2>
          Flick heatmap{' '}
          <Hint text="Each dot marks where your crosshair landed relative to the estimated head center. The line shows the selected flick when consecutive frames are available. Select a dot to open its replay." />
        </h2>
        {filterable && (
          <>
            <Picker
              label="Flick direction"
              value={direction}
              options={[
                'All directions',
                'Left flicks',
                'Right flicks',
                'Upward flicks',
                'Downward flicks',
              ]}
              change={(v) => {
                setCursor(0)
                setDir(v)
              }}
            />
            <div className="legend">
              {(Object.keys(colors) as AimEvent['outcome'][]).map((o) => (
                <button
                  key={o}
                  aria-pressed={selected === o}
                  className={selected && selected !== o ? 'dim' : ''}
                  onClick={() => {
                    setSelected(selected === o ? undefined : o)
                    setCursor(0)
                  }}
                >
                  <i style={{ background: colors[o] }} />
                  {labels[o]}
                </button>
              ))}
            </div>
          </>
        )}
      </div>
      <div className="plot">
        <svg
          viewBox="-270 -131 540 262"
          aria-label={events.length + ' estimated flick landings'}
          role="img"
        >
          <g transform="scale(.8)" opacity=".78">
            <FlickTarget />
          </g>
          {trace && (
            <path
              className="flickPath"
              key={landing.time}
              d={trace}
              stroke={colors[landing.outcome]}
              fill="none"
              pathLength="1"
              strokeWidth="1.5"
              strokeLinejoin="round"
              pointerEvents="none"
            />
          )}
          {points}
          <path stroke="#101316" strokeWidth="4" d="M-10 0h20 M0 -10v20" pointerEvents="none" />
          <path stroke="white" strokeWidth="2" d="M-10 0h20 M0 -10v20" pointerEvents="none" />
          {landing && (
            <circle
              cx={landing.x * scale}
              cy={landing.y * scale * aspect}
              r="7.5"
              stroke={colors[landing.outcome]}
              strokeWidth="1.25"
              fill="none"
              pointerEvents="none"
            />
          )}
        </svg>
      </div>
      <div className="flickBrowser">
        {landing ? (
          <>
            {events.length > 1 && (
              <div className="flickPager">
                <button aria-label="Previous flick" onClick={() => move(-1)}>
                  ←
                </button>
                <span>
                  {index + 1} / {events.length}
                </span>
                <button aria-label="Next flick" onClick={() => move(1)}>
                  →
                </button>
              </div>
            )}
            <div className="flickInfo" aria-live="polite" aria-atomic="true">
              <b style={{ color: colors[landing.outcome] }}>{labels[landing.outcome]}</b>
              <span>{landing.flickMs} ms</span>
              <span>
                {Math.round(Math.hypot(landing.x * session.width, landing.y * session.height))} px from
                center
              </span>
            </div>
            <button className="link" onClick={() => replay(landing)}>
              Replay <time>{preciseClock(landing.time)}</time>
            </button>
          </>
        ) : (
          <>
            <span role="status">No matching flicks</span>
            <button
              className="link"
              onClick={() => {
                setSelected(undefined)
                setDir('All directions')
                setCursor(0)
              }}
            >
              Clear filters
            </button>
          </>
        )}
      </div>
    </section>
  )
}

function path(data: number[], w: number, h: number, max: number, min: number) {
  const x = (i: number) => (i * w) / Math.max(1, data.length - 1)
  const y = (v: number) => h - ((v - min) / (max - min || 1)) * h
  return data.map((v, i) => (i ? 'L' : 'M') + x(i) + ',' + y(v)).join(' ')
}

export function Performance({ session }: { session: Session }) {
  const [metric, setMetric] = useState('Accuracy')
  const [cursor, setCursor] = useState<number>()
  const key = metric === 'Accuracy' ? 'accurate' : metric === 'Tracking' ? 'tracking' : 'smoothness'
  const { groups, data, line, n } = useMemo(() => {
    // A hand-marked landing has an outcome, but no measured path.
    const events = key === 'accurate' ? session.events : session.events.filter((e) => e[key] != null)
    const total = events.length
    const n = Math.min(22, Math.ceil(total / 7))
    const groups = Array.from({ length: n }, (_, i) =>
      events.slice(Math.floor((i * total) / n), Math.floor(((i + 1) * total) / n)),
    )
    const data = groups.map((group) => summarize(group)[key])
    const line = path(data, 600, 140, 100, 0)
    return { groups, data, line, n }
  }, [session.events, key])
  const index = cursor !== undefined && cursor < n ? cursor : undefined
  const describe = (i: number) =>
    clock(groups[i][0].time) + ' · ' + data[i] + (key === 'smoothness' ? '/100' : '%')
  return (
    <section className="card trend">
      <div className="cardtitle">
        <h2>
          Session trend{' '}
          <Hint text="Each point groups consecutive flicks in time order. Hover or use the arrow keys to inspect a group." />
        </h2>
        <Picker
          label="Trend metric"
          value={metric}
          change={(value) => {
            setCursor(undefined)
            setMetric(value)
          }}
          options={['Accuracy', 'Smoothness', 'Tracking']}
        />
      </div>
      {n < 2 ? (
        <p>
          {key === 'accurate'
            ? 'Analyze at least 8 flicks to see a trend.'
            : 'This trend needs at least 8 automatically detected flicks.'}
        </p>
      ) : (
        <div
          className="graph"
          tabIndex={0}
          role="slider"
          aria-label={metric + ' by group of flicks'}
          aria-valuemin={1}
          aria-valuemax={n}
          aria-valuenow={(index ?? 0) + 1}
          aria-valuetext={describe(index ?? 0)}
          onFocus={() => setCursor(index ?? 0)}
          onBlur={() => setCursor(undefined)}
          onKeyDown={(e) => {
            const i = index ?? 0
            if (e.key === 'Home') setCursor(0)
            else if (e.key === 'End') setCursor(n - 1)
            else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') setCursor(Math.max(0, i - 1))
            else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') setCursor(Math.min(n - 1, i + 1))
            else return
            e.preventDefault()
          }}
          onMouseMove={(e) => {
            const box = e.currentTarget.getBoundingClientRect()
            setCursor(
              Math.max(0, Math.min(n - 1, Math.round(((n - 1) * (e.clientX - box.left)) / box.width))),
            )
          }}
          onMouseLeave={(e) => {
            if (!e.currentTarget.matches(':focus-visible')) setCursor(undefined)
          }}
        >
          {[0, 25, 50, 75, 100].map((x) => (
            <div key={x} className="gridLine" style={{ bottom: x + '%' }}>
              <small>{x}</small>
            </div>
          ))}
          <svg key={key} viewBox="0 0 600 140" preserveAspectRatio="none">
            <path
              d={line}
              fill="none"
              stroke="var(--lime)"
              strokeWidth="2"
              vectorEffect="non-scaling-stroke"
              strokeLinejoin="round"
            />
          </svg>
          {data.map((value, i) => (
            <i
              key={i}
              className="trendDot"
              data-active={i === index}
              style={{ left: (i / (n - 1)) * 100 + '%', bottom: value + '%' }}
            />
          ))}
          {[...new Set([0, ...[0.25, 0.5, 0.75].map((f) => Math.floor(f * (n - 1))), n - 1])].map(
            (i) => (
              <small key={i} style={{ left: (i / (n - 1)) * 100 + '%' }}>
                {clock(groups[i][0].time)}
              </small>
            ),
          )}
          {index !== undefined && (
            <div className="hoverLine" style={{ left: (index / (n - 1)) * 100 + '%' }}>
              <span style={index >= n / 2 ? { right: 0 } : { left: 0 }}>{describe(index)}</span>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
