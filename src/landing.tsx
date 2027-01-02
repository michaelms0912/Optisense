import { useEffect, useRef, useState, type ReactNode } from 'react'
import { cm360, edpi, sens, shortDate, playedAt } from './data'
import type { Settings, Session } from './types'
import { Footage } from './footage'
import { MousePhoto } from './appearance'
import mark from '../desktop/mark.svg'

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
  const meaning = distance ? 'Distance for a full turn' : 'DPI × sensitivity'
  const action = distance ? 'Show eDPI' : 'Show mouse travel'
  const base = 10 ** Math.floor(Math.log10(value))
  const max = base * (value < base * 2 ? 2 : value < base * 5 ? 5 : 10)
  const left = (100 * value) / max + '%'
  return (
    <button
      className="measure"
      onClick={() => setDistance(!distance)}
      aria-label={`${Number(value.toFixed(2))} ${unit}. ${meaning}. ${action}`}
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
      <span className="measureHint">
        {meaning} <span aria-hidden="true">·</span> <b>{action}</b>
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
          <path className="wideLeader" d="M787 249 901 36H938" pathLength="1" />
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

function PlaySymbol() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
      <path d="M6 3.7a.8.8 0 0 1 1.2-.7l10 6.3a.8.8 0 0 1 0 1.4L7.2 17A.8.8 0 0 1 6 16.3Z" />
    </svg>
  )
}

function Chevron() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
      <path
        d="M6.5 3.5 12 9l-5.5 5.5"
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
  const [dragging, setDragging] = useState(false)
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
    <div
      className="landing"
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return
        event.preventDefault()
        const available = !active && !problem
        event.dataTransfer.dropEffect = available ? 'copy' : 'none'
        setDragging(available && !(event.target as Element).closest('.drop'))
      }}
      onDragLeave={(event) => {
        if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)))
          setDragging(false)
      }}
      onDropCapture={() => setDragging(false)}
      onDrop={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return
        event.preventDefault()
        if (!active && !problem) drop(event.dataTransfer.files)
      }}
    >
      {dragging && !active && !problem && (
        <div className="dropFeedback" role="status">
          Drop to preview your recording
        </div>
      )}
      {!active && (
        <>
          <section className="opening" aria-labelledby="introTitle">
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
                  See where your flicks land in Valorant. Compare real fights across your recordings to
                  decide which sensitivity to try next.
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
                    <PlaySymbol />
                    Try a sample
                  </button>
                </div>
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
                  <span>
                    {!problem && <span className="dropTip">Drop a clip anywhere. </span>}Your video stays
                    on this device.
                  </span>
                </div>
                {problem && <p className="unavailable">{problem}</p>}
              </div>
              <MouseSetup settings={settings} edit={showSettings} />
            </div>
            <div className="heroFoot siteWidth">
              <HomeContext latest={latest} guide={showGuide} resume={resume} />
              <button
                className="jump"
                aria-label="Scroll to Why Optisense"
                onClick={() => jumpTo('why')}
              >
                <Chevron />
              </button>
              <button
                className="quickExample"
                onClick={() => {
                  example.current?.()
                  jumpTo('why')
                }}
              >
                Inspect a real flick <Chevron />
              </button>
            </div>
          </section>
          <Footage sample={sample} example={example} />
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
