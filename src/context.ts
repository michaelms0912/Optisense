import type { Area, Session } from './types'
import type { PreviewFrame } from './video'

const maps =
  'Abyss Ascent Bind Breeze Corrode District Drift Fracture Glitch Haven Icebox Kasbah Lotus Pearl Piazza Split Sunset'.split(
    ' ',
  )
const agents =
  'Astra Breach Brimstone Chamber Clove Cypher Deadlock Fade Gekko Harbor Hush Iso Jett KAY/O Killjoy Miks Neon Omen Phoenix Raze Reyna Sage Skye Sova Tejo Veto Viper Vyse Waylay Yoru'.split(
    ' ',
  )

type Keys = Pick<Session, 'agentKey' | 'mapKey'>
const bits = [0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4]

// Compare only persistent, bright edge cells, never the empty background.
// Blank cells dominate both HUD regions. Counting them would match unrelated maps.
function similarity(a: string, b: string) {
  if (a.length !== b.length || a.slice(0, 4) !== b.slice(0, 4)) return 0
  let total = 0,
    overlap = 0
  for (let i = 4; i < a.length; i++) {
    const left = parseInt(a[i], 16),
      right = parseInt(b[i], 16)
    total += bits[left] + bits[right]
    overlap += bits[left & right]
  }
  return total ? (2 * overlap) / total : 0
}

/** Filename tags take precedence. If absent, try fixed HUD layouts the
 * player has labelled in History. Leave conflicting evidence unassigned. */
export function identify(name: string, keys: Keys, history: Session[]): Pick<Session, 'map' | 'agent'> {
  const tokens = name
    .replace(/\.(?:mp4|mov|mkv|webm)$/i, '')
    .toLowerCase()
    .replace(/kay[ _/-]o(?=$|[^a-z0-9])/g, 'kayo')
    .split(/[^a-z0-9]+/)
  const detect = (field: 'agent' | 'map', names: string[]) => {
    const tagged = names.filter((n) => tokens.includes(n.toLowerCase().replace('/', '')))
    if (field === 'map' && tokens.some((t, i) => t === 'the' && tokens[i + 1] === 'range'))
      tagged.push('The Range')
    if (tagged.length) return tagged.length === 1 ? tagged[0] : undefined
    const key = field === 'agent' ? 'agentKey' : 'mapKey'
    const query = keys[key]
    if (!query) return
    const labels = new Set<string>()
    let match: string | undefined
    let best = 0
    for (const clip of history) {
      const reference = clip[key],
        label = clip[field]
      if (clip.demo || !reference || !label) continue
      const score = similarity(query, reference)
      if (score >= 0.7) labels.add(label.trim().toLowerCase())
      if (score > best) {
        best = score
        match = label
      }
      if (labels.size > 1) return
    }
    if (best >= 0.84 && labels.size === 1) return match
  }
  const map = detect('map', maps)
  const agent = detect('agent', agents)
  return { ...(map && { map }), ...(agent && { agent }) }
}

function light(pixels: Uint8ClampedArray, i: number) {
  return (pixels[i] + pixels[i + 1] * 2 + pixels[i + 2]) >> 2
}

// Screen-space white lettering and icon strokes stand out against the HUD.
// Use contrast as well as brightness so a pale sky isn't mistaken for text.
function stroke(p: Uint8ClampedArray, i: number, stride: number, min: number) {
  const v = light(p, i)
  return (
    v >= min &&
    Math.max(p[i], p[i + 1], p[i + 2]) - Math.min(p[i], p[i + 1], p[i + 2]) < 52 &&
    v - Math.min(light(p, i - stride), light(p, i + stride), light(p, i - 8), light(p, i + 8)) > 36
  )
}

class HudPattern {
  private readonly totals: Uint32Array
  private readonly seen: Uint8Array
  private count = 0
  constructor(
    private cols: number,
    private rows: number,
    private area: Area,
    private min: number,
  ) {
    this.totals = new Uint32Array(cols * rows)
    this.seen = new Uint8Array(cols * rows)
  }
  add(p: Uint8ClampedArray, w: number, h: number, ignore: Area[]) {
    const a = this.area
    if (
      ignore.some(
        (b) =>
          b.x < a.x + a.width && b.x + b.width > a.x && b.y < a.y + a.height && b.y + b.height > a.y,
      )
    )
      return
    this.seen.fill(0)
    const x0 = Math.round(w * a.x),
      y0 = Math.round(h * a.y),
      width = Math.round(w * a.width),
      height = Math.round(h * a.height)
    for (let y = 0; y < height; y++) {
      const row = Math.floor((y * this.rows) / height) * this.cols
      for (let x = 0, i = ((y0 + y) * w + x0) * 4; x < width; x++, i += 4) {
        if (stroke(p, i, 8 * w, this.min)) this.seen[row + Math.floor((x * this.cols) / width)] = 1
      }
    }
    for (let i = 0; i < this.seen.length; i++) this.totals[i] += this.seen[i]
    this.count++
  }
  key(h: number) {
    if (this.count < 6) return
    let key = '1' + h.toString(16).padStart(3, '0')
    let active = 0
    const sections = new Set<number>()
    for (let i = 0; i < this.totals.length; i += 4) {
      let nibble = 0
      for (let j = i; j < i + 4; j++) {
        if (this.totals[j] < 0.68 * this.count) continue
        active++
        sections.add(Math.floor(((j % this.cols) * 4) / this.cols))
        nibble |= 1 << (j - i)
      }
      key += nibble.toString(16)
    }
    if (active >= 32 && active < this.totals.length * 0.42 && sections.size >= 2) return key
  }
}

/** A single pass over sparse samples. Never cut or renumber the video.
 * After a long pause, the first changed frame goes straight to the detector. */
