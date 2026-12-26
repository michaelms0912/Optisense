// Stress the existing labeled frames without writing transformed footage.
// node --import tsx tools/detector/yellow.mjs <prepare.py cache> [path/to/vision.ts]
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const [cache, comparison] = process.argv.slice(2)
const { Outlines } = await import(
  comparison ? pathToFileURL(resolve(comparison)) : '../../src/vision.ts'
)
const detector = new Outlines()
const labels = readFileSync(new URL('yellow.tsv', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .slice(1)
  .map((line) => {
    const [name, ...box] = line.split('\t')
    const frame = readFileSync(join(cache, 'yellow', name.replace('.jpg', '.rgba')))
    assert.equal(frame.length, 640 * 360 * 4)
    return { frame, box: box.map(Number) }
  })

const stride = 640 * 4
const pixels = new Uint8ClampedArray(stride * 360)
for (const [test, gain, saturation, block] of [
  ['original', 1, 1, false],
  ['shadow', 0.52, 1, false],
  ['muted', 1, 0.5, false],
  ['shadow + muted', 0.7, 0.62, false],
  ['2x2 chroma', 1, 0.86, true],
]) {
  let hits = 0,
    extra = 0
  for (const {
    frame,
    box: [x, y, w, h],
  } of labels) {
    // The block test averages chroma over adjacent pixels while keeping
    // each pixel's brightness. This is a proxy for further color loss.
    for (let p = 0; p < pixels.length; p += 4) {
      const base = (frame[p] + 2 * frame[p + 1] + frame[p + 2]) / 4
      if (block) {
        const a = p - (p % 8) - (Math.floor(p / stride) % 2) * stride
        for (let k = a; k < a + 3; k++)
          pixels[p + k - a] = (frame[k] + frame[k + 4] + frame[k + stride] + frame[k + stride + 4]) / 4
      } else {
        pixels[p] = frame[p]
        pixels[p + 1] = frame[p + 1]
        pixels[p + 2] = frame[p + 2]
      }
      const light = (pixels[p] + 2 * pixels[p + 1] + pixels[p + 2]) / 4
      for (let k = p; k < p + 3; k++) pixels[k] = gain * (base + saturation * (pixels[k] - light))
      pixels[p + 3] = frame[p + 3]
    }
    const found = detector.detect(0, pixels, 640, 360, 'yellow')
    const hit = Number(
      found.some((r) => Math.abs(320 + r.x - x) <= w / 2 && Math.abs(180 + r.y - y) <= h / 2),
    )
    hits += hit
    extra += found.length - hit
  }
  console.log(test, 'centers in box', hits, 'of', labels.length, 'extra rings', extra)
}
