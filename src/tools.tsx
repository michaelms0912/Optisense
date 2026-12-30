import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { Session, Settings } from './types'
import { sens } from './data'
import {
  deskDefaults,
  deskError,
  measuredFit,
  readDesk,
  styles,
  turnThreshold,
  type Desk,
} from './comfort'
import { AccentChoices, MousePhoto, useAppearance, saveAppearance } from './appearance'
import { convertSensitivity, padFit, standardSight, yaw, type Game, type Sight } from './toolModel'
import { Benchmark } from './benchmarkView'
import './tools.css'

const games = Object.keys(yaw) as Game[]
const format = (n: number, digits = 2) =>
  n > 0 && n < 10 ** -digits ? n.toPrecision(3) : String(Number(n.toFixed(digits)))

type Selection = { session?: Session; history?: Session[] }
type ToolProps = { settings: Settings } & Selection
function Converter({ settings, session, history }: ToolProps) {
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
      <Mousepad cm={result?.cm} session={session} history={history} />
    </>
  )
}

const padKey = 'optisense.desk'
const dimensions = [
  ['width', 'Pad width (cm)'],
  ['depth', 'Pad depth (cm)'],
  ['usable', 'Usable pad width (cm)'],
  ['mouse', 'Mouse width (cm)'],
  ['reach', 'Comfortable swipe (cm)'],
  ['weight', 'Mouse weight (g, optional)'],
] as const

function currentDesk() {
  try {
    return readDesk(localStorage.getItem(padKey))
  } catch {
    return deskDefaults
  }
}

function ComfortResults({ desk, session, history }: { desk: Desk } & Selection) {
  const rows = useMemo(() => measuredFit(session, history ?? [], desk), [desk, session, history])
  if (!rows.length || !session)
    return (
      <p>
        Open your own analyzed recording to compare each tested Valorant sensitivity with your reach.
      </p>
    )
  const winner = rows.find((row) => row.qualified)
  const leaders = rows.filter((row) => row.qualified && row.score === winner?.score)
  const threshold = turnThreshold(session.dpi, rows[0].fit.travel, +desk.turn)
  return (
    <div className="comfortResults">
      <h3>Reach at your recorded settings</h3>
      <p>
        {session.mode} · {session.dpi} DPI · Balanced score
      </p>
      <p>
        {threshold ? (
          <>
            A single {desk.turn}° swipe here needs at least <strong>{sens(threshold)}</strong> in
            Valorant.
          </>
        ) : (
          'A single swipe would exceed the Valorant sensitivity limit.'
        )}{' '}
        You can lift and recenter for a wider turn.
      </p>
      <div className="comfortTable">
        <table aria-label="Comfort and performance">
          <thead>
            <tr>
              <th>Sens.</th>
              <th>Score</th>
              <th>Swipe</th>
              <th>{desk.turn}° turn</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.sensitivity}>
                <th scope="row">
                  {sens(row.sensitivity)}
                  {row.sensitivity === session.sensitivity && <small>Open clip</small>}
                </th>
                <td>
                  {row.score}
                  <small>
                    {row.qualified ? row.fullFlicks : row.count} flicks{row.qualified ? '' : ' · early'}
                  </small>
                </td>
                <td>{format(row.fit.degrees, 1)}°</td>
                <td className={row.fits ? 'lime' : ''}>
                  {row.fits ? 'Fits' : format(row.fit.required - row.fit.travel, 1) + ' cm short'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>
        {leaders.length > 1 ? (
          <>
            {leaders.length} settings tied at {leaders[0].score} across repeated tests. You can make this
            turn at {leaders.filter((row) => row.fits).length} of those settings.
          </>
        ) : winner ? (
          <>
            Your highest repeated score was {winner.score} at {sens(winner.sensitivity)}.{' '}
            {winner.fits
              ? 'That setting fits this turn.'
              : 'It needs a longer swipe than you have here.'}
          </>
        ) : (
          'Each early score needs two runs of at least 15 flicks and 40 total before it counts as a repeated test.'
        )}{' '}
        Scores use matching runs from the open clip’s setup. Reach uses the measurements above.
      </p>
    </div>
  )
}

