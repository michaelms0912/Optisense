import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Head } from './charts'
import { colors, labels, sens } from './data'
import type { Outcome, Settings } from './types'
import events from './sample-events.json'
import mouse from './mouse.webp'

export function jumpTo(id: string) {
  const target = document.getElementById(id)
  target?.focus({ preventScroll: true })
  target?.scrollIntoView({
    behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
  })
}

const sections = [
  ['home', 'Overview'],
  ['breakdown', 'Flick breakdown'],
  ['session', 'New session'],
]

export function SiteNav({ active, showGuide }: { active: boolean; showGuide: () => void }) {
  return (
    <nav className="siteNav" aria-label="Explore Optisense">
      {sections.map(([id, label]) => (
        <button key={id} disabled={active && id !== 'session'} onClick={() => jumpTo(id)}>
          {label}
        </button>
      ))}
      <button onClick={showGuide}>Guide</button>
    </nav>
  )
}

function MouseSetup({ settings, edit }: { settings: Settings; edit: () => void }) {
  return (
    <div className="mouseSetup">
      <img src={mouse} alt="" width="1536" height="1024" fetchPriority="high" />
      <svg aria-hidden="true" viewBox="0 0 900 600" fill="none">
        <path d="M490 156L562 84H646 M391 381L317 455H228" stroke="white" strokeOpacity=".63" />
        {[
          [490, 156],
          [391, 381],
        ].map(([x, y]) => (
          <g key={x} transform={`translate(${x} ${y})`}>
            <circle r="10" stroke="var(--lime)" />
            <circle r="4" fill="var(--lime)" />
          </g>
        ))}
      </svg>
      <button className="dpiTag" onClick={edit} title="Edit mouse DPI">
        {settings.dpi} <span>DPI</span>
      </button>
      <button className="sensTag" onClick={edit} title="Edit in-game sensitivity">
        {sens(settings.sensitivity)} <span>Sens</span>
      </button>
    </div>
  )
}

const descriptions = {
  over: 'The crosshair passed the head before it stopped. Check if you overshoot in both directions before lowering sensitivity.',
  under:
    'The crosshair stopped short of the head. Look for a second small movement to finish the flick.',
  accurate:
    'The crosshair stopped inside the estimated head area. A well-placed flick can still miss if you shoot too early.',
}
const outcomes: Outcome[] = ['over', 'under', 'accurate']

