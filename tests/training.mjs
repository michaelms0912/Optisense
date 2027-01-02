import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { serve } from './serve.mjs'
import { session, flick } from './helpers.ts'

const site = await serve(process.env.OPTISENSE_WEB_DIR || 'dist-web')
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
})
try {
  const context = await browser.newContext({
    viewport: { width: 1366, height: 890 },
    reducedMotion: 'reduce',
  })
  const page = await context.newPage()
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const button = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => button(name).click()
  const label = (name) => page.getByLabel(name, { exact: true })
  const checkLayout = async (selector) => {
    for (const width of [320, 390, 867, 1366]) {
      await page.setViewportSize({ width, height: 890 })
      const overflow = await page.locator(selector).evaluate((el) => el.scrollWidth - el.clientWidth)
      assert.ok(overflow <= 1, selector + ' overflows at ' + width)
    }
  }
  const restore = async (sessions) =>
    page.locator('[data-restore]').setInputFiles({
      name: 'training.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ app: 'optisense', version: 1, sessions })),
    })
  const start = Date.now()
  await page.clock.install({ time: new Date(start) })
  await page.goto(site.url)
  await restore([
    session(1, { date: start - 60000 }),
    session(2, { date: start - 30000 }),
    session(3, { date: start - 100000, sensitivity: 0.48 }),
    session(5, { date: start - 130000, sensitivity: 0.48 }),
  ])
  await click('Practice')
  await click('30 min')
  const timer = page.getByRole('timer')
  assert.equal(await timer.innerText(), '24:00')
  // A second tab can save a fresh plan for the same recording. Resetting the
  // old timer must leave the fresh baseline and its length intact.
  await click('Start timer')
  await page.clock.fastForward('00:03')
  await click('Pause timer')
  const other = await context.newPage()
  other.setDefaultTimeout(10000)
  await other.goto(site.url)
  for (const name of ['Dashboard', 'Practice', '10 min', 'Start timer']) {
    await other.getByRole('button', { name, exact: true }).click()
  }
  await page
    .locator('.practiceRetest')
    .getByText(/10-minute plan/)
    .waitFor()
  await click('Reset timer')
  assert.equal(
    await page.evaluate(() => JSON.parse(localStorage.getItem('optisense.retest')).minutes),
    10,
  )
  await click('Clear comparison')
  await other.locator('.practiceRetest').waitFor({ state: 'detached' })
  await other.getByText(/Reset the timer and start again/).waitFor()
  await other.close()
  await click('5 min')
  await click('Start timer')
  await page.clock.fastForward('03:30')
  await click('Pause timer')
  const remaining = await timer.innerText()
  assert.match(remaining, /^00:(2\d|30)$/)
  await page.clock.fastForward('02:00')
  assert.equal(await timer.innerText(), remaining)
  await click('Resume timer')
  await page.clock.fastForward('00:35')
  await page.getByText('1 of 2 done', { exact: true }).waitFor()
  await checkLayout('main')
  await page.clock.fastForward('01:00')
  await page.getByText('Warm-up complete', { exact: true }).waitFor()
  await click('Import retest')
  await page.getByText(/Using the setup from/).waitFor()
  await click('Close')
  await click('Tools')
  const rows = page.getByRole('table', { name: 'Comfort and performance' }).locator('tbody tr')
  assert.equal(await rows.count(), 2)
  assert.match(await rows.first().innerText(), /cm short/)
  await page.getByText(/2 settings tied.+1 of those settings/).waitFor()
  await page.getByRole('combobox', { name: 'Target turn' }).selectOption('90')
  assert.match(await rows.first().innerText(), /Fits/)
  await page.getByRole('combobox', { name: 'Aiming style' }).selectOption('Wrist')
  await label('Pad depth (cm)').fill('38')
  await label('Usable pad width (cm)').fill('46')
  assert.equal(await button('Save measurements').isDisabled(), true)
  assert.equal(await rows.count(), 0)
  await label('Usable pad width (cm)').fill('42')
  await click('Save measurements')
  await checkLayout('dialog')
  await click('Close')
  await page.reload()
  await click('Tools')
  assert.equal(await label('Pad depth (cm)').inputValue(), '38')
  assert.equal(await label('Usable pad width (cm)').inputValue(), '42')
  assert.equal(await page.getByRole('combobox', { name: 'Aiming style' }).inputValue(), 'Wrist')
  await click('Reset measurements')
  assert.equal(await page.getByRole('combobox', { name: 'Target turn' }).inputValue(), '180')
  await click('Close')
  await click('Dashboard')
  await click('History')
  // A rejected retest still offers the baseline setup when another clip is open.
  await restore([
    session(7, { date: await page.evaluate(() => Date.now()), dpi: 1600, sensitivity: 0.4 }),
  ])
  await click('Practice')
  await page.getByText(/7.mp4.+different settings.+800 DPI/).waitFor()
  await click('Import retest')
  await page.getByText(/Using the setup from 2.mp4/).waitFor()
  assert.equal(await page.locator('[name=dpi]').inputValue(), '800')
  assert.equal(Number(await page.locator('[name=sensitivity]').inputValue()), 0.32)
  await click('Close')
  await click('History')
  await restore([
    session(6, {
      date: start - 140000,
      events: [flick(1)],
    }),
    session(4, {
      date: await page.evaluate(() => Date.now()),
      events: Array.from({ length: 10 }, (_, i) => flick(i + 1, { tracking: 85 })),
    }),
  ])
  await click('Practice')
  const results = page.getByRole('table', { name: 'Warm-up results' })
  await results.waitFor()
  await page.getByText(/Tracking scored higher/).waitFor()
  assert.match(await results.innerText(), /\+25 pp/)
  await checkLayout('main')
  // The session picker keeps the player in Practice. A one-flick warm-up
  // can use the timer without overwriting the completed comparison.
  const baseline = await page.evaluate(() => localStorage.getItem('optisense.retest'))
  await page.locator('.switch summary').click()
  await page.locator('.switch button').filter({ hasText: '6.mp4' }).click()
  await page.getByText(/Comparisons need five included flicks/).waitFor()
  await click('Start timer')
  assert.equal(await page.evaluate(() => localStorage.getItem('optisense.retest')), baseline)
  assert.match(await results.innerText(), /\+25 pp/)
  await click('Clear comparison')
  assert.equal(await results.count(), 0)
  assert.deepEqual(errors, [])
  console.log('  Timed warm-ups, matching retest and mousepad comfort passed.')
} finally {
  await browser.close()
  site.close()
}
