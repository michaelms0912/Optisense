import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { serve } from './serve.mjs'

const site = await serve(process.env.OPTISENSE_WEB_DIR || 'dist-web')
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
})
try {
  const context = await browser.newContext({
    viewport: { width: 1366, height: 820 },
    reducedMotion: 'reduce',
  })
  const page = await context.newPage()
  page.setDefaultTimeout(15000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const button = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => button(name).click()
  const panel = page.getByRole('dialog', { name: 'Appearance' })
  const picker = (name) => panel.getByLabel('Custom ' + name, { exact: true })
  const selected = (name) => button(name).getAttribute('aria-pressed')
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('optisense.appearance')))
  const closed = () => panel.waitFor({ state: 'hidden' })
  const surface = (selector) =>
    page.locator(selector).evaluate((el) => {
      // Transparent sections inherit the visible surface underneath.
      while (el.parentElement && getComputedStyle(el).backgroundColor === 'rgba(0, 0, 0, 0)')
        el = el.parentElement
      return getComputedStyle(el).backgroundColor
    })
  async function open() {
    await click('Appearance')
    await panel.waitFor()
    const box = await panel.boundingBox()
    const { width, height } = page.viewportSize()
    assert.ok(box.x >= 0 && box.x + box.width <= width + 1, 'Appearance fits the screen width')
    assert.ok(box.y >= 0 && box.y + box.height <= height + 1, 'Appearance fits the screen height')
    assert.ok((await panel.evaluate((el) => el.scrollWidth - el.clientWidth)) <= 1)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
  }

  // Upgrade an existing preference without losing the player's custom crosshair.
  const sight = {
    enabled: true,
    color: '#ffda80',
    length: 10,
    gap: 2,
    thickness: 3,
    dot: true,
    outline: true,
  }
  await page.goto(site.url)
  await button('Appearance').waitFor()
  await page.evaluate((sight) => {
    localStorage.setItem('optisense.appearance', JSON.stringify({ accent: 'Ice', sight }))
  }, sight)
  await page.reload()
  await button('Appearance').waitFor()
  const original = await surface('main')
  const bar = await surface('.topbar')
  assert.equal(await button('Ice accent').count(), 0)
  await open()
  assert.equal(await selected('Ice accent'), 'true')
  assert.equal(await selected('Carbon background'), 'true')
  await click('Midnight background')
  assert.equal(await selected('Midnight background'), 'true')
  assert.equal(await selected('Carbon background'), 'false')
  assert.deepEqual(await saved(), { accent: 'Ice', background: 'Midnight', sight })
  await page.keyboard.press('Escape')
  await closed()
  assert.equal(await button('Appearance').evaluate((el) => el === document.activeElement), true)
  const midnight = await surface('main')
  assert.notEqual(midnight, original)
  assert.notEqual(await surface('.topbar'), bar)
  await page.reload()
  await open()
  assert.equal(await selected('Midnight background'), 'true')
  assert.equal(await surface('main'), midnight)
  await picker('accent').fill('#000000')
  await picker('background').fill('#ffffff')
  await panel.getByText('Darkened to keep text readable.').waitFor()
  await panel.getByText('Lightened to keep text readable.').waitFor()
  assert.notEqual(await surface('main'), 'rgb(255, 255, 255)')
  assert.deepEqual(await saved(), { accent: '#000000', background: '#ffffff', sight })
  await picker('accent').fill('#82ffe7')
  await picker('background').fill('#12191f')
  await page.mouse.click(8, 220)
  await closed()
  assert.deepEqual(await saved(), { accent: '#82ffe7', background: '#12191f', sight })
  const checkBase = async () => {
    for (const selector of ['body', 'main']) assert.equal(await surface(selector), 'rgb(18, 25, 31)')
  }
  await checkBase()
  await page.reload()
  await button('Try a sample recording').waitFor()
  assert.equal(
    await page.locator('.mouseSetup .mouseLight').evaluate((el) => getComputedStyle(el).floodColor),
    'rgb(130, 255, 231)',
  )
  await page.setViewportSize({ width: 320, height: 600 })
  await open()
  assert.equal(await picker('accent').inputValue(), '#82ffe7')
  assert.equal(await picker('background').inputValue(), '#12191f')
  await click('Close')
  await closed()

  await click('Try a sample recording')
  await page.getByText('Sample clip', { exact: true }).waitFor()
  await click('Overview')
  await checkBase()
  await open()
  await click('Gold accent')
  await click('Midnight background')
  assert.equal(await surface('main'), midnight)
  assert.deepEqual(await saved(), { accent: 'Gold', background: 'Midnight', sight })
  await click('Reset colors')
  assert.deepEqual(await saved(), { accent: 'Lime', background: 'Carbon', sight })
  assert.equal(await surface('main'), original)
  await page.reload()
  await open()
  assert.equal(await selected('Lime accent'), 'true')
  assert.equal(await selected('Carbon background'), 'true')
  // A second tab follows changes without a refresh. An unavailable store
  // should leave the page usable without claiming the choice was saved.
  const other = await context.newPage()
  other.setDefaultTimeout(15000)
  await other.goto(site.url)
  await other.getByRole('button', { name: 'Appearance' }).click()
  await click('Rose accent')
  await other.locator('[aria-label="Rose accent"][aria-pressed="true"]').waitFor()
  await other.close()
  await page.evaluate(() => {
    const write = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key === 'optisense.appearance') throw new DOMException('Storage blocked', 'SecurityError')
      return write.call(this, key, value)
    }
  })
  await click('Midnight background')
  assert.equal(await surface('main'), midnight)
  await panel.getByRole('alert').waitFor()
  assert.equal(await panel.getByText('Saved on this device').count(), 0)
  assert.deepEqual(await saved(), { accent: 'Rose', background: 'Carbon', sight })
  assert.deepEqual(errors, [])
  console.log('  Appearance presets, custom colors, crosshair, mobile, storage and reset passed.')
} finally {
  await browser.close()
  site.close()
}
