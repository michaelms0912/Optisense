// node tools/detector/replay.mjs [recording.mp4 labels.json] [--details]
// Score every sampled frame, including frames without a marked head. Keep
// these labels out of both model fitting and the event-generation script.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'

const files = process.argv.slice(2).filter((arg) => arg !== '--details')
assert.ok(files.length === 0 || files.length === 2, 'Expected both a video and a label file')
const [clip = 'src/sample.mp4', labels = 'tools/detector/sample-labels.json'] = files
const { color, frames, stride, heads, flicks } = JSON.parse(await readFile(labels, 'utf8'))
assert.ok(['red', 'purple', 'yellow'].includes(color))
assert.ok(Number.isInteger(stride) && stride > 0)
for (const [i, x, y, r] of [...heads, ...flicks]) {
  assert.ok(Number.isInteger(i) && i >= 0 && i < frames)
  assert.ok([x, y, r].every(Number.isFinite) && r > 0)
}
assert.ok(
  heads.every(([i]) => i % stride === 0),
  'Head outside the labeled frame grid',
)
assert.ok(flicks.every((row) => ['left', 'right', 'up', 'down'].includes(row[4])))

async function scan() {
  const server = await createServer({ server: { host: '127.0.0.1', port: 0, hmr: false } })
  let browser
  try {
    await server.listen()
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium' })
    const page = await browser.newPage()
    const url = server.resolvedUrls.local[0]
    await page.route(url, (route) =>
      route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }),
    )
    await page.route(url + 'recording', (route) => route.fulfill({ path: resolve(clip) }))
    await page.goto(url)
    return await page.evaluate(
      async ({ color, stride }) => {
        const { Analyzer, Outlines } = await import('/src/vision.ts')
        const { Input, BlobSource, MP4, QTFF, WEBM, MATROSKA, VideoSampleSink } =
          await import('/node_modules/mediabunny/dist/bundles/mediabunny.mjs')
        const blob = await (await fetch('/recording')).blob()
        const source = new BlobSource(blob)
        const input = new Input({ source, formats: [MP4, QTFF, WEBM, MATROSKA] })
        const track = await input.getPrimaryVideoTrack()
        const sink = new VideoSampleSink(track)
        const height = Math.round(
          (640 * (await track.getDisplayHeight())) / (await track.getDisplayWidth()),
        )
        const context = new OffscreenCanvas(640, height).getContext('2d', {
          alpha: false,
          willReadFrequently: true,
        })
        const preview = new Outlines()
        const analyzer = new Analyzer(color)
        const times = new Map(),
          heads = []
        let frames = 0
        for await (const sample of sink.samples()) {
          try {
            const time = sample.timestamp
            times.set(time, frames)
            sample.draw(context, 0, 0, 640, height)
            const pixels = context.getImageData(0, 0, 640, height).data
            analyzer.push(time, pixels, 640, height)
            if (frames % stride === 0) {
              for (const p of preview.detect(time, pixels, 640, height, color))
                heads.push([frames, 320 + p.x, height / 2 + p.y])
            }
            frames++
          } finally {
            sample.close()
          }
        }
        input.dispose()
        const events = analyzer.finish()
        const flicks = events
          .filter((e) => !e.ignored)
          .map((e) => [times.get(e.time), 320 - 640 * e.x, height * (0.5 - e.y), e.direction])
        return { frames, heads, flicks, held: events.length - flicks.length }
      },
      { color, stride },
    )
  } finally {
    await Promise.all([browser?.close(), server.close()])
  }
}

// A single ring or landing may explain at most one human annotation.
// A misplaced prediction therefore counts as both a false alarm and a miss.
function score(expected, predictions) {
  const extra = new Set(predictions)
  const missed = []
  for (const row of expected) {
    const [frame, x, y, radius, direction] = row
    let best,
      distance = radius + 1
    for (const point of extra) {
      if (Math.abs(point[0] - frame) > (direction ? 1 : 0) || point[3] !== direction) continue
      const d = Math.hypot(x - point[1], y - point[2])
      if (d <= distance) {
        best = point
        distance = d
      }
    }
    if (best) extra.delete(best)
    else missed.push(row)
  }
  if (process.argv.includes('--details')) console.log({ missed, extra: [...extra] })
  const matches = expected.length - missed.length
  const rate = (n) => (n ? ((100 * matches) / n).toFixed(1) + '%' : 'n/a')
  return {
    matches,
    extra: extra.size,
    missed: missed.length,
    precision: rate(predictions.length),
    recall: rate(expected.length),
  }
}

const measured = await scan()
assert.equal(measured.frames, frames, 'Label file does not match recording')
console.log(
  clip,
  color,
  'sampled frames',
  Math.ceil(frames / stride),
  'total frames',
  frames,
  'held flicks',
  measured.held,
)
console.table({ heads: score(heads, measured.heads), flicks: score(flicks, measured.flicks) })