// Measurements come from the same worker as the dashboard (tools/sample-events.mjs).
// Keep the head fixed and invert the target's motion to draw the aim path.
function Breakdown() {
  const [index, setIndex] = useState(0)
  const event = events[index]
  const outcome = event.outcome as Outcome
  const color = colors[outcome]
  const width = 960
  const scale = Math.min(width * 3.3, 335 / Math.max(...event.trace.map((p) => Math.abs(0.5 - p.x))))
  const points = event.trace.map((p) => [(0.5 - p.x) * scale, ((0.5 - p.y) * scale * 9) / 16])
  const [x, y] = points.at(-1)!
  const distance = Math.round(Math.hypot(event.x * width, event.y * 540))
  function move(step: number) {
    setIndex((i) => (i + step + events.length) % events.length)
  }
  return (
    <section id="breakdown" className="breakdown" tabIndex={-1} aria-labelledby="breakTitle">
      <div className="siteWidth">
        <div className="exampleBar">
          <h2 id="breakTitle">Flick breakdown</h2>
          <div className="examples" role="group" aria-label="Example outcome">
            {outcomes.map((type) => (
              <button
                key={type}
                aria-pressed={type === outcome}
                onClick={() => setIndex(events.findIndex((row) => row.outcome === type))}
              >
                <i style={{ background: colors[type] }} />
                {labels[type]}
              </button>
            ))}
          </div>
        </div>
        <div className="illustration">
          <div className="pathDemo">
            <svg
              viewBox="-360 -147 720 294"
              role="img"
              aria-label={`Flick to the ${event.direction}. Crosshair landed ${distance} pixels from the center of the head.`}
            >
              <g stroke="#252729" fill="none" strokeWidth=".8">
                {Array.from({ length: 17 }, (_, i) => (
                  <path key={i} d={`M${(i - 8) * 40} -147v294`} />
                ))}
                {Array.from({ length: 7 }, (_, i) => (
                  <path key={i} d={`M-360 ${(i - 3) * 40}h720`} />
                ))}
              </g>
              <path d="M-360 0H360M0 -147V147" stroke="#777" strokeDasharray="2 6" />
              <g transform="scale(.78)" opacity=".8">
                <Head />
              </g>
              <circle
                r={event.trace.at(-1)!.radius * scale}
                fill="none"
                stroke="white"
                strokeOpacity=".8"
                strokeDasharray="3 4"
              />
              <path
                d="M-81 -57v-32h32M81 -57v-32h-32M-81 57v32h32M81 57v32h-32"
                fill="none"
                stroke="#929697"
              />
              <g stroke={color} fill="none" strokeWidth="2">
                <polyline points={points.map((p) => p.join(',')).join(' ')} />
                {points.slice(0, -1).map(([px, py], i) => (
                  <circle key={i} cx={px} cy={py} r="3.75" fill="#111" />
                ))}
                <g transform={`translate(${x} ${y})`}>
                  <circle r="10" fill="#101112" />
                  <path d="M-17 0h11 M17 0h-11 M0 -17v11 M0 17v-11" />
                  <circle r="1" fill={color} />
                </g>
              </g>
            </svg>
            <span>Sample clip · {event.time.toFixed(2)} s</span>
          </div>
          <div className="explain">
            <div aria-live="polite">
              <h3>{labels[outcome]}</h3>
              <p>{descriptions[outcome]}</p>
              <dl>
                <div>
                  <dt>Flick time</dt>
                  <dd>{event.flickMs} ms</dd>
                </div>
                <div>
                  <dt>From center</dt>
                  <dd>{distance} px</dd>
                </div>
              </dl>
            </div>
            <div className="browse">
              <button aria-label="Previous sample flick" onClick={() => move(-1)}>
                ←
              </button>
              <span>
                Flick {index + 1} of {events.length}
              </span>
              <button aria-label="Next sample flick" onClick={() => move(1)}>
                →
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}

interface LandingProps {
  children: ReactNode
  settings: Settings
  showSettings: () => void
  showGuide: () => void
  active: boolean
  problem?: string
  sample: () => void
  choose: () => void
  drop: (files: FileList) => void
}

export function Landing({
  children,
  settings,
  showSettings,
  showGuide,
  problem,
  active,
  sample,
  choose,
  drop,
}: LandingProps) {
  const scanning = useRef(false)
  useEffect(() => {
    if (scanning.current === active) return
    scanning.current = active
    // The surrounding examples disappear during a scan. Keep the controls
    // in view on cancel, or bring the error back into view on failure.
    const entry = document.getElementById('session')!
    entry.focus({ preventScroll: true })
    const alert = entry.querySelector('[role="alert"]')
    if (active) window.scrollTo(0, 0)
    else (alert ?? entry).scrollIntoView({ block: alert ? 'center' : 'start' })
  }, [active])
  return (
    <div className="landing">
      {!active && (
        <>
          <section
            className="opening siteWidth"
            aria-labelledby="introTitle"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault()
              drop(e.dataTransfer.files)
            }}
          >
            <MouseSetup settings={settings} edit={showSettings} />
            <div className="openingCopy">
              <div className="gameLine">
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.7"
                >
                  <circle cx="12" cy="12" r="8.5" />
                  <path d="M12 0v6m0 12v6M0 12h6m12 0h6" />
                  <circle cx="12" cy="12" r="1" fill="currentColor" />
                </svg>
                Valorant aim analysis
              </div>
              <h1 id="introTitle">
                Dial in your
                <br />
                sensitivity<span>.</span>
              </h1>
              <p>See where your flicks land and get a sensitivity to test based on your own gameplay.</p>
              <div className="startActions">
                <button className="btn primary" onClick={choose} disabled={!!problem}>
                  <svg
                    width="19"
                    height="19"
                    viewBox="0 0 20 20"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.65"
                    aria-hidden="true"
                  >
                    <path d="M10 13V2M5 7l5-5 5 5M2 12v5h16v-5" />
                  </svg>
                  Analyze recording
                </button>
                <button className="tryRecording" onClick={sample} disabled={!!problem}>
                  <svg viewBox="0 0 22 22" width="22" height="22" fill="none" aria-hidden="true">
                    <circle cx="11" cy="11" r="9.5" stroke="currentColor" strokeWidth="1.4" />
                    <path d="M9 6.9L15 11l-6 4.1Z" fill="currentColor" />
                  </svg>
                  Try a sample recording
                </button>
              </div>
              {problem ? (
                <p className="unavailable">{problem}</p>
              ) : (
                <div className="privateNote">
                  <svg
                    viewBox="0 0 16 18"
                    width="13"
                    height="15"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.45"
                    aria-hidden="true"
                  >
                    <path d="M4 8V5a4 4 0 0 1 8 0v3M2 8h12v9H2zM8 11v3" />
                  </svg>
                  Your recordings stay on this device.
                </div>
              )}
            </div>
          </section>
          <Breakdown />
        </>
      )}
      <section
        className="entry siteWidth"
        id="session"
        tabIndex={-1}
        aria-label="Recording analysis"
        aria-live={active ? 'polite' : 'off'}
      >
        {children}
      </section>
      {!active && (
        <footer className="siteWidth siteFooter">
          <span>Optisense</span>
          <button onClick={showGuide}>Recording guide</button>
          <button onClick={() => jumpTo('home')}>Back to top ↑</button>
        </footer>
      )}
    </div>
  )
}
