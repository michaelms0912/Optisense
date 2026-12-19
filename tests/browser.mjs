import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { pathToFileURL } from 'node:url'
import { checkHistory } from './history.mjs'
import { checkReplayTiming } from './timing.mjs'

const scratch = mkdtempSync(join(tmpdir(), 'optisense-test-'))
const clip = join(scratch, 'range.mp4')
const html = readFileSync('dist/index.html')
const server = createServer((req, res) => {
  if (req.url === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html' })
    res.end(html)
  } else {
    res.writeHead(404)
    res.end()
  }
})
let browser
try {
  execFileSync('python3', ['tests/fixture.py', clip])
  const sparse = join(scratch, 'sparse.mp4')
  execFileSync('ffmpeg', [
    '-loglevel',
    'error',
    '-i',
    clip,
    '-vf',
    'fps=4',
    '-c:v',
    'libx264',
    '-threads',
    '2',
    sparse,
  ])
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium' })
  const page = await browser.newPage({ viewport: { width: 1440, height: 940 } })
  page.setDefaultTimeout(35000)
  const problems = []
  page.on('pageerror', (e) => problems.push(e.message))
  page.on('request', (req) => {
    if (!req.url().startsWith('http://127.0.0.1:') && !/^(data|blob):/.test(req.url()))
      problems.push('External request')
  })
  const click = (name) => page.getByRole('button', { name, exact: true }).click()
  const text = (value) => page.getByText(value, { exact: true }).first().waitFor()
  const input = page.locator('input[type=file]:not([data-restore])')
  const select = (label, option) => page.getByLabel(label, { exact: true }).selectOption(option)
  await page.goto('http://127.0.0.1:' + server.address().port + '/')
  const firstRun = () => page.getByRole('button', { name: 'Try a sample recording' }).waitFor()
  const screenshot = async (name) => {
    if (!process.env.SCREENSHOTS) return
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: join(process.env.SCREENSHOTS, name + '.png') })
  }
  const marker = page.locator('.marker')
  const flicks = page.locator('.flicklist button')
  await firstRun()
  assert.equal(await page.locator('.point').count(), 0)
  await screenshot('import')
  await click('Try a sample recording')
  await text('Sample clip')
  const count = await page.locator('.point').count()
  assert.ok(count >= 30 && count <= 36, 'Unexpected number of detections in the practice clip')
  console.log('Practice clip:', count, 'of 36 scripted flicks detected')
  const scripted = 'OAAOAUAOAAOA'.repeat(3).slice(0, -1) + 'O'
  await screenshot('overview')
  await click('Replays')
  await marker.waitFor()
  assert.equal(await flicks.count(), count)
  const observed = await page.locator('.flicklist button span').allTextContents()
  assert.equal(observed.map((value) => value[0]).join(''), scripted)
  assert.equal(await page.locator('video').evaluate((el) => el.videoWidth), 960)
  await screenshot('replay')
  await click('Overview')
  await select('Flick direction', 'Right flicks')
  await click('Overflick')
  const filtered = await page.locator('.point').count()
  assert.ok(filtered > 0 && filtered < count)
  await click('Open optimizer')
  await text('Guided test')
  await click('Close sample')
  await firstRun()
  await input.setInputFiles(clip)
  await click('Settings')
  await page.getByRole('dialog').locator('[name=dpi]').fill('1600')
  await page.getByRole('dialog').locator('[name=mode]').selectOption('Practice range')
  await click('Save settings')
  assert.equal(await page.locator('[name=dpi]').inputValue(), '1600')
  assert.equal(await page.locator('[name=mode]').inputValue(), 'Practice range')
  await text('range.mp4')
  await page.reload()
  await firstRun()
  assert.equal(await page.locator('[name=dpi]').inputValue(), '1600')
  await input.setInputFiles({
    name: 'bad.mp4',
    mimeType: 'video/mp4',
    buffer: Buffer.from('not a video'),
  })
  await click('Start analysis')
  await page.getByRole('alert').waitFor()
  await input.setInputFiles(sparse)
  await click('Start analysis')
  await page.getByText(/Frames are too far apart/).waitFor()
  await input.setInputFiles(clip)
  await click('Start analysis')
  await page.waitForFunction(() => document.querySelector('progress')?.value > 0)
  await click('Pause')
  await page.waitForTimeout(350)
  const progress = () => page.locator('progress').evaluate((el) => el.value)
  const at = await progress()
  await page.waitForTimeout(500)
  assert.equal(await progress(), at)
  await click('Resume')
  await page.waitForFunction((v) => document.querySelector('progress')?.value > v, at)
  // Simulate Page Visibility signals without assuming how a headless
  // browser handles window occlusion. Manual pause survives visibility changes.
  const hide = (hidden) =>
    page.evaluate((hidden) => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: hidden })
      document.dispatchEvent(new Event('visibilitychange'))
    }, hidden)
  await hide(true)
  await page.waitForTimeout(350)
  const minimized = await progress()
  await page.waitForTimeout(450)
  assert.equal(await progress(), minimized)
  await hide(false)
  await page.waitForFunction((v) => document.querySelector('progress')?.value > v, minimized)
  await page.evaluate(() => {
    delete document.hidden
  })
  await click('Cancel')
  await click('Start analysis')
  await text('6 flicks')
  await text('1600 DPI')
  assert.equal(await page.locator('.badge').count(), 0)
  assert.equal(await page.locator('.point').count(), 6)
  await click('Replays')
  const outcomes = await page.locator('.flicklist button span').allTextContents()
  assert.deepEqual(outcomes, [
    'Overflick',
    'Underflick',
    'Accurate',
    'Overflick',
    'Underflick',
    'Accurate',
  ])
  // Compare rendered marker centers with the landing coordinates from fixture.py.
  // Normalize to the original 640×360 grid, even when zoomed or windowed.
  const measured = async () => {
    await marker.waitFor()
    await page.waitForFunction(() => !document.querySelector('video').seeking)
    return marker.evaluate((el) => {
      const ring = el.getBoundingClientRect()
      const video = document.querySelector('video')
      const frame = video.getBoundingClientRect()
      return {
        x: (640 * (ring.x + ring.width / 2 - frame.x)) / frame.width,
        y: (360 * (ring.y + ring.height / 2 - frame.y)) / frame.height,
        width: frame.width,
        time: video.currentTime,
      }
    })
  }
  const checkCenter = (point, x) => {
    assert.ok(Math.abs(point.x - x) <= 2, 'Unexpected marker x at ' + point.time + ': ' + point.x)
    assert.ok(Math.abs(point.y - 180) <= 2, 'Unexpected marker y at ' + point.time + ': ' + point.y)
  }
  const expectedX = [306, 306, 320, 334, 334, 320]
  for (const [index, x] of expectedX.entries()) {
    await flicks.nth(index).click()
    await page.waitForFunction(
      (i) => Math.abs(document.querySelector('video').currentTime - (i * 1.3 + 0.5)) < 0.08,
      index,
    )
    // Eco may see a stop on the last moving frame. Compare with the head
    // drawn on that frame, rather than a later stationary frame.
    const point = await measured()
    const startX = index % 2 ? 236 : 404
    const frame = Math.round(point.time * 60) - index * 78
    const fraction = Math.min(1, Math.max(0, (frame - 18) / 10))
    checkCenter(point, Math.round(startX + (x - startX) * fraction ** 2 * (3 - 2 * fraction)))
  }
  await flicks.first().click()
  await page.waitForFunction(() => document.querySelector('video').currentTime < 1)
  const landing = await measured()
  const showMarkers = page.getByLabel('Show markers')
  await showMarkers.uncheck()
  await marker.waitFor({ state: 'detached' })
  assert.equal(await page.locator('.reticle').count(), 0)
  await showMarkers.check()
  const zoom = page.getByLabel('3× zoom')
  await zoom.check()
  const zoomed = await measured()
  assert.ok(Math.abs(zoomed.width / landing.width - 3) < 0.01)
  checkCenter(zoomed, 306)
  await zoom.uncheck()
  await click('Previous detected frame')
  const previous = await measured()
  await click('Previous detected frame')
  const moving = await measured()
  assert.ok(moving.time < previous.time && previous.time < landing.time)
  const phase = Math.max(0, Math.min(1, (Math.round(moving.time * 60) - 18) / 10))
  checkCenter(moving, 404 - 98 * phase * phase * (3 - 2 * phase))
  assert.ok(moving.x > landing.x + 10)
  await click('Next detected frame')
  assert.ok(Math.abs((await measured()).time - previous.time) < 0.001)
  await click('Jump to landing')
  assert.ok(Math.abs((await measured()).time - landing.time) < 0.001)
  await select('Replay speed', '0.25×')
  await click('Play replay')
  await page.waitForFunction(
    () =>
      document.querySelector('video')?.playbackRate === 0.25 && !document.querySelector('video').paused,
  )
  await click('Pause replay')
  await page.locator('.flicklist button').nth(3).click()
  await page.waitForFunction(() => document.querySelector('video')?.currentTime > 4)
  await click('Exclude flick')
  await text('5 flicks')
  await click('Overview')
  assert.equal(await page.locator('.point').count(), 5)
  await page.reload()
  await text('5 flicks')
  await checkHistory(page, clip, sparse)
  await click('History')
  await click('Delete range.mp4')
  await click('Delete analysis')
  await firstRun()
  await page.reload()
  await firstRun()
  for (const quality of ['balanced', 'full']) {
    await input.setInputFiles(clip)
    await page.locator('[name=quality]').selectOption(quality)
    if (quality === 'balanced') await page.locator('[name=reviewOnly]').check()
    await click('Start analysis')
    await text('6 flicks')
    await click('Replays')
    assert.deepEqual(await page.locator('.flicklist button span').allTextContents(), outcomes)
    if (quality === 'balanced') {
      await click('Optimizer')
      await page.getByText(/does not affect your sensitivity results/).waitFor()
    }
    await click('History')
    await click('Delete range.mp4')
    await click('Delete analysis')
    await firstRun()
  }
  // A failed save must release the analysis screen and keep the results usable.
  await page.evaluate(() => {
    IDBDatabase.prototype.transaction = () => {
      throw new DOMException('Database closed', 'InvalidStateError')
    }
  })
  await input.setInputFiles(clip)
  await page.locator('[name=quality]').selectOption('balanced')
  await click('Start analysis')
  await text('Local storage unavailable. This analysis is temporary.')
  await text('6 flicks')
  await click('Replays')
  await marker.waitFor()
  await checkReplayTiming(browser, page.url(), clip, scratch)
  // The Windows launcher opens the page from disk, where browsers are stricter.
  const local = await browser.newPage()
  local.setDefaultTimeout(35000)
  local.on('pageerror', (e) => problems.push(e.message))
  await local.goto(pathToFileURL('dist/index.html').href)
  await local.locator('input[type=file]:not([data-restore])').setInputFiles(clip)
  await local.getByText(/Found red outlines/).waitFor()
  await local.locator('[name=quality]').selectOption('balanced')
  await local.getByRole('button', { name: 'Start analysis' }).click()
  await local.getByText('6 flicks', { exact: true }).waitFor()
  await local.reload()
  await local.getByText('6 flicks', { exact: true }).waitFor()
  assert.deepEqual(problems, [])
  console.log(
    'Browser checks passed: sample, settings, invalid video, pause/resume/cancel, Eco auto-pause, all analysis modes, all 6 marker positions, frame stepping, zoom, exclusion and restore, slow replay, persistence, relink, session edits, reanalysis, storage errors, shifted timestamps, deletion, local processing, opening from disk.',
  )
} finally {
  await browser?.close()
  server.close()
  rmSync(scratch, { recursive: true, force: true })
}
