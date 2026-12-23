import { useEffect, useState, useSyncExternalStore } from 'react'
import type { Settings } from './types'
import {
  accents,
  convertSensitivity,
  padFit,
  readAppearance,
  standardSight,
  yaw,
  type Accent,
  type Game,
  type Sight,
} from './toolModel'
import './tools.css'

const games = Object.keys(yaw) as Game[]
const format = (n: number, digits = 2) =>
  n > 0 && n < 10 ** -digits ? n.toPrecision(3) : String(Number(n.toFixed(digits)))

function Converter({ settings }: { settings: Settings }) {
  const [from, setFrom] = useState<Game>('Valorant')
  const [to, setTo] = useState<Game>('Counter-Strike 2')
  const [dpi, setDpi] = useState(String(settings.dpi))
  const [sens, setSens] = useState(String(settings.sensitivity))
  const [targetDpi, setTargetDpi] = useState(dpi)
  const result = convertSensitivity(from, Number(sens), Number(dpi), to, Number(targetDpi))
  const choices = games.map((game) => <option key={game}>{game}</option>)
  return (
    <>
      <section className="toolSection">
        <div>
          <h2>Sensitivity converter</h2>
          <p>
            Match the distance your mouse travels for a full turn. Use unscoped sensitivity, default yaw
            and no acceleration. Field of view can still change how it feels.
          </p>
          <button
            className="link"
            onClick={() => {
              setFrom('Valorant')
              setDpi(String(settings.dpi))
              setTargetDpi(String(settings.dpi))
              setSens(String(settings.sensitivity))
            }}
          >
            Use my Valorant settings
          </button>
        </div>
        <div>
          <div className="toolInputs">
            <label>
              From game
              <select value={from} onChange={(e) => setFrom(e.target.value as Game)}>
                {choices}
              </select>
            </label>
            <label>
              To game
              <select value={to} onChange={(e) => setTo(e.target.value as Game)}>
                {choices}
              </select>
            </label>
            <label>
              Starting DPI
              <input
                type="number"
                min="1"
                max="100000"
                value={dpi}
                onChange={(e) => setDpi(e.target.value)}
              />
            </label>
            <label>
              New DPI
              <input
                type="number"
                min="1"
                max="100000"
                value={targetDpi}
                onChange={(e) => setTargetDpi(e.target.value)}
              />
            </label>
            <label>
              Starting sensitivity
              <input
                type="number"
                min="0"
                max="1000"
                step="any"
                value={sens}
                onChange={(e) => setSens(e.target.value)}
              />
            </label>
            <div className="converted">
              Converted sensitivity
              <output>{result ? format(result.value, 5) : '—'}</output>
            </div>
          </div>
          {result ? (
            <div className="toolSummary">
              <span>
                {format(result.cm)} cm/360 · {format(result.cm / 2.54)} in/360
              </span>
              <button
                className="link"
                onClick={() => {
                  setFrom(to)
                  setTo(from)
                  setTargetDpi(dpi)
                  setDpi(targetDpi)
                  setSens(format(result.value, 8))
                }}
                disabled={result.value > 1000}
              >
                Swap games
              </button>
            </div>
          ) : (
            <p role="alert">
              Enter whole DPI values from 1 to 100,000 and a sensitivity above 0 up to 1,000.
            </p>
          )}
          {result && to === 'Valorant' && (result.value < 0.001 || result.value > 10) && (
            <p role="alert">
              That value falls outside Valorant’s range of 0.001 to 10. Try another DPI.
            </p>
          )}
        </div>
      </section>
      <Mousepad cm={result?.cm} />
    </>
  )
}

