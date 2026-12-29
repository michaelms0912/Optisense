// Run `node tools/sample-events.mjs` from the project root.
// The short match opens in Duels. The separate, scripted drill illustrates all three outcomes.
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
  const drill = await page.evaluate(async () => {
    const { analyze } = await import('/src/video.ts')
    const { drillSettings } = await import('/src/data.ts')
    const { recommend } = await import('/src/optimizer.ts')
    const { default: clip } = await import('/tests/drill.mp4?url')
    const blob = await (await fetch(clip)).blob()
    const file = new File([blob], 'Practice sample.mp4', { type: 'video/mp4' })
    const analysis = await analyze(file, drillSettings, () => {}).result
    const session = {
      ...drillSettings,
      ...analysis,
      id: 'sample',
      name: file.name,
      date: 0,
      demo: true,
    }
    const { sensitivity } = recommend(session, [])
    const events = analysis.events.map(({ time, outcome, direction, flickMs, x, y, trace }) => ({
      time,
      outcome,
      direction,
      flickMs,
      x,
      y,
      // flickMs is rounded to the nearest millisecond.
      trace: trace.filter((p) => p.time >= time - (flickMs + 0.5) / 1000 && p.time <= time),
    }))
    return { current: session.sensitivity, suggested: sensitivity, events }
  })
  const { events } = drill
  const outcomes = events.map((e) => e.outcome[0].toUpperCase()).join('')
  assert.equal(outcomes, 'OAAOAUAOAAOA'.repeat(3).slice(0, -1) + 'O')
  for (const e of events) {
    assert.equal(e.trace.at(-1).time, e.time)
    assert.equal(Math.round((e.time - e.trace[0].time) * 1000), e.flickMs)
  }
  const json = JSON.stringify(drill, (_, v) => (typeof v === 'number' ? +v.toFixed(5) : v))
  await writeFile(new URL('../src/drill-events.json', import.meta.url), json + '\n')
  console.log(events.length, 'practice flicks written')
} finally {
  await Promise.all([browser?.close(), server.close()])
}
