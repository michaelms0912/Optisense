import { chromium } from 'playwright-core'
import { serve } from './serve.mjs'
import { session, flick } from './helpers.ts'
import assert from 'node:assert/strict'

const site = await serve(process.env.OPTISENSE_WEB_DIR || 'dist-web')
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
})
const page = await browser.newPage({ viewport: { width: 1440, height: 940 } })
page.setDefaultTimeout(15000)
const button = (name) => page.getByRole('button', { name, exact: true })
const click = (name) => button(name).click()
const problems = []
page.on('pageerror', (e) => problems.push(e.message))
page.on('console', (msg) => msg.type() === 'error' && problems.push(msg.text()))
try {
  await page.goto(site.url)
  await button('Try a sample recording').waitFor()
  await page.evaluate(() => document.fonts.ready)
  // A short local guest history, with equal run lengths and different warm-ups.
  const fixtures = Array.from({ length: 4 }, (_, i) =>
    session(i + 1, {
      date: Date.now() + i * 100,
      name: 'Warm-up practice ' + (i + 1) + '.mp4',
      duration: 200,
      warmupMinutes: i % 2 ? 10 : 4,
      events: Array.from({ length: 48 }, (_, j) =>
        flick(1 + j * 4, {
          outcome: j % 4 < (i % 2 ? 1 : 3) ? 'over' : 'accurate',
          direction: Math.floor(j / 4) % 2 ? 'left' : 'right',
          tracking: 57 + (j % 5),
        }),
      ),
    }),
  )
  await page.evaluate(
    (rows) =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open('optisense', 1)
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const db = req.result
          const tx = db.transaction('sessions', 'readwrite')
          tx.oncomplete = () => {
            db.close()
            resolve()
          }
          tx.onerror = () => reject(tx.error)
          rows.forEach((r) => tx.objectStore('sessions').put(r))
        }
      }),
    fixtures,
  )
  await page.reload()
  await click('Dashboard')
  await page.locator('.distribution').waitFor()
  await page.locator('.stability').getByText('75/100').waitFor()
  await page
    .locator('.aimProfile')
    .getByText(/4 matching runs/)
    .waitFor()
  assert.equal(await page.locator('.timelineSegments time').count(), 3)
  await click('Customize dashboard')
  const heat = page.getByRole('checkbox', { name: 'Flick heatmap' })
  await heat.uncheck()
  await click('Move Personal aim profile up')
  await click('Done')
  await page.reload()
  await click('Dashboard')
  await button('Customize dashboard').waitFor()
  assert.equal(await page.locator('.heat').count(), 0)
  await click('Customize dashboard')
  const labels = await page.locator('.overviewToolbar li label').allTextContents()
  assert.ok(labels.indexOf('Personal aim profile') < labels.indexOf('Coaching notes'))
  await click('Reset layout')
  await click('Done')
  await page.locator('.heat').waitFor()
  await click('Optimizer')
  await page.getByLabel('Training priority').selectOption('Accuracy')
  await page.locator('.stability').getByText('65/100').waitFor()
  await page
    .locator('.warmupOptimizer')
    .getByText(/Retest · 6–10 min/)
    .waitFor()
  await click('Lock sensitivity')
  assert.equal(await button('Start test').count(), 0)
  await page.reload()
  await click('Dashboard')
  await page.locator('.advice').getByText('Locked', { exact: true }).waitFor()
  await click('Optimizer')
  assert.equal(await page.getByLabel('Training priority').inputValue(), 'Accuracy')
  await click('Unlock sensitivity')
  await button('Start test').waitFor()
  for (const width of [375, 320, 861, 1200]) {
    await page.setViewportSize({ width, height: 810 })
    for (const name of ['Overview', 'Optimizer']) {
      await click(name)
      await page
        .getByRole('heading', {
          name: name === 'Optimizer' ? 'Optimizer' : 'Session overview',
          exact: true,
        })
        .waitFor()
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
      assert.equal(wide, 0, name + ' overflows at ' + width)
    }
  }
  assert.deepEqual(problems, [])
  console.log('Dashboard smoke tests passed.')
} finally {
  if (problems.length) console.log(problems)
  await browser.close()
  site.close()
}
