import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { fingerprint, preciseClock } from '../src/data.ts'
import { session, flick } from './helpers.ts'
import { serve } from './serve.mjs'

// Synthetic analysis, with a real local video for checking frame jumps. Each
// ammo change has a matching head observation plus one between adjacent shots.
function sequence(start, heights) {
  const trace = []
  const shots = heights.map((height, index) => {
    const time = start + index / 10
    const head = { time, x: 0.5, y: 0.5 + height * 0.01 * (16 / 9), radius: 0.01 }
    if (index) trace.push({ ...head, time: time - 0.05, y: (trace.at(-1).y + head.y) / 2 })
    trace.push(head)
    return { kind: index ? 'Spray' : 'First bullet', time, head }
  })
  return { trace, shots, times: shots.map((s) => s.time) }
}

const excluded = sequence(1, [0, 0, 0, 0, 0])
const estimated = sequence(3, [0, 1.6, 2.1, 2.3, 0.5, -1.8, -2.2, -2.4])
const marked = sequence(5, [0, 0.1, 0.2, 0.3])
const clip = new File([await readFile('tests/drill.mp4')], 'drill.mp4')
const recording = session(1, {
  name: clip.name,
  id: await fingerprint(clip),
  duration: 42,
  sourceFps: 30,
  shotCues: [...excluded.times, ...estimated.times],
  events: [
    flick(1, { ignored: true, trace: excluded.trace, duel: { shots: excluded.shots } }),
    flick(3, { trace: estimated.trace }),
    flick(5, { duel: { shots: marked.shots } }),
  ],
})

const site = await serve(process.env.OPTISENSE_WEB_DIR || 'dist-web')
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
})
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 880 }, reducedMotion: 'reduce' })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.setDefaultTimeout(16000)
  const review = page.locator('.sprayReview')
  const source = page.getByLabel('Spray source', { exact: true })
  const steps = review.locator('.spraySteps button')
  const finding = review.locator('.sprayFinding')
  const screen = page.locator('.duelPlayer .screen[tabindex="0"]')
  const shotAt = async (index, shot, hand = false, button = steps.nth(index)) => {
    await button.click()
    assert.equal(await steps.nth(index).getAttribute('aria-current'), 'true')
    await screen.getByText(preciseClock(shot.time), { exact: true }).waitFor()
    const marker = screen.locator(hand ? '.marker.hand' : '.marker')
    await marker.waitFor()
    const top = await marker.evaluate((node) => parseFloat(node.style.top))
    assert.ok(Math.abs(top / 100 - shot.head.y) < 0.0001)
    const [paused, time] = await screen.locator('video').evaluate((v) => [v.paused, v.currentTime])
    assert.ok(paused && Math.abs(time - shot.time) < 0.002)
  }
  await page.goto(site.url)
  await page.locator('[data-restore]').setInputFiles({
    name: 'spray.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ app: 'optisense', version: 1, sessions: [recording] })),
  })
  await page.getByRole('button', { name: 'Overview', exact: true }).click()
  await page.getByRole('button', { name: 'Spray control', exact: true }).click()
  await page.locator('.sprayReview:focus').waitFor()
  const panelBounds = await review.boundingBox()
  assert.ok(panelBounds.y > 0 && panelBounds.y < 240, 'Overview should bring the spray panel into view')
  await review.getByRole('heading', { name: 'Spray control', exact: true }).waitFor()
  // Both analyses are available even before reattaching the recording.
  assert.equal(await page.getByLabel('Spray to review').count(), 0)
  await source.selectOption('estimates')
  assert.equal(await page.getByLabel('Spray to review').count(), 0)
  await finding.getByText(/Possible overcorrection/).waitFor()
  assert.match(await finding.innerText(), /3–4.*high.*low.*6–7/)
  assert.equal(await steps.count(), estimated.shots.length)
  assert.equal(await review.locator('.sprayPath circle title').count(), estimated.shots.length)
  assert.equal(await steps.nth(5).getAttribute('aria-current'), 'true')
  await page.locator('.duelRelink input[type=file]').setInputFiles('tests/drill.mp4')
  await screen.waitFor()
  await shotAt(5, estimated.shots[5], false, finding.getByRole('button', { name: /Review shot 6/ }))
  const playback = page.getByRole('group', { name: 'Spray playback' })
  const next = playback.getByRole('button', { name: 'Next shot' })
  await shotAt(6, estimated.shots[6], false, next)
  await shotAt(5, estimated.shots[5], false, playback.getByRole('button', { name: 'Previous shot' }))
  await playback.getByRole('button', { name: 'Back to pattern' }).click()
  await page.locator('.sprayReview:focus').waitFor()
  assert.equal(await steps.nth(5).getAttribute('aria-current'), 'true')
  await shotAt(2, estimated.shots[2])
  await shotAt(7, estimated.shots[7])
  assert.ok(await next.isDisabled())
  await page.evaluate(() => document.fonts.ready)
  for (const width of [1366, 1024, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 880 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
    assert.ok(
      await review.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      'Overflow at ' + width,
    )
    if (process.env.SCREENSHOTS && (width === 1366 || width === 390)) {
      // Leave room for the sticky navigation above the panel on narrow displays.
      await page.setViewportSize({ width, height: 1080 })
      await review.evaluate((el) => el.scrollIntoView({ block: 'start', behavior: 'instant' }))
      await review.screenshot({ path: process.env.SCREENSHOTS + '/spray-' + width + '.png' })
    }
  }
  await source.selectOption('marks')
  assert.equal(await steps.count(), marked.shots.length)
  assert.match(await finding.innerText(), /Held on the head/)
  await shotAt(3, marked.shots[3], true)
  await source.selectOption('estimates')
  await shotAt(0, estimated.shots[0])
  assert.equal(await screen.locator('.marker.hand').count(), 0)
  assert.deepEqual(errors, [])
  console.log('  Spray estimates, overcorrection, manual marks, frame jumps and mobile layout passed.')
} finally {
  await browser.close()
  site.close()
}
