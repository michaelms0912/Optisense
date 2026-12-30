import { useEffect, useRef, useState, type ReactNode } from 'react'
import { cm360, colors, edpi, labels, sens, shortDate, playedAt } from './data'
import type { Outcome, Settings, Session } from './types'
import drill from './drill-events.json'
import { Footage } from './footage'
import { MatchReview } from './matchReview'
import { AccentChoices, MousePhoto } from './appearance'
import { FlickTarget } from './charts'
import mark from '../desktop/mark.svg'

const { events } = drill
const reduceMotion = '(prefers-reduced-motion: reduce)'

export function jumpTo(id: string) {
  const target = document.getElementById(id)
  target?.focus({ preventScroll: true })
  const behavior = matchMedia(reduceMotion).matches ? 'instant' : 'smooth'
  if (id === 'home') window.scrollTo({ top: 0, behavior })
  else target?.scrollIntoView({ behavior })
}

const sections = [
  ['home', 'Overview'],
  ['why', 'Why Optisense', 'Why'],
  ['breakdown', 'Flick breakdown', 'Breakdown'],
  ['session', 'New session', 'Session'],
]

export function SiteNav({ active, showGuide }: { active: boolean; showGuide: () => void }) {
  const [current, select] = useState('home')
  useEffect(() => {
    if (active) return
    const parts = sections
      .slice(1)
      .reverse()
      .map(([id]) => document.getElementById(id))
    let observer: IntersectionObserver
    function watchSections() {
      // A pixel margin keeps the boundary at the same height on wide displays.
      const boundary = Math.round(window.innerHeight * 0.42)
      observer?.disconnect()
      observer = new IntersectionObserver(
        () => {
          const visible = parts.find((part) => part && part.getBoundingClientRect().top <= boundary)
          select(visible?.id ?? 'home')
        },
        { rootMargin: '0px 0px ' + (boundary - window.innerHeight) + 'px 0px' },
      )
      for (const part of parts) if (part) observer.observe(part)
    }
    watchSections()
    window.addEventListener('resize', watchSections)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', watchSections)
    }
  }, [active])
  return (
    <nav className="siteNav" aria-label="Explore Optisense">
      {sections.map(([id, label, short]) => (
        <button
          key={id}
          aria-label={label}
          aria-controls={active && id !== 'session' ? undefined : id}
          aria-current={id === (active ? 'session' : current) ? 'location' : undefined}
          disabled={active && id !== 'session'}
          onClick={() => jumpTo(id)}
        >
          {short ? (
            <>
              <span className="fullLabel">{label}</span>
              <span className="shortLabel">{short}</span>
            </>
          ) : (
            label
          )}
        </button>
      ))}
      <button onClick={showGuide}>Guide</button>
    </nav>
  )
}

// Keep the scale meaningful for both very high and very low sensitivities.
function Scale({ settings }: { settings: Settings }) {
  const [distance, setDistance] = useState(false)
  const value = distance ? cm360(settings) : edpi(settings)
  const unit = distance ? 'cm/360°' : 'eDPI'
  const base = 10 ** Math.floor(Math.log10(value))
  const max = base * (value < base * 2 ? 2 : value < base * 5 ? 5 : 10)
  const left = (100 * value) / max + '%'
  return (
    <button
      className="measure"
      onClick={() => setDistance(!distance)}
      aria-label={`${Number(value.toFixed(2))} ${unit}. Switch to ${distance ? 'effective DPI' : 'mouse travel for a full turn'}`}
      title={distance ? 'Show effective DPI' : 'Show mouse travel for a full turn'}
    >
      <span className="graduations" aria-hidden="true">
        <svg viewBox="0 0 1000 22" preserveAspectRatio="none">
          {Array.from({ length: 101 }, (_, i) => (
            <path key={i} d={`M${i * 10} 0v${i % 10 === 0 ? 22 : i % 5 === 0 ? 14 : 7}`} />
          ))}
        </svg>
        <i style={{ left }} />
      </span>
      <span className="measureLegend">
        <span>0</span>
        <span aria-live="polite">
          <strong>{Number(value.toFixed(2))}</strong> {unit}
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M2 5h12l-3-3m3 9H2l3 3" stroke="currentColor" strokeWidth="1.25" />
          </svg>
        </span>
        <span>{Number(max.toPrecision(3))}</span>
      </span>
    </button>
  )
}