function Mousepad({ cm }: { cm?: number }) {
  const [width, setWidth] = useState('45')
  const [mouse, setMouse] = useState('6')
  const [reach, setReach] = useState('20')
  const [turn, setTurn] = useState('180')
  const fit = cm && padFit(cm, +width, +mouse, +reach, +turn)
  return (
    <section className="toolSection">
      <div>
        <h2>Mousepad fit</h2>
        <p>
          Center your mouse on the usable part of your pad. Measure how far you can move it comfortably
          to one side. This uses the sensitivity above.
        </p>
      </div>
      <div>
        <div className="toolInputs">
          <label>
            Usable pad width (cm)
            <input
              type="number"
              min="0"
              step="any"
              value={width}
              onChange={(e) => setWidth(e.target.value)}
            />
          </label>
          <label>
            Mouse width (cm)
            <input
              type="number"
              min="0"
              step="any"
              value={mouse}
              onChange={(e) => setMouse(e.target.value)}
            />
          </label>
          <label>
            Comfortable swipe (cm)
            <input
              type="number"
              min="0"
              step="any"
              value={reach}
              onChange={(e) => setReach(e.target.value)}
            />
          </label>
          <label>
            Target turn
            <select value={turn} onChange={(e) => setTurn(e.target.value)}>
              {['90', '180', '360'].map((deg) => (
                <option value={deg} key={deg}>
                  {deg}°
                </option>
              ))}
            </select>
          </label>
        </div>
        {!fit ? (
          <p role="alert">
            {cm
              ? 'Enter positive distances. The pad must be wider than the mouse.'
              : 'Check the sensitivity converter above.'}
          </p>
        ) : (
          <>
            <div className="swipeRuler" aria-hidden>
              <div>
                <span>One swipe</span>
                <b>{format(fit.travel)} cm</b>
              </div>
              <i style={{ width: Math.min(100, (100 * fit.travel) / fit.required) + '%' }} />
              <div>
                <span>{turn}° turn</span>
                <b>{format(fit.required)} cm</b>
              </div>
              <i style={{ width: Math.min(100, (100 * fit.required) / fit.travel) + '%' }} />
            </div>
            <p role="status">
              From center, you can turn about <strong>{format(fit.degrees, 1)}°</strong> in one swipe. A{' '}
              {turn}° turn needs a pad at least <strong>{format(fit.padWidth)} cm</strong> wide.{' '}
              {!fit.fitsReach
                ? 'That turn exceeds your comfortable reach, even on a wider pad.'
                : fit.fitsPad
                  ? 'That fits your pad and reach.'
                  : 'Your mouse would reach the edge first.'}
            </p>
          </>
        )}
      </div>
    </section>
  )
}

const storageKey = 'optisense.appearance'
function loadAppearance() {
  try {
    return readAppearance(localStorage.getItem(storageKey))
  } catch {
    return readAppearance(null)
  }
}
let appearance = loadAppearance()
function applyAccent(accent: Accent) {
  const root = document.documentElement
  root.style.setProperty('--lime', accents[accent])
  root.toggleAttribute('data-custom-accent', accent !== 'Lime')
}
if (typeof document !== 'undefined') applyAccent(appearance.accent)

function SightGraphic({ sight }: { sight: Sight }) {
  const { length, gap, thickness, color, dot, outline } = sight
  const path = `M${gap} 0h${length} M-${gap} 0h-${length} M0 ${gap}v${length} M0 -${gap}v-${length}`
  return (
    <svg aria-hidden className="sightGraphic" width="60" height="60" viewBox="-30 -30 60 60">
      {outline && <path d={path} strokeWidth={thickness + 2} stroke="#090909" strokeLinecap="square" />}
      <path d={path} strokeWidth={thickness} stroke={color} />
      {dot && (
        <circle
          fill={color}
          r={thickness / 2 + 0.5}
          stroke={outline ? '#090909' : 'none'}
          strokeWidth="1"
        />
      )}
    </svg>
  )
}

/** Keep the original marker when the player has not opted in to an overlay. */
export function CustomCrosshair() {
  return appearance.sight.enabled ? (
    <SightGraphic sight={appearance.sight} />
  ) : (
    <span className="reticle" />
  )
}

