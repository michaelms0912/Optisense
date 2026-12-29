import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { serve } from './serve.mjs'
import { session, flick } from './helpers.ts'

const site = await serve(process.env.OPTISENSE_WEB_DIR || 'dist-web')
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
})
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 840 }, reducedMotion: 'reduce' })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.setDefaultTimeout(16000)
  const button = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => button(name).click()
  const label = (name) => page.getByLabel(name, { exact: true })
  const photo = async (name) => {
    if (process.env.SCREENSHOTS)
      await page.screenshot({ path: process.env.SCREENSHOTS + '/brief-' + name + '.png' })
  }
  const fits = async (width) => {
    await page.setViewportSize({ width, height: 840 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
    const dialog = page.locator('dialog[open]')
    if (await dialog.count()) assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth))
  }
  await page.goto(site.url)
  await button('Try a sample recording').waitFor()
  await page.keyboard.press('?')
  const search = label('Search guide')
  await search.waitFor()
  await search.fill('no enemies')
  await page.locator('.guideMatches strong').first().waitFor()
  await photo('search')
  await search.press('Enter')
  const hit = page.locator('.guideHit')
  await hit.waitFor()
  assert.match(await hit.innerText(), /preview frame/)
  assert.ok(
    await hit.evaluate(
      (el) => el.getBoundingClientRect().top >= el.parentElement.getBoundingClientRect().top,
    ),
  )
  await click('All matches')
  await search.fill('nonsensequery151')
  await page.getByText(/No matches\. Try/).waitFor()
  await click('Clear search')
  await fits(320)
  await search.fill('how do i check impact')
  await search.press('Enter')
  await hit.waitFor()
  assert.match(await hit.innerText(), /Check impact/)
  await photo('mobile-guide')
  await click('Close')
  await fits(1366)
  const clips = [
    session(1, {
      name: 'Warm-up.mp4',
      sensitivity: 0.29,
      dpi: 1600,
      warmup: 7,
      color: 'yellow',
      quality: 'full',
      events: [flick(1), flick(4)],
    }),
    session(2, {
      name: 'Earlier.mp4',
      events: Array.from({ length: 24 }, (_, i) =>
        flick(i + 1, { outcome: i % 2 ? 'accurate' : 'under' }),
      ),
    }),
    session(3, {
      name: 'Latest.mp4',
      events: Array.from({ length: 24 }, (_, i) =>
        flick(i + 1, { outcome: i % 3 ? 'accurate' : 'over', flickMs: 135 + i * 5 }),
      ),
    }),
  ].map((row) => ({ ...row, date: Date.now() + row.date * 86400000 - 1004 * 86400000 }))
  await page.locator('[data-restore]').setInputFiles({
    name: 'sessions.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ app: 'optisense', version: 1, sessions: clips })),
  })
  await click('Overview')
  await page.locator('.scoreButton').waitFor()
  await page.evaluate(() => document.fonts.ready)
  await photo('overview')
  await page.locator('.scoreButton').click()
  await page.locator('.scoreReference').waitFor()
  assert.equal(await page.locator('.factorTrack').count(), 4)
  assert.equal(await page.locator('.factorTrack span').count(), 4)
  await photo('comparison')
  await fits(320)
  await photo('mobile-score')
  await page.locator('.scoreReference button').click()
  await page.locator('.switch summary').filter({ hasText: 'Earlier.mp4' }).waitFor()
  await page.locator('.scoreButton').click()
  assert.equal(await page.locator('.scoreReference').count(), 0)
  await click('Close')
  await fits(1366)
  await click('Optimizer')
  const inspector = page.locator('.whyRecommendation')
  await inspector.locator('summary').first().click()
  await click('Check impact of Latest.mp4')
  await page.locator('.whyImpact').waitFor()
  await click('Left out 1')
  await click('Review Warm-up.mp4 in Overview')
  await page.getByText(/Record at least 28 more flicks/).waitFor()
  await photo('next')
  await fits(375)
  await photo('mobile-overview')
  await click('Reuse these settings')
  assert.equal(await page.locator('dialog [name=dpi]').inputValue(), '1600')
  assert.equal(await page.locator('dialog [name=sensitivity]').inputValue(), '0.290')
  assert.equal(await page.locator('dialog [name=color]').inputValue(), 'yellow')
  assert.equal(await page.locator('dialog [name=quality]').inputValue(), 'full')
  assert.equal(await page.locator('dialog input[type=radio]:checked').count(), 0)
  await click('Close')
  await fits(1200)
  await click('Optimizer')
  await page.locator('[name=second]').fill('0.300')
  await click('Start test')
  await click('Overview')
  await click('Import next run')
  await page.getByText(/Guided test, run 1 of 4/).waitFor()
  assert.equal(await page.locator('dialog [name=sensitivity]').inputValue(), '0.290')
  await click('Close')
  assert.deepEqual(errors, [])
  console.log('Guide search, score comparison, evidence check, setup reuse and guided import passed.')
} finally {
  await browser.close()
  site.close()
}