function Mousepad({ cm, session, history }: { cm?: number } & Selection) {
  const [desk, setDesk] = useState(currentDesk)
  const [notice, notify] = useState('')
  const { width, depth, usable, mouse, reach, weight, turn, style } = desk
  const problem = deskError(desk)
  const fit = cm && !problem && padFit(cm, +usable, +mouse, +reach, +turn)
  function change(key: keyof Desk, value: string) {
    notify('')
    setDesk({
      ...desk,
      [key]: value,
      ...(key === 'width' && +usable === +width && { usable: value }),
    })
  }
  function persist(reset: boolean) {
    if (reset) setDesk(deskDefaults)
    try {
      if (reset) localStorage.removeItem(padKey)
      else localStorage.setItem(padKey, JSON.stringify(desk))
      notify(reset ? 'Example measurements restored.' : 'Measurements saved on this device.')
    } catch {
      notify('Couldn’t update this device. Changes apply while Tools is open.')
    }
  }

  return (
    <section className="toolSection">
      <div>
        <h2>Mousepad fit</h2>
        <p>
          Enter your pad dimensions and the width left after your keyboard or other gear. Center your
          mouse on that space. Use the shorter of your comfortable left and right swipes.
        </p>
        <p>{styles[style as keyof typeof styles]}</p>
        {fit && (
          <>
            <svg
              className="padDiagram"
              viewBox={'0 0 ' + +width + ' ' + +depth}
              role="img"
              aria-label={
                'Top view of the ' +
                width +
                ' by ' +
                depth +
                ' cm pad. One centered swipe covers ' +
                format(fit.travel) +
                ' cm.'
              }
            >
              <rect width={+width} height={+depth} fill="#232628" />
              <rect x={(+width - +usable) / 2} width={+usable} height={+depth} fill="#3d4346" />
              <line
                x1={+width / 2 - fit.travel}
                x2={+width / 2 + fit.travel}
                y1={+depth / 2}
                y2={+depth / 2}
                stroke="var(--lime)"
                strokeWidth="2"
                vectorEffect="non-scaling-stroke"
              />
              {[-1, 0, 1].map((n) => (
                <circle
                  key={n}
                  cx={+width / 2 + n * fit.travel}
                  cy={+depth / 2}
                  r={Math.min(+mouse / 2, +depth / 2)}
                  stroke={n ? 'var(--lime)' : 'white'}
                  strokeWidth="1.5"
                  vectorEffect="non-scaling-stroke"
                  fill={n ? 'none' : '#161718'}
                />
              ))}
            </svg>
            <p className="padLegend">
              Centered on {usable} cm of usable width. Circles show mouse width at center and both
              endpoints.
            </p>
          </>
        )}
        {weight && !problem && (
          <p>
            Repeat the swipe with your {weight} g mouse. Weight can affect how far you comfortably move.
            The turn angle depends on distance and settings.
          </p>
        )}
      </div>
      <div>
        <div className="toolInputs">
          {dimensions.map(([key, label]) => (
            <label key={key}>
              {label}
              <input
                type="number"
                min="0"
                max="1000"
                step="any"
                value={desk[key]}
                onChange={(e) => change(key, e.target.value)}
              />
            </label>
          ))}
          <label>
            Target turn
            <select value={turn} onChange={(e) => change('turn', e.target.value)}>
              {['90', '180', '360'].map((deg) => (
                <option value={deg} key={deg}>
                  {deg}°
                </option>
              ))}
            </select>
          </label>
          <label>
            Aiming style
            <select value={style} onChange={(e) => change('style', e.target.value)}>
              {Object.keys(styles).map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
        </div>
        <div className="deskActions">
          <button className="link" disabled={!!problem} onClick={() => persist(false)}>
            Save measurements
          </button>
          <button className="link" onClick={() => persist(true)}>
            Reset measurements
          </button>
        </div>
        {notice && <p role="status">{notice}</p>}
        {!fit ? (
          <p role="alert">{problem || 'Check the sensitivity converter above.'}</p>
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
              At the converter settings you can turn about <strong>{format(fit.degrees, 1)}°</strong>{' '}
              from center. A {turn}° turn needs at least <strong>{format(fit.padWidth)} cm</strong> of
              usable width.{' '}
              {!fit.fitsReach
                ? 'That turn exceeds your comfortable reach, even on a wider pad.'
                : fit.fitsPad
                  ? 'That fits your pad and reach.'
                  : 'Your mouse would reach the edge first.'}
            </p>
          </>
        )}
        {!problem && <ComfortResults desk={desk} session={session} history={history} />}
      </div>
    </section>
  )
}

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
  const { sight } = useAppearance()
  return sight.enabled ? <SightGraphic sight={sight} /> : <span className="reticle" />
}

function Appearance() {
  const { sight } = useAppearance()
  function setSight(patch: Partial<Sight>) {
    saveAppearance({ sight: { ...sight, ...patch } })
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
            The mouse lights and dashboard use the same accent. Flick results keep their own colors. Your
            preferences stay on this device.
          </p>
        </div>
        <div className="accentPreview">
          <MousePhoto />
          <AccentChoices />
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

export function Tools(props: ToolProps) {
  return (
    <div className="aimTools">
      <Converter {...props} />
      <Appearance />
      <Benchmark />
      {__WEB__ && <Offline />}
    </div>
  )
}
