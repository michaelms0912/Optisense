import { useId, useSyncExternalStore, useEffect, useRef, useState } from 'react'
import {
  accentColor,
  accents,
  backgroundColor,
  backgrounds,
  readAppearance,
  type Accent,
  type Background,
} from './toolModel'
import mouse from './mouse.webp'

const storageKey = 'optisense.appearance'
function loadAppearance() {
  try {
    return { ...readAppearance(localStorage.getItem(storageKey)), failed: false }
  } catch {
    return { ...readAppearance(null), failed: true }
  }
}

type Preferences = ReturnType<typeof readAppearance>
function applyColors({ accent, background }: Preferences) {
  const root = document.documentElement
  const base = backgroundColor(background)
  root.style.setProperty('--base', base)
  root.style.setProperty('--lime', accentColor(accent))
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', base)
}

let current = loadAppearance()
if (typeof document !== 'undefined') applyColors(current)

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

function update(next: Preferences & { failed: boolean }) {
  if (next.accent !== current.accent || next.background !== current.background) applyColors(next)
  current = next
  listeners.forEach((listener) => listener())
}

export function saveAppearance(change: Partial<Preferences>) {
  const { accent, background, sight } = { ...current, ...change }
  const next = { accent, background, sight }
  try {
    localStorage.setItem(storageKey, JSON.stringify(next))
  } catch {
    update({ ...next, failed: true })
    return
  }
  update({ ...next, failed: false })
}

function Palette<T extends string>({
  label,
  choices,
  selection,
  color,
  choose,
}: {
  label: 'Background' | 'Accent'
  choices: Record<string, string>
  selection: T
  color: string
  choose: (value: T) => void
}) {
  const custom = selection.startsWith('#')
  const name = label.toLowerCase()
  const adjusted = custom && selection.toLowerCase() !== color.toLowerCase()
  return (
    <div className={`themePalette ${name}Palette`} role="group" aria-label={label}>
      <div className="paletteTitle">
        <span>{label}</span>
        <span aria-live="polite">{custom ? color.toUpperCase() : selection}</span>
      </div>
      <div className="paletteRow">
        {Object.entries(choices).map(([key, hex]) => (
          <button
            key={key}
            type="button"
            aria-label={key + ' ' + name}
            title={key}
            aria-pressed={key === selection}
            onClick={() => choose(key as T)}
          >
            <i style={{ backgroundColor: hex }} />
          </button>
        ))}
        <label className="customSwatch" data-selected={custom} title={'Custom ' + name}>
          <i style={custom ? { backgroundColor: color } : undefined}>
            <svg
              width="16"
              height="16"
              viewBox="0 0 16 16"
              aria-hidden="true"
              stroke="currentColor"
              strokeWidth="1.5"
              fill="none"
            >
              <path d="M3 8h10M8 3v10" />
            </svg>
          </i>
          <input
            type="color"
            aria-label={'Custom ' + name}
            value={custom ? selection : color}
            onChange={(e) => choose(e.currentTarget.value as T)}
          />
        </label>
      </div>
      {adjusted && <p>{label === 'Background' ? 'Darkened' : 'Lightened'} to keep text readable.</p>}
    </div>
  )
}

export function AppearanceMenu() {
  const { accent, background, failed } = useAppearance()
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const id = useId()
  function close() {
    setOpen(false)
    trigger.current?.focus({ preventScroll: true })
  }
  useEffect(() => {
    function sync(e: StorageEvent) {
      if (e.key === storageKey || e.key === null) update(loadAppearance())
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [])
  useEffect(() => {
    if (!open) return
    panel.current?.focus({ preventScroll: true })
    function outside(e: Event) {
      if (e.target instanceof Node && !root.current?.contains(e.target)) setOpen(false)
    }
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault()
        close()
      }
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  return (
    <div className="appearanceAnchor" ref={root}>
      <button
        type="button"
        className="appearanceTrigger"
        ref={trigger}
        aria-label="Appearance"
        title="Appearance"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((v) => !v)}
      >
        <svg aria-hidden="true" width="22" height="22" viewBox="0 0 22 22" fill="currentColor">
          <circle cx="11" cy="5" r="1.75" />
          <circle cx="11" cy="11" r="1.75" />
          <circle cx="11" cy="17" r="1.75" />
        </svg>
      </button>
      {open && (
        <div
          className="themeMenu"
          ref={panel}
          role="dialog"
          aria-label="Appearance"
          tabIndex={-1}
          id={id}
        >
          <div className="themeHeading">
            <h2>Appearance</h2>
            <button aria-label="Close" onClick={close}>
              <svg
                viewBox="0 0 16 16"
                width="16"
                height="16"
                aria-hidden="true"
                stroke="currentColor"
                strokeWidth="1.5"
              >
                <path d="m3 3 10 10M3 13 13 3" />
              </svg>
            </button>
          </div>
          <Palette<Background>
            label="Background"
            choices={backgrounds}
            selection={background}
            color={backgroundColor(background)}
            choose={(background) => saveAppearance({ background })}
          />
          <Palette<Accent>
            label="Accent"
            choices={accents}
            selection={accent}
            color={accentColor(accent)}
            choose={(accent) => saveAppearance({ accent })}
          />
          <div className="themeFoot">
            <button onClick={() => saveAppearance({ accent: 'Lime', background: 'Carbon' })}>
              Reset colors
            </button>
            {!failed && <span>Saved on this device</span>}
          </div>
          {failed && <p role="alert">Storage unavailable. Changes last until you reload.</p>}
        </div>
      )}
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
          {/* Clip the photograph's dark studio backdrop so every page color
              reaches the edge of the shell without tinting its reflections. */}
          <clipPath id={id + '-shell'} clipPathUnits="objectBoundingBox">
            <path
              transform={`scale(${1 / 1983} ${1 / 793})`}
              d="M113 511 Q111 505 120 500 L355 373 C382 287 485 219 578 276
                 C792 202 989 119 1206 115 C1510 109 1754 269 1853 524
                 Q1860 542 1846 555 Q1796 612 1766 620 C1656 652 1170 679 350 680
                 Q205 677 132 540 Z"
            />
          </clipPath>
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
        style={{ filter: 'url(#' + id + ')', clipPath: 'url(#' + id + '-shell)' }}
      />
    </>
  )
}
