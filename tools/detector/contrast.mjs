// A paired synthetic check. Match the target path while changing what the
// camera does, so a strafing bot is not mistaken for a camera flick.
// node --import tsx tools/detector/contrast.mjs [path/to/vision.ts] [--details]
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const comparison = process.argv.slice(2).find((s) => !s.startsWith('--'))
const { Analyzer } = await import(
  comparison ? pathToFileURL(resolve(comparison)) : '../../src/vision.ts'
)
const details = process.argv.includes('--details')
const width = 640,
  height = 360
const frame = new Uint8ClampedArray(width * height * 4)
const pad = 160,
  stride = width + 2 * pad
const wall = new Uint8ClampedArray(stride * (height + 2 * pad) * 4)
// Irregular slats, ledges and mortar lines give the background features
// along both axes. Crop a full frame throughout, without black borders.
for (let y = 0; y < height + 2 * pad; y++) {
  for (let x = 0; x < stride; x++) {
    const column = x % 101,
      row = y % 57
    let value = 84 + ((Math.floor(x / 101) * 13 + Math.floor(y / 57) * 23) % 57)
    if (row < 4 || column < 6 || (column > 74 && row > 12 && row < 38)) value -= 52
    if ((column >= 6 && column < 9) || row === 4) value += 45
    wall.set([value, value + 10, value + 20, 255], (stride * y + x) * 4)
  }
}

function crop(dx, dy) {
  for (let y = 0; y < height; y++) {
    const start = 4 * ((pad + y - dy) * stride + pad - dx)
    frame.set(wall.subarray(start, start + width * 4), y * width * 4)
  }
}

const colors = {
  red: [245, 35, 48, 255],
  yellow: [247, 223, 51, 255],
  purple: [190, 85, 240, 255],
}
const suit = [58, 69, 98, 255],
  sight = [255, 255, 255, 255]
function paint(x, y, w, h, color) {
  for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) frame.set(color, (j * width + i) * 4)
}

function draw(kind, x, y, color) {
  x += width / 2
  y += height / 2
  if (kind === 'orb') {
    for (let dy = -17; dy <= 17; dy++) {
      const r = Math.round(Math.sqrt(17 * 17 - dy * dy))
      paint(x - r, y + dy, 2 * r + 1, 1, color)
      if (r > 3 && Math.abs(dy) < 15) paint(x - r + 3, y + dy, 2 * r - 5, 1, suit)
    }
  } else {
    // Adapt the four outlined panels of tests/fixture.py, with the head
    // centered at (x,y). The lamp substitutes an arch and a thin post.
    const panels =
      kind === 'lamp'
        ? [
            [-6, -6, 13, 18],
            [-2, 12, 5, 36],
            [-9, 48, 19, 6],
          ]
        : [
            [-5, -5, 11, 11],
            [-9, 6, 19, 21],
            [-8, 27, 7, 22],
            [2, 27, 7, 22],
          ]
    for (const [u, v, w, h] of panels) {
      paint(x + u, y + v, w, h, color)
      paint(x + u + 2, y + v + 2, w - 4, h - 4, suit)
    }
  }
  for (const d of [-7, 3]) {
    paint(320 + d, 180, 5, 1, sight)
    paint(320, 180 + d, 1, 5, sight)
  }
}

// Alternate cardinal and oblique approaches. Positive y points down.
const directions = [
  ['right', 1, 0],
  ['right', 1, -0.5],
  ['left', -1, 0],
  ['left', -1, 0.5],
  ['up', 0, -1],
  ['up', -0.5, -1],
  ['down', 0, 1],
  ['down', 0.5, 1],
]
const outcomes = ['over', 'accurate', 'under']
const negatives = ['strafe', 'slow', 'sweep', 'cut', 'orb', 'lamp']
const rates = [20, 30, 60]

