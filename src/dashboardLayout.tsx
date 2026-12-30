import { useEffect, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, Settings2 } from 'lucide-react'
import { storeName } from './data'
import { priorities, type Priority } from './optimizer'

const widgets = {
  readings: 'Flick results',
  heatmap: 'Flick heatmap',
  advice: 'Sensitivity',
  trend: 'Session trend',
  metrics: 'Aim breakdown',
  distances: 'Accuracy by distance',
  coaching: 'Coaching notes',
  profile: 'Personal aim profile',
  fatigue: 'Fatigue timeline',
  warmup: 'Warm-up optimizer',
} as const

type Widget = keyof typeof widgets
export type Lock = { sensitivity: number; dpi: number }
interface Preferences {
  order: Widget[]
  hidden: Widget[]
  priority: Priority
  beginner?: boolean
  lock?: Lock
}

const order = Object.keys(widgets) as Widget[]
const layout = { order, hidden: ['warmup'] as Widget[] }
const defaults: Preferences = { ...layout, priority: 'Balanced' }

export function readDashboard(value: string | null): Preferences {
  if (!value) return defaults
  try {
    const raw = JSON.parse(value)
    const { priority, lock } = raw
    const known = (items: unknown) =>
      Array.isArray(items) ? items.filter((k): k is Widget => order.includes(k)) : []
    return {
      ...(raw.beginner === true && { beginner: true }),
      order: [...new Set([...known(raw.order), ...order])],
      hidden: Array.isArray(raw.hidden) ? known(raw.hidden) : defaults.hidden,
      priority:
        typeof priority === 'string' && Object.hasOwn(priorities, priority)
          ? (priority as Priority)
          : 'Balanced',
      lock:
        Number.isInteger(lock?.dpi) &&
        lock.dpi > 0 &&
        lock.dpi <= 100000 &&
        Number.isFinite(lock.sensitivity) &&
        lock.sensitivity >= 0.001 &&
        lock.sensitivity <= 10
          ? { sensitivity: lock.sensitivity, dpi: lock.dpi }
          : undefined,
    }
  } catch {
    return defaults
  }
}

// If local storage is unavailable the lock should still work across page changes.
const temporary = new Map<string, Preferences>()
function load(key: string) {
  const prefs = temporary.get(key)
  if (prefs) return prefs
  try {
    return readDashboard(localStorage.getItem(key))
  } catch {
    return defaults
  }
}

export function useDashboard(uid?: string) {
  const key = storeName(uid) + '.dashboard'
  const [prefs, set] = useState(() => load(key))
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (!event.key || event.key === key) {
        temporary.delete(key)
        set(load(key))
      }
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [key])
  function save(change: Partial<Preferences>) {
    const next = { ...load(key), ...change }
    try {
      localStorage.setItem(key, JSON.stringify(next))
      temporary.delete(key)
    } catch {
      temporary.set(key, next)
    }
    set(next)
  }
  const warning = temporary.has(key) ? (
    <p role="alert">Changes will last until you reload. Storage is unavailable.</p>
  ) : null
  return { prefs, save, warning }
}

type Dashboard = ReturnType<typeof useDashboard>

export function visibleWidgets(prefs: Preferences, reviewOnly?: boolean) {
  return prefs.order.filter((key) => !reviewOnly || (key !== 'profile' && key !== 'warmup'))
}

export function LayoutEditor({
  dashboard,
  reviewOnly,
  score,
}: {
  dashboard: Dashboard
  reviewOnly?: boolean
  score: ReactNode
}) {
  const { prefs, save, warning } = dashboard
  const [editing, edit] = useState(false)
  const available = visibleWidgets(prefs, reviewOnly)
  const visible = available.filter((key) => !prefs.hidden.includes(key))
  function move(from: Widget, to: Widget) {
    const order = [...prefs.order]
    const i = order.indexOf(from)
    const j = order.indexOf(to)
    order[i] = to
    order[j] = from
    save({ order })
  }
  return (
    <div className="overviewToolbar">
      <div className="cardtitle">
        {score}
        <div className="modeToggle" role="group" aria-label="Dashboard detail">
          <button
            aria-pressed={!!prefs.beginner}
            onClick={() => {
              edit(false)
              save({ beginner: true })
            }}
          >
            Beginner
          </button>
          <button aria-pressed={!prefs.beginner} onClick={() => save({ beginner: false })}>
            Advanced
          </button>
        </div>
        {!prefs.beginner && (
          <button className="link" aria-expanded={editing} onClick={() => edit(!editing)}>
            <Settings2 size={16} /> {editing ? 'Done' : 'Customize dashboard'}
          </button>
        )}
      </div>
      {prefs.beginner && (
        <p>
          The short view keeps your next step, results and replay map. Advanced restores your full
          layout.
        </p>
      )}
      {editing && !prefs.beginner && (
        <section aria-label="Dashboard layout">
          <div className="cardtitle">
            <p>Show or reorder sections on this device.</p>
            <button className="smallBtn" onClick={() => save(layout)}>
              Reset layout
            </button>
          </div>
          <ol>
            {available.map((key, i) => {
              const shown = visible.includes(key)
              const label = widgets[key]
              return (
                <li key={key}>
                  <label>
                    <input
                      type="checkbox"
                      checked={shown}
                      disabled={shown && visible.length === 1}
                      onChange={() =>
                        save({
                          hidden: shown ? [...prefs.hidden, key] : prefs.hidden.filter((k) => k !== key),
                        })
                      }
                    />
                    {label}
                  </label>
                  <button
                    className="icon"
                    aria-label={'Move ' + label + ' up'}
                    disabled={!i}
                    onClick={() => move(key, available[i - 1])}
                  >
                    <ArrowUp size={16} />
                  </button>
                  <button
                    className="icon"
                    aria-label={'Move ' + label + ' down'}
                    disabled={i === available.length - 1}
                    onClick={() => move(key, available[i + 1])}
                  >
                    <ArrowDown size={16} />
                  </button>
                </li>
              )
            })}
          </ol>
        </section>
      )}
      {!prefs.beginner && !visible.length && (
        <p>Choose sections in Customize dashboard, or reset the layout.</p>
      )}
      {warning}
    </div>
  )
}