function MouseSetup({ settings, edit }: { settings: Settings; edit: () => void }) {
  return (
    <div className="productStage">
      <div className="mouseSetup">
        <MousePhoto primary />
        <svg className="leaders" aria-hidden="true" viewBox="0 0 1000 400" fill="none">
          <path d="M248 168 147 36H62" pathLength="1" />
          <path d="M787 249 901 36H938" pathLength="1" />
          {[
            [248, 168],
            [787, 249],
          ].map(([x, y]) => (
            <g key={x} transform={`translate(${x} ${y})`}>
              <circle r="10" stroke="var(--lime)" fill="#080909" fillOpacity=".6" />
              <circle r="4.5" fill="var(--lime)" />
            </g>
          ))}
        </svg>
        <button className="dpiTag" onClick={edit} title="Edit mouse DPI">
          {settings.dpi}
          <span>DPI</span>
        </button>
        <button className="sensTag" onClick={edit} title="Edit in-game sensitivity">
          {sens(settings.sensitivity)}
          <span>Sensitivity</span>
        </button>
      </div>
      <Scale settings={settings} />
    </div>
  )
}

const descriptions = {
  over: 'Your crosshair passed the head before it stopped. Look for the same pattern in both directions before lowering sensitivity.',
  under:
    'Your crosshair stopped short of the head. Check for a second small movement to finish the flick.',
  accurate:
    'Your crosshair stopped inside the estimated head area. You can still miss if you shoot before the flick ends.',
}
const outcomes: Outcome[] = ['over', 'under', 'accurate']

function PlaySymbol({ paused }: { paused: boolean }) {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
      {paused ? (
        <path d="M6 3.7a.8.8 0 0 1 1.2-.7l10 6.3a.8.8 0 0 1 0 1.4L7.2 17A.8.8 0 0 1 6 16.3Z" />
      ) : (
        <path d="M5 4h3.8v12H5zM12 4h3.8v12H12z" />
      )}
    </svg>
  )
}