function Appearance() {
  const [prefs, setPrefs] = useState(appearance)
  const [failed, setFailed] = useState(false)
  const { sight, accent } = prefs
  function save(next: typeof prefs) {
    appearance = next
    setPrefs(next)
    applyAccent(next.accent)
    try {
      localStorage.setItem(storageKey, JSON.stringify(next))
      setFailed(false)
    } catch {
      setFailed(true)
    }
  }
  function setSight(patch: Partial<Sight>) {
    save({ ...prefs, sight: { ...sight, ...patch } })
  }
  return (
    <>
      <section className="toolSection">
        <div>
          <h2>Crosshair preview</h2>
          <p>
            Adjust the center marker shown during replay. The recorded crosshair stays in the video. Your
            game settings and analysis stay the same.
          </p>
          <div
            className="sightStage"
            role="img"
            aria-label="Custom crosshair at three times actual size"
          >
            <SightGraphic sight={sight} />
            <small>3× preview</small>
          </div>
        </div>
        <div className="sightControls">
          {(
            [
              ['length', 'Line length', 1, 16],
              ['gap', 'Center gap', 0, 10],
              ['thickness', 'Thickness', 1, 5],
            ] as const
          ).map(([key, label, min, max]) => (
            <label key={key}>
              {label}
              <input
                aria-label={label}
                type="range"
                min={min}
                max={max}
                value={sight[key]}
                onChange={(e) => setSight({ [key]: Number(e.target.value) })}
              />
              <span>{sight[key]} px</span>
            </label>
          ))}
          <div className="sightOptions">
            <label>
              <input
                type="color"
                value={sight.color}
                onChange={(e) => setSight({ color: e.target.value })}
              />{' '}
              Color
            </label>
            <label>
              <input
                type="checkbox"
                checked={sight.dot}
                onChange={(e) => setSight({ dot: e.target.checked })}
              />
              Center dot
            </label>
            <label>
              <input
                type="checkbox"
                checked={sight.outline}
                onChange={(e) => setSight({ outline: e.target.checked })}
              />{' '}
              Outline
            </label>
          </div>
          <div className="sightOptions">
            <label>
              <input
                type="checkbox"
                checked={sight.enabled}
                onChange={(e) => setSight({ enabled: e.target.checked })}
              />{' '}
              Use in replays
            </label>
            <button className="link" onClick={() => setSight(standardSight)}>
              Reset crosshair
            </button>
          </div>
        </div>
      </section>
      <section className="toolSection">
        <div>
          <h2>Dashboard accent</h2>
          <p>
            Your accent and crosshair stay on this device. Flick outcomes keep their original colors.
          </p>
        </div>
        <div>
          <div className="accentChoices" role="group" aria-label="Dashboard accent">
            {(Object.keys(accents) as Accent[]).map((a) => (
              <button key={a} aria-pressed={accent === a} onClick={() => save({ ...prefs, accent: a })}>
                <i style={{ background: accents[a] }} />
                {a}
              </button>
            ))}
          </div>
          {failed && <p role="alert">Storage unavailable. Changes will last until you reload.</p>}
        </div>
      </section>
    </>
  )
}

interface InstallPrompt extends Event {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}
let offer: InstallPrompt | undefined
let installed = false
const listeners = new Set<() => void>()
const notify = () => listeners.forEach((fn) => fn())
function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

// This one-shot event can fire on the home page long before Tools opens.
if (typeof window !== 'undefined' && __WEB__) {
  installed =
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()
    offer = e as InstallPrompt
    notify()
  })
  window.addEventListener('appinstalled', () => {
    installed = true
    offer = undefined
    notify()
  })
}

const installStatus = () => (installed ? 'installed' : offer ? 'available' : 'manual')

function Offline() {
  const state = useSyncExternalStore(subscribe, installStatus)
  const [result, setResult] = useState('')
  const [offline, setOffline] = useState('Checking offline files…')
  useEffect(() => {
    let alive = true
    const fallback = 'Offline files unavailable. Open this page online and reload to try again.'
    const timer = setTimeout(() => {
      if (alive) setOffline(fallback)
    }, 10000)
    async function check() {
      try {
        if (!navigator.serviceWorker || !window.caches) throw Error()
        const registration = await navigator.serviceWorker.ready
        const files = [
          registration.scope,
          ...Array.from(document.querySelectorAll<HTMLScriptElement>('script[src]'), (s) => s.src),
        ]
        const cached = await Promise.all(files.map((url) => caches.match(url)))
        if (alive)
          setOffline(cached.every(Boolean) ? 'Offline files are ready on this device.' : fallback)
      } catch {
        if (alive) setOffline(fallback)
      } finally {
        clearTimeout(timer)
      }
    }
    void check()
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [])
  async function install() {
    if (!offer) return
    const prompt = offer
    offer = undefined
    notify()
    try {
      await prompt.prompt()
      const { outcome } = await prompt.userChoice
      setResult(
        outcome === 'accepted'
          ? 'Install request accepted. Check your apps.'
          : 'Installation dismissed.',
      )
    } catch {
      setResult('The install prompt closed. Try the browser menu.')
    }
  }
  return (
    <section className="toolSection">
      <div>
        <h2>Offline access</h2>
        <p role="status">{offline}</p>
        <p>Keep your original videos for replay. Account sync needs an internet connection.</p>
      </div>
      <div>
        {state === 'installed' ? (
          <p>Optisense is installed.</p>
        ) : (
          <>
            {state === 'available' && (
              <button className="btn primary" onClick={install}>
                Install Optisense
              </button>
            )}
            {result && <p role="status">{result}</p>}
            <p>
              In Chrome or Edge, look for the install icon in the address bar or the install option in
              the browser menu. On iPhone or iPad, open Safari’s Share menu and choose Add to Home
              Screen.
            </p>
          </>
        )}
      </div>
    </section>
  )
}

export function Tools({ settings }: { settings: Settings }) {
  return (
    <div className="aimTools">
      <Converter settings={settings} />
      <Appearance />
      {__WEB__ && <Offline />}
    </div>
  )
}
