// Run `node tools/sample-events.mjs` from the project root.
// Store only the motion up to each landing so opening the site needs no decoding.
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'

const server = await createServer({ server: { host: '127.0.0.1', port: 0, hmr: false } })
let browser
try {
  await server.listen()
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium' })
  const page = await browser.newPage()
  // Load only the detector and clip. This also lets us rebuild a missing JSON file.
  const url = server.resolvedUrls.local[0]
  await page.route(url, (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }))
  await page.goto(url)
  const events = await page.evaluate(async () => {
    const { analyze } = await import('/src/video.ts')
    const { defaults } = await import('/src/data.ts')
    const { default: clip } = await import('/src/sample.mp4?url')
    const blob = await (await fetch(clip)).blob()
    const file = new File([blob], 'Practice sample.mp4', { type: 'video/mp4' })
    const { events } = await analyze(file, { ...defaults, quality: 'balanced' }, () => {}).result
    return events.map(({ time, outcome, direction, flickMs, x, y, trace }) => ({
      time,
      outcome,
      direction,
      flickMs,
      x,
      y,
      // flickMs is rounded to the nearest millisecond.
      trace: trace.filter((p) => p.time >= time - (flickMs + 0.5) / 1000 && p.time <= time),
    }))
  })
  const outcomes = events.map((e) => e.outcome[0].toUpperCase()).join('')
  assert.equal(outcomes, 'OAAOAUAOAAOA'.repeat(3).slice(0, -1) + 'O')
  for (const e of events) {
    assert.equal(e.trace.at(-1).time, e.time)
    assert.equal(Math.round((e.time - e.trace[0].time) * 1000), e.flickMs)
  }
  const json = JSON.stringify(events, (_, v) => (typeof v === 'number' ? +v.toFixed(5) : v))
  await writeFile(new URL('../src/sample-events.json', import.meta.url), json + '\n')
  console.log(events.length, 'sample flicks written')
} finally {
  await Promise.all([browser?.close(), server.close()])
}
