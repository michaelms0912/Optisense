import { useId, useSyncExternalStore } from 'react'
import { accentColor, accents, readAppearance, type Accent } from './toolModel'
import mouse from './mouse.webp'

const storageKey = 'optisense.appearance'
function loadAppearance() {
  try {
    return readAppearance(localStorage.getItem(storageKey))
  } catch {
    return readAppearance(null)
  }
}

function applyAccent(accent: Accent) {
  const root = document.documentElement
  root.style.setProperty('--lime', accentColor(accent))
  root.toggleAttribute('data-custom-accent', accent !== 'Lime')
}

let current = { ...loadAppearance(), failed: false }
if (typeof document !== 'undefined') applyAccent(current.accent)

const listeners = new Set<() => void>()
function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useAppearance() {
  return useSyncExternalStore(subscribe, () => current)
}

export function saveAppearance(change: Partial<ReturnType<typeof readAppearance>>) {
  const { accent, sight } = { ...current, ...change }
  if (accent !== current.accent) applyAccent(accent)
  let failed = false
  try {
    localStorage.setItem(storageKey, JSON.stringify({ accent, sight }))
  } catch {
    failed = true
  }
  current = { accent, sight, failed }
  listeners.forEach((listener) => listener())
}

export function AccentChoices({ compact = false }: { compact?: boolean }) {
  const { accent, failed } = useAppearance()
  const color = accentColor(accent)
  const custom = accent.startsWith('#')
  return (
    <div
      className={compact ? 'accentChoices compact' : 'accentChoices'}
      role="group"
      aria-label="Dashboard accent"
    >
      {(Object.keys(accents) as (keyof typeof accents)[]).map((name) => (
        <button
          type="button"
          key={name}
          aria-pressed={accent === name}
          aria-label={compact ? name + ' accent' : name}
          title={name}
          onClick={() => saveAppearance({ accent: name })}
        >
          <i style={{ backgroundColor: accents[name] }} />
          {!compact && name}
        </button>
      ))}
      {(!compact || custom) && (
        <label className="accentPicker">
          <input
            type="color"
            aria-label="Custom accent"
            value={custom ? accent : color}
            onChange={(e) => saveAppearance({ accent: e.currentTarget.value as Accent })}
          />
          {!compact && <span>Custom {custom && color}</span>}
        </label>
      )}
      {!compact && custom && color !== accent && (
        <small>Lightened for readability on dark backgrounds.</small>
      )}
      {failed && <p role="alert">Storage unavailable. Changes will last until you reload.</p>}
    </div>
  )
}

// The LEDs in the original photograph have more green than blue. Use that
// difference for coverage and the green channel for the brightness of the
// light. The final composite leaves the neutral shell and reflections intact.
export function MousePhoto({ primary = false }: { primary?: boolean }) {
  const id = useId()
  return (
    <>
      <svg aria-hidden="true" width="0" height="0" style={{ position: 'absolute' }}>
        <defs>
          <filter id={id} colorInterpolationFilters="sRGB" x="0" y="0" width="100%" height="100%">
            <feColorMatrix
              in="SourceGraphic"
              values="0 1 0 0 0
                      0 1 0 0 0
                      0 1 0 0 0
                      0 10 -10 0 -0.1"
              result="lights"
            />
            <feFlood className="mouseLight" floodColor="var(--lime)" result="accent" />
            <feComposite in="lights" in2="accent" operator="arithmetic" k1="1" result="tint" />
            {/* Preserve the bright core of each LED, with a little reflected light on its rim. */}
            <feGaussianBlur in="tint" stdDeviation="1.6" result="rim" />
            <feComponentTransfer in="rim" result="reflection">
              <feFuncA type="linear" slope="0.29" />
            </feComponentTransfer>
            <feComposite in="tint" in2="reflection" operator="over" />
            <feComposite in2="SourceGraphic" operator="over" />
          </filter>
        </defs>
      </svg>
      <img
        className="mousePhoto"
        src={mouse}
        alt=""
        width="1983"
        height="793"
        fetchPriority={primary ? 'high' : 'auto'}
        style={{ filter: 'url(#' + id + ')' }}
      />
    </>
  )
}
