import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { serve } from './serve.mjs'

const site = await serve(process.env.OPTISENSE_WEB_DIR || 'dist-web')
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
})
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 870 }, reducedMotion: 'reduce' })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(30000)
  await page.goto(site.url)
  const input = page.getByLabel('Recording', { exact: true })
  const drop = page.locator('.recordingSetup .drop')
  const dataTransfer = await page.evaluateHandle(() => {
    const bag = new DataTransfer()
    bag.items.add(new File(['wrong file'], 'notes.txt', { type: 'text/plain' }))
    return bag
  })
  await drop.dispatchEvent('dragover', { dataTransfer })
  assert.match(await drop.innerText(), /Drop to select recordings/)
  await drop.dispatchEvent('drop', { dataTransfer })
  assert.match(await page.getByRole('alert').innerText(), /notes.txt/)
  assert.equal(await button('Start analysis').isEnabled(), false)
  await input.setInputFiles({ name: 'empty.mov', mimeType: 'video/quicktime', buffer: Buffer.alloc(0) })
  assert.match(await page.getByRole('alert').innerText(), /empty.mov is empty/)
  const [picker] = await Promise.all([
    page.waitForEvent('filechooser'),
    button('Analyze recording').click(),
  ])
  await picker.setFiles('src/sample.mp4')
  const check = page.locator('.recordingCheck')
  await check.waitFor()
  assert.equal(await page.getByRole('alert').count(), 0)
  await drop.dispatchEvent('drop', { dataTransfer })
  await button('Keep previous selection').click()
  assert.match(await drop.innerText(), /sample.mp4/)
  assert.equal(await button('Start analysis').isEnabled(), true)
  const devices = page.locator('.deviceFields summary')
  assert.match(await devices.innerText(), /1920 × 1080 · 1000 Hz/)
  await devices.click()
  await page.getByLabel('Polling rate (Hz)').fill('500')
  const widthField = page.getByLabel('Width', { exact: true })
  await widthField.fill('640')
  await devices.click()
  assert.match(await devices.innerText(), /640 × 1080 · 500 Hz/)
  await button('Start analysis').click()
  await page.getByText(/Use a landscape resolution/).waitFor()
  assert.equal(await widthField.isVisible(), true)
  await widthField.fill('')
  await devices.click()
  await button('Start analysis').click()
  assert.equal(await widthField.isVisible(), true)
  await widthField.fill('1920')
  await devices.click()
  assert.equal(await check.locator('dl').isVisible(), false)
  await check.locator('summary').click()
  const color = page.locator('[name=color]')
  await color.selectOption('yellow')
  const text = await check.innerText()
  assert.match(text, /possible yellow head/)
  assert.match(text, /About 60 fps/)
  assert.match(text, /contrast in [1-9]/)
  assert.match(text, /Image detail/)
  assert.match(text, /Crosshair/)
  assert.match(text, /MiB for frame buffers/)
  const slider = page.getByRole('slider', { name: 'Check outline at time' })
  const duration = Number(await slider.getAttribute('max'))
  const level = page.locator('[name=quality]')
  for (const [value, fps] of [
    ['full', 60],
    ['balanced', 30],
    ['eco', 20],
  ]) {
    await level.selectOption(value)
    assert.ok((await check.innerText()).includes('About ' + Math.round(fps * duration) + ' frames'))
  }
  const skip = page.getByLabel('Skip downtime during analysis')
  assert.equal(await skip.isVisible(), false)
  await page.locator('.scanOptions summary').click()
  await skip.uncheck()
  assert.equal(await skip.isChecked(), false)
  await page.locator('.scanOptions summary').click()
  const dpi = page.locator('[name=dpi]')
  await dpi.fill('')
  assert.equal(await page.locator('.clipSetup .reach').textContent(), '')
  await dpi.fill('800')
  assert.match(await page.locator('.clipSetup .reach').innerText(), /256 eDPI/)
  // Masking an automatic selection must not jump to another visible target.
  const time = await slider.inputValue()
  const frame = page.locator('.previewFrame')
  await frame.scrollIntoViewIfNeeded()
  const box = await frame.boundingBox()
  await page.mouse.move(box.x + 1, box.y + 1)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width - 1, box.y + box.height - 1)
  await page.mouse.up()
  await button('Remove ignored area 1').waitFor()
  assert.equal(await frame.locator('.found').count(), 0)
  assert.equal(await slider.inputValue(), time)
  await button('Remove ignored area 1').click()
  assert.equal(await slider.inputValue(), time)
  await button('Show largest candidate').click()
  await page.locator('.previewFrame .found').first().waitFor()
  await page.evaluate(() => document.fonts.ready)
  for (const width of [1366, 390, 320]) {
    await page.setViewportSize({ width, height: 870 })
    assert.ok(await check.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    if (process.env.SCREENSHOTS)
      await check.screenshot({ path: process.env.SCREENSHOTS + '/quality-' + width + '.png' })
  }
  await color.selectOption('purple')
  assert.doesNotMatch(await check.innerText(), /possible yellow head/)
  assert.deepEqual(errors, [])
  console.log('Pre-scan recording check passed')
} finally {
  await browser.close()
  site.close()
}
