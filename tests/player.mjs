import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { serve } from './serve.mjs'
import { session } from './helpers.ts'
import { fingerprint } from '../src/data.ts'

const site = await serve(process.env.OPTISENSE_WEB_DIR || 'dist-web')
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
})
const page = await browser.newPage({ viewport: { width: 1366, height: 880 }, reducedMotion: 'reduce' })
page.setDefaultTimeout(15000)
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
const button = (name) => page.getByRole('button', { name, exact: true })
const click = (name) => button(name).click()
const label = (name) => page.getByLabel(name, { exact: true })
const width = async (width) => {
  await page.setViewportSize({ width, height: 880 })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
}
async function photo(name, locator) {
  if (!process.env.SCREENSHOTS) return
  await page.evaluate(() => document.fonts.ready)
  const opts = { path: process.env.SCREENSHOTS + '/player-' + name + '.png' }
  if (locator) await locator.screenshot(opts)
  else await page.screenshot(opts)
}
try {
  await page.goto(site.url)
  await button('Try a sample recording').waitFor()
  await photo('home')
  await click('Appearance')
  await label('Custom accent').fill('#82ffe7')
  await click('Close')
  assert.equal(
    await page.locator('.mouseSetup .mouseLight').evaluate((el) => getComputedStyle(el).floodColor),
    'rgb(130, 255, 231)',
  )
  await click('Inspect a real flick')
  await page.locator('.footageTime').filter({ hasText: '00:10.267' }).waitFor()
  await label('Sample replay frame').press('Home')
  await page.locator('.frameSteps span').filter({ hasText: 'Frame 1 /' }).waitFor()
  await click('End comparison')
  const records = Array.from({ length: 6 }, (_, i) => {
    const s = session(i + 1, { date: Date.now() - (5 - i) * 3600000, sensitivity: i < 3 ? 0.31 : 0.32 })
    for (const [j, e] of s.events.entries()) {
      e.duel = { engagement: 'Hold', pressure: j % 2 ? 'High' : 'Normal' }
      if (j < 4 || (i === 3 && j < 15)) e.outcome = 'over'
    }
    return s
  })
  const source = 'tests/drill.mp4'
  records.at(-1).id = await fingerprint(new File([await readFile(source)], '6.mp4'))
  await page.evaluate(
    (items) =>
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
          for (const item of items) tx.objectStore('sessions').put(item)
        }
      }),
    records,
  )
  await page.reload()
  await click('Dashboard')
  await page.locator('.metrics').waitFor()
  await width(320)
  await page.locator('.metricDetail summary').first().click()
  assert.ok(await page.locator('.metricDetail p').first().isVisible())
  await width(1366)
  await click('Optimizer')
  await label('Situational sensitivity').waitFor()
  await page.locator('.situationList button').filter({ hasText: 'Holds' }).click()
  assert.match(await page.locator('.playerFocus').innerText(), /Repeated/)
  await photo('situations', label('Situational sensitivity'))
  await photo('curve', page.locator('.curve'))
  await width(320)
  await click('Progress')
  const profile = page.getByRole('region', { name: 'Aim fingerprint', exact: true })
  await profile.waitFor()
  await width(320)
  await click('Compare halves')
  await profile.locator('button').filter({ hasText: 'High pressure' }).click()
  await profile.getByText(/Accuracy on flicks you tagged High/).waitFor()
  await label('First fingerprint run').press('Home')
  await label('Last fingerprint run').press('ArrowLeft')
  await label('Only 0.320').uncheck()
  assert.equal(await label('Last fingerprint run').inputValue(), '6')
  await width(1366)
  await click('Compare halves')
  await photo('profile', profile)
  await photo('switch', label('Sensitivity adaptation'))
  await click('Create report')
  assert.equal(await label('Replay frame').isChecked(), false)
  assert.equal(await label('Display name (optional)').inputValue(), '')
  await page.locator('.reportEditor').getByLabel('Aim fingerprint').uncheck()
  await label('Session scores').uncheck()
  assert.ok(await button('Download PNG').isDisabled())
  await page.getByText('Select at least one item to include in the report.').waitFor()
  await page.locator('.reportEditor').getByLabel('Aim fingerprint').check()
  await label('Session scores').check()
  await label('Settings and advice').check()
  await label('Replay frame').check()
  const upload = page.locator('.reportEditor input[type=file]')
  await upload.setInputFiles('src/sample.mp4')
  await page.getByText('That file does not match this recording.').waitFor()
  await upload.setInputFiles(source)
  await label('Replay moment').waitFor()
  await label('Replay moment').selectOption('1')
  const [dl] = await Promise.all([page.waitForEvent('download'), click('Download PNG')])
  assert.equal(dl.suggestedFilename(), 'optisense-player.png')
  const png = await readFile(await dl.path())
  assert.equal(png.readUInt32BE(16), 1080)
  assert.ok(png.readUInt32BE(20) > 1500)
  await photo('report', page.locator('.reportEditor'))
  await width(320)
  await photo('narrow', profile)
  await label('Replay frame').uncheck()
  await click('Replays')
  await click('Duels')
  await label('Duel pressure').selectOption('Normal')
  await label('Duel diagnosis').waitFor()
  assert.match(await label('Duel diagnosis').innerText(), /Flick went past/)
  await width(320)
  await width(1366)
  await photo('duels', label('Duel diagnosis'))
  assert.deepEqual(errors, [])
  console.log(
    'Personal profile, controls, duel diagnosis, real flick timeline and local PNG export passed.',
  )
} finally {
  await browser.close()
  site.close()
}
