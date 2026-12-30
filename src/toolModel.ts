// Horizontal degrees per mouse count at sensitivity 1, with default yaw,
// raw input, no acceleration, and no scoped/ADS multipliers.
export const yaw = {
  Valorant: 0.07,
  'Counter-Strike 2': 0.022,
  'Apex Legends': 0.022,
  'Overwatch 2': 0.0066,
  'Team Fortress 2': 0.022,
  'Quake Live': 0.022,
} as const
export type Game = keyof typeof yaw

export function convertSensitivity(
  game: Game,
  sensitivity: number,
  dpi: number,
  target: Game,
  targetDpi: number,
) {
  const validDpi = (n: number) => Number.isInteger(n) && n >= 1 && n <= 100000
  if (!validDpi(dpi) || !validDpi(targetDpi) || !(sensitivity > 0 && sensitivity <= 1000)) return
  const rotation = yaw[game] * dpi * sensitivity
  const value = rotation / (yaw[target] * targetDpi)
  const cm = (360 * 2.54) / rotation
  if (!Number.isFinite(cm) || !Number.isFinite(value) || value <= 0) return
  return { value, cm }
}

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
  White: '#f4f5f7',
}
export type Accent = keyof typeof accents | `#${string}`
const customAccent = (s: string): s is `#${string}` => /^#[0-9a-f]{6}$/i.test(s)

// Retain the selected hue, adding only enough white for small labels and the
// black type on accent buttons to remain readable against the dark workspace.
export function accentColor(accent: Accent) {
  if (!customAccent(accent)) return accents[accent]
  const rgb = [1, 3, 5].map((i) => parseInt(accent.slice(i, i + 2), 16))
  for (let k = 0; k <= 100; k++) {
    const color = rgb.map((v) => Math.round(v + ((255 - v) * k) / 100))
    const [r, g, b] = color.map((v) => (v <= 10 ? v / 3294.6 : ((v / 255 + 0.055) / 1.055) ** 2.4))
    if (0.2126 * r + 0.7152 * g + 0.0722 * b >= 0.32)
      return '#' + color.map((v) => v.toString(16).padStart(2, '0')).join('')
  }
  return accents.White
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
export function readAppearance(raw: string | null): { accent: Accent; sight: Sight } {
  const defaults = { accent: 'Lime' as const, sight: standardSight }
  if (!raw) return defaults
  try {
    const { accent, sight } = JSON.parse(raw)
    const inRange = (v: number, min: number, max: number) => Number.isInteger(v) && v >= min && v <= max
    const validSight =
      sight &&
      typeof sight.enabled === 'boolean' &&
      typeof sight.color === 'string' &&
      /^#[0-9a-f]{6}$/i.test(sight.color) &&
      inRange(sight.length, 1, 16) &&
      inRange(sight.gap, 0, 10) &&
      inRange(sight.thickness, 1, 5) &&
      typeof sight.dot === 'boolean' &&
      typeof sight.outline === 'boolean'
    return {
      accent:
        typeof accent === 'string' && (Object.hasOwn(accents, accent) || customAccent(accent))
          ? (accent as Accent)
          : 'Lime',
      sight: validSight ? sight : standardSight,
    }
  } catch {
    return defaults
  }
}
