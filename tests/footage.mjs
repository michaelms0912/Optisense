import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { serve } from './serve.mjs'

const site = await serve('dist-web')
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
  args: ['--enable-unsafe-swiftshader'],
})
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 870 } })
  page.setDefaultTimeout(20000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const button = (name) => page.getByRole('button', { name, exact: true })
  const label = (name) => page.getByLabel(name, { exact: true })
  await page.goto(site.url)
  await page.locator('.footage').waitFor()
  const scroll = async (progress) =>
    page
      .locator('.footage')
      .evaluate(
        (el, p) =>
          window.scrollTo(0, el.offsetTop - 68 + (el.offsetHeight - window.innerHeight + 68) * p),
        progress,
      )
  await scroll(0)
  const time = page.locator('.footageTime')
  await time.waitFor()
  for (const progress of [0.35, 0.55, 0.87, 0.36, 0.94]) await scroll(progress)
  await time.filter({ hasText: '00:10.267' }).waitFor()
  const range = label('Compare recording with head estimate')
  await range.press('End')
  assert.equal(await range.inputValue(), '100')
  await range.press('Home')
  assert.equal(await range.inputValue(), '0')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 390, height: 860 })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
  for (const [i, stamp] of ['00:00.433', '00:03.000', '00:05.983', '00:10.267'].entries()) {
    await page.locator('.cueList button').nth(i).click()
    await time.filter({ hasText: stamp }).waitFor()
  }
  await button('Review the full clip').click()
  await page.locator('.duelList button').first().waitFor()
  await label('Movement').selectOption('Crouch spray')
  await label('Confirmed only').check()
  await page.getByRole('button', { name: /Crouch spray/ }).click()
  assert.equal(await page.locator('.movementClips button').count(), 1)
  await page.locator('.movementClips button').click()
  assert.equal(await label('Movement').inputValue(), 'Crouch spray')
  await button('Close sample').click()
  await page.setViewportSize({ width: 1280, height: 860 })
  // Exercise the production worker, including fallback on devices with no WebGL.
  const supported = await page.evaluate(() => !!new OffscreenCanvas(20, 360).getContext('webgl2'))
  await label('Recording').setInputFiles('tests/drill.mp4')
  await page.locator('[name=quality]').selectOption('balanced')
  await page.getByText('Scan options', { exact: true }).click()
  await button('Check for updates').click()
  await page.getByText(/This detector is up to date/).waitFor()
  await page.getByLabel('Use WebGL for outline filtering').check()
  await page.getByLabel('Pause when I switch').check()
  await button('Start analysis').click()
  const status = await page.locator('.scanWorkload').textContent()
  if (supported) assert.match(status, /WebGL filter/)
  assert.match(status, /Estimated frame buffers \d+ MiB/)
  await page.evaluate(() => {
    Object.defineProperty(document, 'hasFocus', { value: () => false, configurable: true })
    window.dispatchEvent(new Event('blur'))
  })
  await page
    .getByText(/Paused while away/)
    .first()
    .waitFor()
  await page.evaluate(() => {
    delete document.hasFocus
    window.dispatchEvent(new Event('focus'))
  })
  await page.locator('.point').first().waitFor({ timeout: 120000 })
  assert.equal(await page.locator('.point').count(), 36)
  await button('Analyze recording').click()
  await label('Recording').setInputFiles('tests/drill.mp4')
  await button('Start analysis').click()
  await button('Open saved results').click()
  await page.locator('.point').first().waitFor()
  await button('Replays').click()
  await page.locator('.replays video').waitFor()
  assert.deepEqual(errors, [])
  console.log('  Match comparison, movement tags, focus pause and 36 flicks · ' + status)
} finally {
  await browser.close()
  site.close()
}
