import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'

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
  const input = page.locator('input[type=file]')
  const select = (label, option) => page.getByLabel(label, { exact: true }).selectOption(option)
  await page.goto('http://127.0.0.1:' + server.address().port + '/')
  await text('Demo data')
  await text('0.296')
  await page.evaluate(() => document.fonts.ready)
  if (process.env.SCREENSHOTS)
    await page.screenshot({ path: join(process.env.SCREENSHOTS, 'overview.png') })
  await select('Flick direction', 'Right flicks')
  await click('Overflick')
  assert.ok((await page.locator('.point').count()) > 5)
  await click('Open optimizer')
  await text('Controlled test')
  await click('Settings')
  await page.locator('[name=dpi]').fill('1600')
  await click('Save settings')
  await page.reload()
  await text('1600')
  await click('Analyze recording')
  if (process.env.SCREENSHOTS)
    await page.screenshot({ path: join(process.env.SCREENSHOTS, 'import.png') })
  await input.setInputFiles({
    name: 'bad.mp4',
    mimeType: 'video/mp4',
    buffer: Buffer.from('not a video'),
  })
  await click('Start analysis')
  await page.getByRole('alert').waitFor()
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
  await page.locator('.marker').waitFor()
  if (process.env.SCREENSHOTS)
    await page.screenshot({ path: join(process.env.SCREENSHOTS, 'replay.png') })
  await select('Replay speed', '0.25×')
  await click('Play replay')
  await page.waitForFunction(
    () =>
      document.querySelector('video')?.playbackRate === 0.25 && !document.querySelector('video').paused,
  )
  await click('Pause replay')
  await page.locator('.flicklist button').nth(3).click()
  await page.waitForFunction(() => document.querySelector('video')?.currentTime > 4)
  await page.reload()
  await text('6 flicks')
  await click('Replays')
  await input.setInputFiles(clip)
  await page.locator('.marker').waitFor()
  await click('Analyze recording')
  await input.setInputFiles(clip)
  await click('Start analysis')
  await page.getByText(/Recording already analyzed/).waitFor()
  await click('Close')
  await click('History')
  await click('Delete range.mp4')
  await click('Delete analysis')
  await text('Demo data')
  await page.reload()
  await text('Demo data')
  for (const quality of ['balanced', 'full']) {
    await click('Analyze recording')
    await input.setInputFiles(clip)
    await page.locator('[name=quality]').selectOption(quality)
    await click('Start analysis')
    await text('6 flicks')
    await click('Replays')
    assert.deepEqual(await page.locator('.flicklist button span').allTextContents(), outcomes)
    await click('History')
    await click('Delete range.mp4')
    await click('Delete analysis')
    await text('Demo data')
  }
  assert.deepEqual(problems, [])
  console.log(
    'Browser checks passed: demo, settings, invalid video, pause/resume/cancel, Eco auto-pause, all analysis modes, all 6 landings, slow replay, persistence, relink, deduplication, deletion, local processing.',
  )
} finally {
  await browser?.close()
  server.close()
  rmSync(scratch, { recursive: true, force: true })
}
