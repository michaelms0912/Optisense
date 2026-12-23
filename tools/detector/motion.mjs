// Pan each annotated still by known offsets, without generating or saving
// video files. This measures the tracker on controlled motion only.
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Analyzer } from '../../src/vision.ts'

const [cache, comparison] = process.argv.slice(2)
const Tracker = comparison ? (await import(pathToFileURL(resolve(comparison)))).Analyzer : Analyzer
const labels = readFileSync(new URL('./heads.tsv', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .slice(1)
const width = 640,
  height = 360
const buffer = new Uint8ClampedArray(width * height * 4)
function pan(original, dx, dy) {
  buffer.fill(0)
  const x0 = Math.max(0, -dx),
    x1 = Math.min(width, width - dx)
  for (let y = Math.max(0, -dy); y < Math.min(height, height - dy); y++) {
    buffer.set(
      original.subarray(4 * (y * width + x0), 4 * (y * width + x1)),
      4 * ((y + dy) * width + x0 + dx),
    )
  }
}

for (const fps of [20, 30]) {
  let found = 0,
    correct = 0,
    extras = 0,
    held = 0
  for (const [index, row] of labels.entries()) {
    const [id, x, y, r] = row.split('\t').map(Number)
    const pixels = readFileSync(join(cache, 'fps', id + '.rgba'))
    const sign = index % 2 ? 1 : -1
    const tracker = new Tracker('red')
    // The scene moves by 96 px over 200 ms. Start 150 ms after the
    // beginning. Keep the landing visible for 200 ms.
    const start = Math.round(0.15 * fps),
      stop = start + 0.2 * fps
    for (let k = 0; k <= stop + 0.2 * fps; k++) {
      const f = Math.min(1, Math.max(0, (k - start) / (stop - start)))
      pan(pixels, Math.round(width / 2 - x + sign * 96 * (1 - f)), Math.round(height / 2 - y))
      tracker.push(k / fps, buffer, width, height)
    }
    const events = tracker.finish()
    const hit = events.find(
      (e) =>
        Math.abs(e.time - stop / fps) <= 1 / fps + 1e-6 &&
        e.direction === (sign > 0 ? 'right' : 'left') &&
        Math.hypot(e.x * width, e.y * height) <= r + 1,
    )
    extras += events.length - Number(!!hit)
    if (hit) {
      found++
      if (hit.ignored) held++
      else if (hit.outcome === 'accurate') correct++
    }
  }
  console.log({ fps, trials: labels.length, found, correct, held, extras })
}