export class SceneCheck {
  private previous: Uint8Array
  private lastMotion = 0
  private lastPattern = -Infinity
  private lastHud = -Infinity
  private missingSince = Infinity
  private observerSince = Infinity
  private hudFrames = 0
  private hasHud = false
  private healthMask: Uint8Array
  private agent = new HudPattern(96, 10, { x: 0.34, y: 0.905, width: 0.32, height: 0.05 }, 155)
  private map = new HudPattern(40, 32, { x: 0.012, y: 0.075, width: 0.3, height: 0.34 }, 115)
  constructor(
    private w: number,
    private h: number,
    private ignore: Area[] = [],
  ) {
    this.previous = new Uint8Array(Math.ceil(w / 6) * Math.ceil(h / 6))
    this.healthMask = new Uint8Array(Math.ceil(w * 0.14 + 2) * Math.ceil(h * 0.05 + 2))
  }
  skip(t: number, p: Uint8ClampedArray) {
    const { w, h } = this
    let lo = 255,
      hi = 0,
      changed = 0,
      n = 0
    for (let y = Math.floor(h * 0.13); y < h * 0.84; y += 6) {
      for (let x = Math.floor(w * 0.08), i = (y * w + x) * 4; x < w * 0.92; x += 6, i += 24) {
        const l = light(p, i)
        lo = Math.min(lo, l)
        hi = Math.max(hi, l)
        if (Math.abs(l - this.previous[n]) > 12) changed++
        this.previous[n++] = l
      }
    }
    if (changed >= 2) this.lastMotion = t
    const still = t - this.lastMotion > 1.4 || hi - lo < 10
    if (h < 180) return still
    if (t - this.lastHud >= 0.1 || t - this.missingSince >= 0.5 || t - this.observerSince >= 0.3) {
      this.lastHud = t
      let overlap = 0
      const letters = (x0: number, y0: number, x1: number, y1: number, mask?: Uint8Array) => {
        let count = 0
        let index = 0
        for (let y = Math.floor(y0 * h); y < y1 * h; y++) {
          for (let x = Math.floor(x0 * w), i = (y * w + x) * 4; x < x1 * w; x++, i += 4) {
            const on = stroke(p, i, 8 * w, 155)
            if (on) count++
            if (mask) {
              if (on && mask[index]) overlap++
              mask[index++] = Number(on)
            }
          }
        }
        return (count * 640 * 360) / (w * h)
      }
      const health = letters(0.22, 0.922, 0.35, 0.969, this.healthMask)
      const abilities = letters(0.35, 0.905, 0.656, 0.955)
      const hud = health > 32 && abilities > 30
      // Require persistent strokes in the health display before using its
      // absence as evidence. A passing white texture can light both windows.
      this.hudFrames = hud && (overlap * 640 * 360) / (w * h) > health * 0.42 ? this.hudFrames + 1 : 0
      if (this.hudFrames >= 5) this.hasHud = true
      // In-game replays can show silhouettes through walls. Look for the
      // player name and the opposite replay prompt, persistent on both sides.
      const observer =
        hud && letters(0.06, 0.754, 0.1, 0.794) > 24 && letters(0.846, 0.794, 0.97, 0.822) > 68
      this.observerSince = observer ? Math.min(this.observerSince, t) : Infinity
      if (health > 16 || abilities > 18) {
        this.missingSince = Infinity
        if (hud && !observer && changed >= 2 && t - this.lastPattern >= 0.24) {
          this.lastPattern = t
          this.agent.add(p, w, h, this.ignore)
          this.map.add(p, w, h, this.ignore)
        }
      } else {
        // Require a previously established HUD and a sustained disappearance.
        // A clip with a hidden HUD or a practice simulator still works.
        if (this.hasHud) this.missingSince = Math.min(this.missingSince, t)
      }
    }
    return still || t - this.missingSince >= 0.5 || t - this.observerSince >= 0.3
  }
  keys(): Keys {
    return { agentKey: this.agent.key(this.h), mapKey: this.map.key(this.h) }
  }
}

/** Assess the source, before the worker's optional frame-rate cap and resize. */
export function qualityCheck(frames: PreviewFrame[]) {
  if (!frames.length) return
  const { sourceWidth, sourceHeight } = frames[0]
  const rates = frames
    .map((f) => f.sourceFps)
    .filter((n): n is number => !!n && Number.isFinite(n))
    .sort((a, b) => a - b)
  const fps = Math.round(rates[Math.floor(rates.length / 2)])
  const notes: string[] = []
  if (sourceHeight && sourceHeight < 720)
    notes.push('Small heads may lose detail. Try recording at 720p or higher.')
  if (fps < 30) notes.push('Fast flicks may fall between frames. Aim for 30 fps or more.')
  let dark = 0,
    flat = 0
  for (const { pixels, width, height } of frames) {
    let sum = 0,
      sum2 = 0,
      n = 0
    for (let y = Math.floor(height * 0.15); y < height * 0.84; y += 8) {
      for (let x = Math.floor(width * 0.1); x < width * 0.9; x += 8) {
        const l = light(pixels, (y * width + x) * 4)
        sum += l
        sum2 += l * l
        n++
      }
    }
    if (sum / n < 32) dark++
    else if (sum2 / n - (sum / n) ** 2 < 121) flat++
  }
  if (dark > frames.length / 2)
    notes.push('Most sampled frames are very dark. Check your capture brightness.')
  else if (flat > frames.length / 2)
    notes.push('Little contrast in most samples. Check for loading screens or washed-out footage.')
  return {
    source: [
      sourceWidth && sourceHeight && sourceWidth + ' × ' + sourceHeight,
      fps && 'about ' + fps + ' fps',
    ]
      .filter(Boolean)
      .join(' · '),
    warning: notes.join(' '),
  }
}