// The example uses samples from the same worker as the dashboard. Hold the
// head still and invert its motion to draw the crosshair in the head's frame.
function AimPath({ event }: { event: (typeof events)[number] }) {
  const panel = useRef<HTMLDivElement>(null)
  const autoPlay = useRef(true)
  const [playing, play] = useState(false)
  const [ms, seek] = useState(event.flickMs)
  const [start, from] = useState(0)
  const color = colors[event.outcome as Outcome]
  const scale = Math.min(3168, 333 / Math.max(...event.trace.map((p) => Math.abs(0.5 - p.x))))
  const points = event.trace.map((p) => ({
    x: (0.5 - p.x) * scale,
    y: ((0.5 - p.y) * scale * 9) / 16,
    t: Math.max(0, Math.min(event.flickMs, Math.round((p.time - event.time) * 1000) + event.flickMs)),
  }))
  const visible = points.filter((p) => p.t <= ms)
  const a = visible.at(-1) ?? points[0]
  const b = points[visible.length] ?? a
  const f = a.t === b.t ? 0 : (ms - a.t) / (b.t - a.t)
  const x = a.x + (b.x - a.x) * f,
    y = a.y + (b.y - a.y) * f
  useEffect(() => {
    const motion = matchMedia(reduceMotion)
    if (!window.IntersectionObserver) return
    autoPlay.current = !motion.matches
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.intersectionRatio >= 0.48 && autoPlay.current && !motion.matches) {
          autoPlay.current = false
          seek(0)
          play(true)
        }
        if (!entry.isIntersecting) play(false)
      },
      { threshold: [0, 0.48] },
    )
    observer.observe(panel.current!)
    const stop = () => {
      autoPlay.current = false
      play(false)
      seek(event.flickMs)
    }
    motion.addEventListener('change', stop)
    return () => {
      observer.disconnect()
      motion.removeEventListener('change', stop)
    }
  }, [event])
  useEffect(() => {
    if (!playing) return
    let frame: number
    const zero = performance.now()
    function tick(now: number) {
      const time = Math.min(event.flickMs, start + Math.max(0, now - zero) / 5)
      seek(time)
      if (time >= event.flickMs) play(false)
      else frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing, event, start])
  const distance = Math.round(Math.hypot(event.x * 960, event.y * 540))
  return (
    <div className="pathDemo" ref={panel}>
      <svg
        className="aimCanvas"
        viewBox="-360 -167 720 334"
        role="img"
        aria-label={`Flick to the ${event.direction}. Crosshair landed ${distance} pixels from the center of the head.`}
      >
        <FlickTarget />
        <circle
          r={event.trace.at(-1)!.radius * scale}
          fill="none"
          stroke="white"
          strokeOpacity=".95"
          strokeDasharray="3 4"
        />
        <g stroke={color} fill="none" strokeWidth="2.4">
          <polyline points={[...visible, { x, y }].map((p) => p.x + ',' + p.y).join(' ')} />
          {visible.slice(0, -1).map((p, i) => (
            <circle key={i} cx={p.x} cy={p.y} r="4" fill="#0d0d0e" />
          ))}
          <g transform={`translate(${x} ${y})`}>
            <circle r="12" fill="#050506" fillOpacity=".8" />
            <path d="M-19 0h12 M19 0h-12 M0 -19v12 M0 19v-12" />
            <circle r="1.2" fill={color} />
          </g>
        </g>
      </svg>
      <div className="sampleTrack">
        <button
          aria-label={playing ? 'Pause flick animation' : 'Play flick animation'}
          onClick={() => {
            autoPlay.current = false
            if (!playing) from(ms >= event.flickMs ? 0 : ms)
            play(!playing)
          }}
        >
          <PlaySymbol paused={!playing} />
        </button>
        <input
          type="range"
          min={0}
          max={event.flickMs}
          step="1"
          value={Math.round(ms)}
          aria-label="Sample flick time"
          aria-valuetext={Math.round(ms) + ' milliseconds'}
          onChange={(e) => {
            autoPlay.current = false
            play(false)
            seek(Number(e.target.value))
          }}
        />
        <span>{Math.round(ms)} ms</span>
      </div>
    </div>
  )
}

