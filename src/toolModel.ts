// Assume the mouse starts in the middle, with the whole shell on the pad.
// Each side needs room for the same motion plus half the shell width.
export function padFit(cm360: number, pad: number, mouse: number, reach: number, degrees: number) {
  if (
    ![cm360, pad, mouse, reach, degrees].every((n) => Number.isFinite(n) && n > 0) ||
    pad <= mouse ||
    degrees > 360
  )
    return
  const clearance = (pad - mouse) / 2
  const travel = Math.min(reach, clearance)
  const required = (cm360 * degrees) / 360
  return {
    required,
    padWidth: 2 * required + mouse,
    travel,
    degrees: (360 * travel) / cm360,
    fitsPad: required <= clearance,
    fitsReach: required <= reach,
  }
}

export const accents = {
  Lime: '#bafa62',
  Ice: '#85dafa',
  Peach: '#ffab8f',
  Gold: '#ffd475',
  Rose: '#fba6c0',
  White: '#f4f5f7',
}
export const backgrounds = {
  Carbon: '#09090b',
  Graphite: '#212124',
  Slate: '#182334',
  Midnight: '#10142e',
  Pine: '#0d261f',
  Aubergine: '#251728',
}
export type Accent = keyof typeof accents | `#${string}`
export type Background = keyof typeof backgrounds | `#${string}`
const customColor = (s: string): s is `#${string}` => /^#[0-9a-f]{6}$/i.test(s)

// Mix toward black or white just until the actual 8-bit color meets the
// luminance limit. The picker and saved preference retain the original hue.
function adjustColor(hex: string, toward: 0 | 255, limit: number) {
  const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
  for (let k = 0; k <= 100; k++) {
    const color = rgb.map((v) => Math.round(v + ((toward - v) * k) / 100))
    const [r, g, b] = color.map((v) => (v <= 10 ? v / 3294.6 : ((v / 255 + 0.055) / 1.055) ** 2.4))
    const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b
    if (toward === 0 ? luminance <= limit : luminance >= limit) {
      if (k === 0) return hex
      return '#' + color.map((v) => v.toString(16).padStart(2, '0')).join('')
    }
  }
  return toward === 0 ? backgrounds.Carbon : accents.White
}

export function accentColor(accent: Accent) {
  return customColor(accent) ? adjustColor(accent.toLowerCase(), 255, 0.4) : accents[accent]
}

// Leave headroom for raised surfaces tinted with up to 8% white so muted
// labels (#a0a0a7) retain at least 4.5:1 contrast there as well.
export function backgroundColor(background: Background) {
  return customColor(background) ? adjustColor(background, 0, 0.018) : backgrounds[background]
}

export const standardSight = {
  enabled: false,
  color: '#ffffff',
  length: 8,
  gap: 0,
  thickness: 2,
  dot: false,
  outline: true,
}
export type Sight = typeof standardSight

/** Validate browser preferences independently of session history. */
export function readAppearance(raw: string | null): {
  accent: Accent
  background: Background
  sight: Sight
} {
  const defaults = { accent: 'Lime' as const, background: 'Carbon' as const, sight: standardSight }
  if (!raw) return defaults
  try {
    const { accent, background, sight } = JSON.parse(raw)
    const inRange = (v: number, min: number, max: number) => Number.isInteger(v) && v >= min && v <= max
    const validSight =
      sight &&
      typeof sight.enabled === 'boolean' &&
      typeof sight.color === 'string' &&
      customColor(sight.color) &&
      inRange(sight.length, 1, 16) &&
      inRange(sight.gap, 0, 10) &&
      inRange(sight.thickness, 1, 5) &&
      typeof sight.dot === 'boolean' &&
      typeof sight.outline === 'boolean'
    return {
      accent:
        typeof accent === 'string' && (Object.hasOwn(accents, accent) || customColor(accent))
          ? (accent as Accent)
          : defaults.accent,
      background:
        typeof background === 'string' &&
        (Object.hasOwn(backgrounds, background) || customColor(background))
          ? (background as Background)
          : defaults.background,
      sight: validSight ? sight : standardSight,
    }
  } catch {
    return defaults
  }
}