function trial(kind, fps, color, index) {
  const [direction, ux, uy] = directions[index]
  const tracker = new Analyzer(color)
  const expected = outcomes.includes(kind)
  const begin = Math.round(0.2 * fps)
  const span = Math.round((kind === 'slow' ? 1 : [0.15, 0.2, 0.25][index % 3]) * fps)
  const stop = begin + span
  const from = [72, 84, 96, 80][index % 4]
  const end = kind === 'sweep' ? -from : kind === 'under' ? 14 : kind === 'over' ? -14 : 0
  const xEnd = Math.round(end * ux),
    yEnd = Math.round(end * uy)
  for (let i = 0; i <= stop + Math.round(0.2 * fps); i++) {
    const u = Math.min(1, Math.max(0, (i - begin) / span))
    const f =
      kind === 'cut' ? Number(u >= 0.5) : kind === 'slow' || kind === 'sweep' ? u : u * u * (3 - 2 * u)
    const dx = Math.round(ux * (from + (end - from) * f)),
      dy = Math.round(uy * (from + (end - from) * f))
    if (kind === 'strafe') crop(0, 0)
    else crop(dx, dy)
    draw(kind, dx, dy, colors[color])
    tracker.push(i / fps, frame, width, height)
  }
  const all = tracker.finish()
  // One prediction per trial at most, with the same one-frame and head
  // radius + 1 px tolerance as motion.mjs. Duplicates always count as extra.
  const matches = (e) =>
    expected &&
    e.direction === direction &&
    Math.abs(e.time * fps - stop) <= 1 + 1e-6 &&
    Math.hypot(e.x * width + xEnd, e.y * height + yEnd) <= 6
  const hit = all.find((e) => !e.ignored && matches(e))
  const held = !hit && all.find((e) => e.ignored && matches(e))
  const ignored = all.filter((e) => e.ignored).length
  const extra = all.length - ignored - Number(!!hit)
  const correct = hit?.outcome === kind
  if (details && ((expected && !correct) || extra || ignored)) {
    console.log({
      kind,
      fps,
      color,
      index,
      direction,
      stop,
      xEnd,
      yEnd,
      events: all.map((e) =>
        [
          e.direction,
          e.outcome,
          Math.round(e.time * fps),
          Math.round(-e.x * width),
          Math.round(-e.y * height),
          e.ignored ? 'held' : 'included',
        ].join(' '),
      ),
    })
  }
  return { expected, hit: !!hit, correct, extra, ignored, held: !!held }
}

const counts = {}
function add(group, result) {
  const row = (counts[group] ??= {
    trials: 0,
    expected: 0,
    hits: 0,
    correct: 0,
    extra: 0,
    ignored: 0,
    heldMatches: 0,
    cleanNegatives: 0,
  })
  row.trials++
  row.expected += Number(result.expected)
  row.hits += Number(result.hit)
  row.correct += Number(result.correct)
  row.extra += result.extra
  row.ignored += result.ignored
  row.heldMatches += Number(result.held)
  row.cleanNegatives += Number(!result.expected && !result.extra)
}

for (const fps of rates) {
  for (const color of Object.keys(colors)) {
    for (let i = 0; i < directions.length; i++) {
      // Equal numbers of positive and negative trials. Each negative
      // condition spans all four cardinal directions or their oblique pairs.
      const controls = negatives.filter((_, j) => (i + j + rates.indexOf(fps)) % 2 === 0)
      for (const kind of [...outcomes, ...controls]) {
        const result = trial(kind, fps, color, i)
        for (const group of ['all', fps + ' fps', color, kind]) add(group, result)
      }
    }
  }
}
console.table(counts)
const percent = (a, b) => (b ? ((100 * a) / b).toFixed(2) + '%' : 'n/a')
const { trials, expected, hits, correct, extra, cleanNegatives } = counts.all
console.log({
  precision: percent(hits, hits + extra),
  recall: percent(hits, expected),
  outcomeOnMatches: percent(correct, hits),
  correctOfExpected: percent(correct, expected),
  negativeTrialsWithoutIncludedEvents: percent(cleanNegatives, trials - expected),
})