function Breakdown() {
  const [index, setIndex] = useState(0)
  const event = events[index]
  const outcome = event.outcome as Outcome
  const distance = Math.round(Math.hypot(event.x * 960, event.y * 540))
  function move(step: number) {
    setIndex((i) => (i + step + events.length) % events.length)
  }
  return (
    <section className="breakdown" id="breakdown" tabIndex={-1} aria-labelledby="breakTitle">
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
          <AimPath key={index} event={event} />
          <div className="explain">
            <div aria-live="polite">
              <h3>{labels[outcome]}</h3>
              <p>{descriptions[outcome]}</p>
              <dl>
                <div>
                  <dt>Flick time</dt>
                  <dd>
                    {event.flickMs} <span>ms</span>
                  </dd>
                </div>
                <div>
                  <dt>From center</dt>
                  <dd>
                    {distance} <span>px</span>
                  </dd>
                </div>
              </dl>
            </div>
            <div className="browse">
              <button aria-label="Previous sample flick" onClick={() => move(-1)}>
                <Chevron back />
              </button>
              <span>
                Flick {index + 1} of {events.length}
              </span>
              <button aria-label="Next sample flick" onClick={() => move(1)}>
                <Chevron />
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}

function Chevron({ back = false }: { back?: boolean }) {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
      <path
        d={back ? 'M11.5 3.5 6 9l5.5 5.5' : 'M6.5 3.5 12 9l-5.5 5.5'}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function HomeContext({
  latest,
  guide,
  resume,
}: {
  latest?: Session
  guide: () => void
  resume?: () => void
}) {
  if (!latest)
    return (
      <button className="recordHelp" onClick={guide}>
        How to record your first clip{' '}
        <span aria-hidden="true">
          <svg
            width="11"
            height="11"
            viewBox="0 0 12 12"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.35"
          >
            <path d="M1 11 11 1 M2 1h9v9" />
          </svg>
        </span>
      </button>
    )
  const included = latest.events.filter((e) => !e.ignored)
  const accurate = included.filter((e) => e.outcome === 'accurate').length
  return (
    <button className="resumeSession" onClick={resume}>
      <small>Last session · {shortDate(playedAt(latest))}</small>
      <span>
        {latest.reviewOnly ? 'Review only' : sens(latest.sensitivity) + ' sens'} ·{' '}
        {included.length
          ? Math.round((accurate * 100) / included.length) +
            '% accurate across ' +
            included.length +
            (included.length === 1 ? ' flick' : ' flicks')
          : 'No scored flicks'}{' '}
        <b aria-hidden="true">↗</b>
      </span>
    </button>
  )
}

interface LandingProps {
  latest?: Session
  resume?: () => void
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
  latest,
  resume,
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
  const example = useRef<(() => void) | null>(null)
  useEffect(() => {
    if (scanning.current === active) return
    scanning.current = active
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
            className="opening"
            aria-labelledby="introTitle"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault()
              drop(e.dataTransfer.files)
            }}
          >
            <div className="frontispiece siteWidth">
              <div className="openingCopy">
                <h1 id="introTitle">
                  <span>
                    <span>Find your</span>
                  </span>{' '}
                  <span>
                    <span>
                      sensitivity<b>.</b>
                    </span>
                  </span>
                </h1>
                <p>
                  Use your Valorant recordings to compare sensitivities in the fights you actually play,
                  from holding an angle to swinging wide.
                </p>
                <div className="startActions">
                  <button className="btn primary" onClick={choose} disabled={!!problem}>
                    <svg
                      width="20"
                      height="20"
                      viewBox="0 0 20 20"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.65"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M10 13V2M5.5 6.5 10 2l4.5 4.5M2 12v4.5Q2 18 3.5 18h13Q18 18 18 16.5V12" />
                    </svg>
                    Analyze recording
                  </button>
                  <button className="tryRecording" onClick={sample} aria-label="Try a sample recording">
                    <PlaySymbol paused />
                    Try a sample
                  </button>
                </div>
                <div className="quickLinks">
                  <button
                    className="quickExample"
                    onClick={() => {
                      example.current?.()
                      jumpTo('example')
                    }}
                  >
                    Inspect a real flick <span aria-hidden>↓</span>
                  </button>
                  <HomeContext latest={latest} guide={showGuide} resume={resume} />
                </div>
                {problem && <p className="unavailable">{problem}</p>}
              </div>
              <MouseSetup settings={settings} edit={showSettings} />
            </div>
            <div className="heroFoot siteWidth">
              <div className="privateNote">
                <svg
                  viewBox="0 0 16 18"
                  width="13"
                  height="15"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  aria-hidden="true"
                >
                  <path d="M4 8V5a4 4 0 0 1 8 0v3M2 8h12v9H2zM8 11v3" />
                </svg>
                Videos stay on this device.
              </div>
              <AccentChoices compact />
              <button
                className="jump"
                aria-label="Scroll to Why Optisense"
                onClick={() => jumpTo('why')}
              >
                <span>Why Optisense</span>
                <Chevron />
              </button>
            </div>
          </section>
          <MatchReview showFlick={() => jumpTo('breakdown')} />
          <Footage sample={sample} example={example} />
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
          <div className="wordmark">
            <img src={mark} alt="" />
            <strong>Optisense</strong>
            <small>AI sensitivity tracking</small>
          </div>
          <button onClick={showGuide}>Recording guide</button>
          <button onClick={() => jumpTo('home')}>
            Back to top <span aria-hidden="true">↑</span>
          </button>
        </footer>
      )}
    </div>
  )
}
