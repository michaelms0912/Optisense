// Use the runtime feature extractor for training, including the exact same scaling.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Outlines } from '../../src/vision.ts'
import { PersonFilter } from '../../src/person.ts'

const cache = process.argv[2]
const records = []
const filter = new PersonFilter()
let pixels
const load = (name) => {
  pixels = new Uint8ClampedArray(readFileSync(join(cache, name + '.rgba')))
  if (pixels.length !== 640 * 360 * 4) throw Error(name)
}
function add(kind, color, x, top, height) {
  const vector = filter.describe(pixels, 640, 360, color, x, top, height)
  records.push(Float32Array.of(kind, ...vector))
}
function candidates(color, accept) {
  new Outlines([], {
    score: (_pixels, _w, _h, _color, x, y, h) => {
      accept(x, y, h)
      return -1
    },
  }).detect(0, pixels, 640, 360, color)
}

// Unavoidable player areas are excluded from the negative examples.
const clips = readFileSync(new URL('./abilities.tsv', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .slice(1)
for (const line of clips) {
  const [name, , omit] = line.split('\t')
  load(name)
  const [left, top, right, bottom] = omit.split(',').map(Number)
  const valid = (x, y, h) =>
    omit === '-' || x + 0.4 * h < left || x - 0.4 * h > right || y + h < top || y > bottom
  for (const color of ['red', 'yellow', 'purple']) {
    candidates(color, (x, y, h) => {
      if (valid(x, y, h)) add(-2, color, x, y, h)
    })
    // Include effects even when an outline color doesn't match this particular frame.
    for (const x of [150, 235, 320, 405, 490])
      for (const h of [52, 114]) {
        const y = 180 - h * 0.4
        if (valid(x, y, h)) add(-1, color, x, y, h)
      }
  }
}

// Reserve frames 0–139 for evaluation. The other images have labeled
// teammate and enemy boxes. Use enemy boxes fully inside the analysis region as positives.
const frames = JSON.parse(readFileSync(join(cache, 'players.json'), 'utf8'))
for (let i = 140; i < frames.length; i++) {
  load('fps/' + i)
  const boxes = frames[i]
  const whole = boxes.filter(
    (b) =>
      b.enemy &&
      b.h >= 28 &&
      b.h <= 220 &&
      b.y - b.h / 2 >= 47 &&
      b.y + b.h / 2 <= 302 &&
      b.x - b.w / 2 > 140 &&
      b.x + b.w / 2 < 500,
  )
  candidates('red', (x, y, h) => {
    if (
      whole.some(
        (b) =>
          Math.abs(b.x - x) < b.w / 2 + 1 &&
          Math.abs(y - b.y + b.h / 2) < b.h * 0.1 &&
          h > b.h * 0.45 &&
          h < b.h * 1.2,
      )
    ) {
      add(2, 'red', x, y, h)
    } else if (
      !boxes.some(
        (b) => b.enemy && Math.abs(b.x - x) < b.w / 2 + 2 && Math.abs(y + 0.1 * h - b.y) < b.h / 2 + 2,
      )
    ) {
      add(-2, 'red', x, y, h)
    }
  })
  for (const { x, y, h } of whole) {
    for (const dx of [-0.06, 0, 0.06])
      for (const scale of [0.85, 1]) {
        add(1, 'red', x + h * dx, y - h * 0.5, h * scale)
      }
  }
}

// Hard negatives identified in a sweep of the demos. Each row labels a
// specific crop, so the other players in the same clip remain unlabelled.
for (const row of readFileSync(new URL('./clutter.tsv', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .slice(1)) {
  const [name, seconds, color, ...position] = row.split('\t')
  const [x, y, h] = position.map(Number)
  load(name + '-' + seconds)
  for (const dx of [-0.035, 0, 0.035]) add(-2, color, x + dx * h, y - h * 0.1, h)
}

// Vary spacing and scale to keep adjacent players distinct. Include plain
// architectural edges and geometric effects that can also have a narrow top.
function outline(x, h, halfWidth, thickness = 1) {
  let previous
  for (let y = 0; y < h; y++) {
    const half = Math.max(1, Math.round(h * halfWidth(y / h)))
    const outer = Math.max(half, previous ?? half)
    const inner = y === 0 || y === h - 1 ? 0 : Math.min(previous ?? half, half) - thickness
    for (let dx = -outer; dx < outer; dx++)
      if (dx < -inner || dx >= inner) pixels.set([241, 31, 48, 255], 4 * ((y + 120) * 640 + x + dx))
    previous = half
  }
}
for (const h of [28, 36, 42, 54, 72, 90, 108, 140]) {
  for (const thick of [1, 2]) {
    for (const shape of [
      (v) => 0.2 * Math.sqrt(4 * v * (1 - v)),
      (v) => 0.46 * Math.min(v, 1 - v),
      (v) => 0.32 * Math.min(v, 1 - v),
      (v) => v * 0.17,
      () => 0.09,
      () => 0.18,
      (v) => 0.04 + 0.15 * v,
      (v) => (v < 0.33 ? 0.17 : 0.055),
      (v) => (v < 0.6 ? 0.26 * Math.sqrt(1 - (v / 0.3 - 1) ** 2) : 0.04),
    ]) {
      pixels = new Uint8ClampedArray(640 * 360 * 4)
      outline(320, h, shape, thick)
      add(-2, 'red', 320, 120, h)
    }
    // Outlined training dummies also have a seam between the legs, and a
    // visible border across the collar. Keep variations of both in the set.
    for (const crown of [0.145, 0.19, 0.22]) {
      pixels = new Uint8ClampedArray(640 * 360 * 4)
      // The floor or wall behind a target is normally brighter than its armor.
      for (let y = 114; y < 130 + h; y++)
        for (let x = 320 - h; x < 320 + h; x++) pixels.set([100, 114, 130, 255], (y * 640 + x) * 4)
      const edge = [241, 31, 48, 255]
      for (let y = 0; y < h; y++) {
        const half = Math.round(h * (y < h * crown ? 0.095 : y < 0.6 * h ? 0.175 : 0.15))
        for (let dx = -half; dx < half; dx++) {
          const border =
            dx < -half + thick ||
            dx >= half - thick ||
            y < thick ||
            y >= h - thick ||
            Math.abs(y - crown * h) < thick ||
            Math.abs(y - 0.6 * h) < thick ||
            (y > 0.6 * h && Math.abs(dx) < thick + 1)
          pixels.set(border ? edge : [57, 68, 98, 255], 4 * ((y + 120) * 640 + 320 + dx))
        }
      }
      for (const shift of [-1, 0, 1]) add(2, 'red', 320 + shift, 119, h + 2)
    }
    for (const separation of [0, 0.43, 0.48, 0.54, 0.58]) {
      pixels = new Uint8ClampedArray(640 * 360 * 4)
      const shape = (v) => (v < 0.18 ? 0.075 : 0.185)
      outline(320, h, shape, thick)
      if (separation) outline(320 + Math.round(h * separation), h, shape, thick)
      add(2, 'red', 320, 120, h)
    }
  }
}

writeFileSync(join(cache, 'features.bin'), Buffer.concat(records.map((r) => Buffer.from(r.buffer))))
console.log(
  'Reference frames',
  clips.length,
  'player frames',
  frames.length - 140,
  'training windows',
  records.length,
)
