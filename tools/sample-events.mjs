// Run `node tools/sample-events.mjs` from the project root.
// The short match opens in Duels.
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
  // Avoid loading the app so we can rebuild the data files from scratch.
  const url = server.resolvedUrls.local[0]
  await page.route(url, (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }))
  await page.goto(url)
  const match = await page.evaluate(async () => {
    const { analyze } = await import('/src/video.ts')
    const { sampleSettings } = await import('/src/data.ts')
    const { default: source } = await import('/src/sample.mp4?url')
    const file = new File([await (await fetch(source)).blob()], 'Valorant sample.mp4', {
      type: 'video/mp4',
    })
    const {
      events,
      audit,
      encounters,
      shotCues,
      duration,
      timeOrigin,
      sourceFps,
      sourceWidth,
      sourceHeight,
    } = await analyze(file, sampleSettings, () => {}, false).result
    return {
      size: file.size,
      events,
      audit,
      encounters,
      shotCues,
      duration,
      timeOrigin,
      sourceFps,
      sourceWidth,
      sourceHeight,
    }
  })
  const moments = [...match.events, ...(match.encounters ?? [])].sort((a, b) => a.time - b.time)
  assert.equal(moments.length, 4)
  assert.equal(match.events.length, 1)
  for (const [index, expected] of [0.45, 3, 6, 10.3].entries()) {
    const { time, trace } = moments[index]
    assert.ok(Math.abs(time - expected) < 0.15)
    assert.ok(trace.some((point) => point.time === time))
  }
  await writeFile(new URL('../src/sample-analysis.json', import.meta.url), JSON.stringify(match) + '\n')
  console.log(moments.length, 'match moments written')
} finally {
  await Promise.all([browser?.close(), server.close()])
}
