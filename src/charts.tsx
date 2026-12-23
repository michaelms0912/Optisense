import { useState } from 'react'
import { ChevronDown, CircleHelp } from 'lucide-react'
import { clock, colors, labels } from './data'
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

export function Heatmap({ session, replay }: { session: Session; replay: (e: AimEvent) => void }) {
  const [direction, setDir] = useState('All directions')
  const [selected, setSelected] = useState<string>()
  const [hover, focus] = useState<AimEvent>()
  const events = session.events.filter(
    (e) =>
      (!selected || selected === e.outcome) &&
      (direction === 'All directions' || direction.toLowerCase().startsWith(e.direction)),
  )
  const scale = Math.min(
    5650,
    240 / Math.max(...events.map((e) => Math.abs(e.x)), 0.001),
    116 / Math.max(...events.map((e) => (Math.abs(e.y) * session.height) / session.width), 0.001),
  )
  const position = (e: AimEvent) => [e.x * scale, (e.y * scale * session.height) / session.width]
  const landing = hover && events.includes(hover) ? hover : undefined
  return (
    <section className="card heat">
      <div className="cardtitle">
        <h2>
          Flick heatmap{' '}
          <Hint text="Each point marks a flick landing relative to the estimated head center. The head is a visual reference. Hover to see the distance in pixels or select a point for its replay." />
        </h2>
        <Picker
          label="Flick direction"
          value={direction}
          options={['All directions', 'Left flicks', 'Right flicks', 'Upward flicks', 'Downward flicks']}
          change={(v) => {
            focus(undefined)
            setDir(v)
          }}
        />
      </div>
      <div className="plot" onMouseLeave={() => focus(undefined)}>
        <svg
          viewBox="-270 -131 540 262"
          aria-label={events.length + ' estimated flick landings'}
          role="img"
        >
          <g transform="scale(.8)" opacity=".78">
            <FlickTarget />
          </g>
          {landing && (
            <path
              d={'M0 0L' + position(landing).join(' ')}
              stroke={colors[landing.outcome]}
              strokeDasharray="3 3"
              strokeWidth="1"
              pointerEvents="none"
            />
          )}
          {events.map((e, i) => {
            const [x, y] = position(e)
            return (
              <circle
                className="point"
                cx={x}
                cy={y}
                key={i}
                r={landing === e ? 5.5 : 3.5}
                stroke={landing === e ? 'white' : '#080809'}
                strokeOpacity={landing === e ? 1 : 0.55}
                strokeWidth="1.5"
                fill={colors[e.outcome]}
                fillOpacity={landing === e ? 1 : 0.68 + (i % 4) * 0.09}
                onClick={() => replay(e)}
                onMouseEnter={() => focus(e)}
              />
            )
          })}
          <path stroke="#101316" strokeWidth="4" d="M-10 0h20 M0 -10v20" pointerEvents="none" />
          <path stroke="white" strokeWidth="2" d="M-10 0h20 M0 -10v20" pointerEvents="none" />
        </svg>
        {landing && (
          <div className="mapTip">
            <span style={{ color: colors[landing.outcome] }}>{labels[landing.outcome]}</span>
            {Math.round(Math.hypot(landing.x * session.width, landing.y * session.height))} px from
            center
            <time>{clock(landing.time)}</time>
          </div>
        )}
        {!events.length && <div className="mapTip">No matching flicks</div>}
      </div>
      <div className="legend">
        {(Object.keys(colors) as AimEvent['outcome'][]).map((o) => (
          <button
            key={o}
            aria-pressed={selected === o}
            className={selected && selected !== o ? 'dim' : ''}
            onClick={() => setSelected(selected === o ? undefined : o)}
          >
            <i style={{ background: colors[o] }} />
            {labels[o]}
          </button>
        ))}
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
  const [index, setIndex] = useState<number>()
  const key = metric === 'Accuracy' ? 'accurate' : metric === 'Tracking' ? 'tracking' : 'smoothness'
  // A hand-marked landing has an outcome, but no measured path.
  const events = key === 'accurate' ? session.events : session.events.filter((e) => e[key] != null)
  const total = events.length
  const n = Math.min(22, Math.ceil(total / 7))
  const groups = Array.from({ length: n }, (_, i) =>
    events.slice(Math.floor((i * total) / n), Math.floor(((i + 1) * total) / n)),
  )
  const data = groups.map((group) => summarize(group)[key])
  const line = path(data, 600, 140, 100, 0)
  const at = index === undefined ? null : groups[index]
  return (
    <section className="card trend">
      <div className="cardtitle">
        <h2>
          Session trend{' '}
          <Hint text="Each point groups consecutive flicks in time order. Hover over the graph for details." />
        </h2>
        <Picker
          label="Trend metric"
          value={metric}
          change={setMetric}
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
          onMouseMove={(e) => {
            const box = e.currentTarget.getBoundingClientRect()
            setIndex(
              Math.max(0, Math.min(n - 1, Math.round(((n - 1) * (e.clientX - box.left)) / box.width))),
            )
          }}
          onMouseLeave={() => setIndex(undefined)}
        >
          {[0, 25, 50, 75, 100].map((x) => (
            <div key={x} className="gridLine" style={{ bottom: x + '%' }}>
              <small>{x}</small>
            </div>
          ))}
          <svg viewBox="0 0 600 140" preserveAspectRatio="none">
            <defs>
              <linearGradient id="trend" x1="0" x2="0" y1="0" y2="1">
                <stop stopColor="var(--lime)" stopOpacity=".28" />
                <stop offset="1" stopColor="var(--lime)" stopOpacity="0" />
              </linearGradient>
            </defs>
            <path d={line + ' L600 140 H0 Z'} fill="url(#trend)" />
            <path d={line} fill="none" stroke="var(--lime)" strokeWidth="2.25" strokeLinejoin="round" />
          </svg>
          {[...new Set([0, ...[0.25, 0.5, 0.75].map((f) => Math.floor(f * (n - 1))), n - 1])].map(
            (i) => (
              <small key={i} style={{ left: (i / (n - 1)) * 100 + '%' }}>
                {clock(groups[i][0].time)}
              </small>
            ),
          )}
          {at && index !== undefined && (
            <div className="hoverLine" style={{ left: (index / (n - 1)) * 100 + '%' }}>
              <span style={index > n / 2 ? { right: 0 } : { left: 0 }}>
                {clock(at[0].time)} · {data[index]}
                {key === 'smoothness' ? '/100' : '%'}
              </span>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
