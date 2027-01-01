import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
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
  const footage = page.locator('.footage')
  const start = button('Start comparison')
  const cues = footage.locator('.cueList button')
  const stamps = ['00:00.433', '00:03.000', '00:06.067', '00:10.267']
  const time = page.locator('.footageTime')
  const range = label('Compare recording with head estimate')
  const scrollTo = (target) =>
    target.evaluate(async (el) => {
      el.scrollIntoView({ block: 'center', behavior: 'instant' })
      // Let scroll handlers and intersection observers run before checking the controls.
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    })
  const past = page.locator('#session')
  const assertIdle = async () => {
    assert.ok(await start.isVisible())
    assert.equal(await footage.locator('canvas').count(), 0)
    assert.equal(await time.count(), 0)
    assert.equal(await range.count(), 0)
    for (const cue of await cues.all()) assert.ok(await cue.isDisabled())
  }
  await start.waitFor()
  await assertIdle()
  for (const target of [footage, past, footage]) {
    await scrollTo(target)
    await assertIdle()
  }
  await start.click()
  await time.waitFor()
  assert.equal(await time.textContent(), stamps[0])
  await scrollTo(past)
  await scrollTo(footage)
  assert.equal(await time.textContent(), stamps[0])
  await button('Previous sample frame').click()
  await time.filter({ hasText: '00:00.417' }).waitFor()
  await button('Next sample frame').click()
  await time.filter({ hasText: stamps[0] }).waitFor()
  await cues.nth(2).click()
  await time.filter({ hasText: stamps[2] }).waitFor()
  await range.press('End')
  assert.equal(await range.inputValue(), '100')
  await range.press('Home')
  assert.equal(await range.inputValue(), '0')
  for (const target of [past, footage]) {
    await scrollTo(target)
    assert.equal(await time.textContent(), stamps[2])
    assert.equal(await range.inputValue(), '0')
  }
  await button('End comparison').click()
  await assertIdle()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 390, height: 860 })
  await scrollTo(footage)
  await assertIdle()
  await start.press('Enter')
  await time.waitFor()
  assert.equal(await time.textContent(), stamps[0])
  assert.equal(await range.inputValue(), '29')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
  for (const [i, stamp] of stamps.entries()) {
    await cues.nth(i).click()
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
  // A first-time user can drop a file while reading the comparison. The
  // preview must open once, with the exact same file as the picker flow.
  const transfer = await page.evaluateHandle(
    (encoded) => {
      const input = new DataTransfer()
      const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0))
      input.items.add(new File([bytes], 'drill.mp4', { type: 'video/mp4' }))
      return input
    },
    (await readFile('tests/drill.mp4')).toString('base64'),
  )
  await footage.dispatchEvent('dragover', { dataTransfer: transfer })
  await page.locator('.dropFeedback').waitFor()
  await footage.dispatchEvent('drop', { dataTransfer: transfer })
  await page.locator('.dropFeedback').waitFor({ state: 'hidden' })
  await page.getByText(/Found red outlines/).waitFor()
  await transfer.dispose()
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
  const advice = page.getByLabel('Sensitivity advice', { exact: true })
  await advice.getByText('Sensitivity to test', { exact: true }).waitFor()
  assert.equal(await advice.locator('.comparison strong').textContent(), '0.296')
  assert.match(await advice.locator('.reason').innerText(), /13 flicks and stopped short on 3/)
  assert.match(await advice.locator('.confidence').innerText(), /30\/100/)
  assert.ok(await advice.evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight))
  for (const width of [320, 390, 1024, 1280]) {
    await page.setViewportSize({ width, height: 860 })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    assert.ok(
      await button('Test this sensitivity').evaluate(
        (el) => el.getBoundingClientRect().bottom <= innerHeight,
      ),
    )
  }
  await page.setViewportSize({ width: 1366, height: 768 })
  assert.ok(
    await page
      .locator('.heat .plot')
      .evaluate((el) => el.getBoundingClientRect().top < innerHeight - 100),
  )
  await button('Review mistakes').click()
  await page.getByRole('heading', { name: 'Recurring mistakes' }).waitFor()
  assert.ok(await label('Use recurring mistakes for the reel').isChecked())
  await button('Overview').click()
  await button('Test this sensitivity').click()
  assert.equal(await page.locator('[name=second]').inputValue(), '0.296')
  await button('Analyze recording').click()
  await label('Recording').setInputFiles('tests/drill.mp4')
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
