import { useState } from 'react'
import { ChevronDown, CircleHelp } from 'lucide-react'
import { clock, colors, labels } from './data'
import type { AimEvent, Session } from './types'
import { summarize } from './optimizer'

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

// A fixed reference drawing, not a reconstruction of a particular player.
export function Head() {
  return (
    <g fill="#1c222a" stroke="#54606d" strokeWidth=".8" strokeLinejoin="round">
      <defs>
        <g id="half">
          <path d="M0 -108 L25 -104 46 -93 60 -76 68 -53 67 -25 64 -12 71 -19 77 -17 78 -3 72 16 63 24 58 24 53 52 43 64 42 85 60 102 93 114 149 131 181 163 H0Z" />
          <path
            d="M0 -108 17 -101 32 -89 44 -71 52 -50 50 -27 58 -17 64 -12 60 10 58 24 44 43 30 62 15 76 0 78
        M25 -104 32 -89 46 -93 44 -71 60 -76 52 -50 68 -53 50 -27 67 -25 58 -17 60 10 49 2 39 12 28 18 17 28 26 43 15 53 15 76 30 72 43 64 44 43 53 52
        M0 -101 17 -101 25 -104 M0 -90 32 -89 60 -76 M0 -74 44 -71 68 -53 M0 -53 52 -50 67 -25 M0 -35 32 -36 50 -27 60 -76
        M0 -108 0 -22 14 -29 32 -36 44 -71 M0 -22 10 -14 21 -21 36 -23 50 -15 49 2 45 19 44 43 26 43 30 62 43 64 M58 24 45 19 39 12 49 2 58 -17 M60 10 45 19 26 43 28 18 39 12
        M0 -9 10 -14 21 -6 33 -8 50 -15 36 -1 21 3 10 -3 0 -9 M10 -3 9 12 16 20 17 28 8 33 0 30 0 -9 M0 24 9 12 28 18 21 3 39 12 M0 24 16 20 8 33 8 39 17 28 M0 30 0 42 8 39 26 43 8 47 0 47 0 78 M0 54 15 53 8 47 M0 64 15 53 30 62 M0 42 26 43
        M64 -12 71 -10 72 5 63 17 58 24 M71 -10 77 -17 M72 5 78 -3 M63 17 60 10
        M0 78 17 81 30 72 42 85 23 104 0 122 0 78 M0 94 17 81 23 104 0 94 M17 81 43 64 M30 72 23 104 60 102 42 85 M60 102 33 120 0 122 18 142 33 120 93 114 112 137 33 120 61 153 M0 144 18 142 61 153 112 137 149 131 M93 114 61 153 M60 102 112 137 M132 160 112 137 181 163"
            fill="none"
          />
          <path
            d="M10 -14 21 -21 36 -23 50 -15 33 -8 21 -6 10 -3Z M9 12 16 20 8 33 0 30 0 24Z M26 43 44 43 30 62 15 76 15 53Z M52 -50 60 -76 68 -53 67 -25 50 -27Z M30 72 15 76 0 78 17 81 0 94 0 122 23 104 Z"
            fill="#10151c"
            opacity=".65"
          />
          <path
            d="M32 -89 17 -101 46 -93 44 -71Z M45 19 28 18 39 12 49 2Z M36 -23 14 -29 32 -36 50 -27Z M17 28 26 43 8 39Z M42 85 60 102 23 104Z"
            fill="#333d48"
          />
        </g>
      </defs>
      <use href="#half" />
      <use href="#half" transform="scale(-1 1)" />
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
  return (
    <section className="card heat">
      <div className="cardtitle">
        <h2>
          Flick heatmap{' '}
          <Hint text="Landing offsets relative to estimated head center. The drawing gives a sense of direction and does not show a hitbox. Select a point for its replay." />
        </h2>
        <Picker
          label="Flick direction"
          value={direction}
          options={['All directions', 'Left flicks', 'Right flicks']}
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
          <Head />
          <g fill="none" stroke="#8894a0" opacity=".5" strokeDasharray="3 5">
            <path d="M-370 0H370M0 -145V145" />
            <circle r="96" />
            <circle r="121" opacity=".55" />
          </g>
          <path
            fill="none"
            stroke="#88949d"
            strokeWidth="1.2"
            d="M-103 -67v-31h31 M103 -67v-31H72 M-103 67v31h31 M103 67v31H72"
          />
          {events.map((e, i) => {
            const [x, y] = position(e)
            return (
              <circle
                className="point"
                cx={x}
                cy={y}
                key={i}
                r={hover === e ? 5.5 : 2.85}
                stroke={hover === e ? 'white' : colors[e.outcome]}
                strokeOpacity=".25"
                strokeWidth="1.5"
                fill={colors[e.outcome]}
                fillOpacity={hover === e ? 1 : 0.52 + (i % 4) * 0.1}
                onClick={() => replay(e)}
                onMouseEnter={() => focus(e)}
              />
            )
          })}
          <path stroke="#101316" strokeWidth="4" d="M-10 0h20 M0 -10v20" pointerEvents="none" />
          <path stroke="white" strokeWidth="2" d="M-10 0h20 M0 -10v20" pointerEvents="none" />
        </svg>
        {hover && (
          <div className="mapTip" style={{ color: colors[hover.outcome] }}>
            {labels[hover.outcome]} · {clock(hover.time)} ↗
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

export function Spark({ data, color, id }: { data: number[]; color: string; id: string }) {
  if (data.length < 3) return null
  const line = path(data, 110, 33, Math.max(...data) + 1, Math.min(...data) - 1)
  return (
    <svg className="spark" viewBox="0 -2 110 45" preserveAspectRatio="none" aria-hidden>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop stopColor={color} stopOpacity=".28" />
          <stop offset="1" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={line + ' L110 43 H0 Z'} fill={'url(#' + id + ')'} />
      <path d={line} stroke={color} strokeWidth="1.9" fill="none" strokeLinejoin="round" />
    </svg>
  )
}

export function Performance({ session }: { session: Session }) {
  const [metric, setMetric] = useState('Accuracy')
  const [index, setIndex] = useState<number>()
  const key = metric === 'Accuracy' ? 'accurate' : metric === 'Tracking' ? 'tracking' : 'smoothness'
  const total = session.events.length
  const n = Math.min(22, Math.ceil(total / 7))
  const groups = Array.from({ length: n }, (_, i) =>
    session.events.slice(Math.floor((i * total) / n), Math.floor(((i + 1) * total) / n)),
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
        <p>Analyze at least 8 flicks to see a trend.</p>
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
                <stop stopColor="#baff62" stopOpacity=".28" />
                <stop offset="1" stopColor="#baff62" stopOpacity="0" />
              </linearGradient>
            </defs>
            <path d={line + ' L600 140 H0 Z'} fill="url(#trend)" />
            <path d={line} fill="none" stroke="#baff62" strokeWidth="2.25" strokeLinejoin="round" />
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
