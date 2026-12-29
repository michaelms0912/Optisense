import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { serve } from './serve.mjs'
import { session } from './helpers.ts'
const directory = process.env.OPTISENSE_WEB_DIR || 'dist-web'
const web = await serve(directory)
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
})
const page = await browser.newPage({ viewport: { width: 1432, height: 873 } })
const button = (name) => page.getByRole('button', { name, exact: true })
const click = async (name) => button(name).click()
const rows = page.locator('.sessionList tbody tr')
const field = (name) => page.getByLabel(name, { exact: true })
const problems = []
page.on('pageerror', (e) => problems.push(e.message))
page.setDefaultTimeout(20000)
try {
  const detector = JSON.parse(await readFile(directory + '/detector.json', 'utf8')).detector
  const sessions = Array.from({ length: 35 }, (_, i) =>
    session(i + 1, {
      date: Date.now() - i * 86400000,
      recorded: Date.now() - (36 - i) * 86400000,
      name:
        i === 0
          ? 'A shaky night on Lotus.mp4'
          : i === 1
            ? 'Attack ' + 'm'.repeat(170) + '.mov'
            : 'Replay ' + i + '.mp4',
      map: i === 0 ? 'Lotus' : i === 1 ? 'b'.repeat(40) : 'Ascent',
      agent: i === 0 ? 'Jett' : i === 1 ? 'b'.repeat(40) : 'Sova',
      reviewOnly: i % 6 === 3,
      mode: i % 3 ? 'Deathmatch' : 'Competitive',
      sensitivity: i === 0 ? 0.28 : 0.32,
      warmup: 10,
      warmupMinutes: i === 1 ? 0 : 20,
      playedMinutes: i === 1 ? 0 : 25,
      detector: i % 2 === 0 ? detector : i % 3 === 0 ? undefined : '000000000000',
    }),
  )
  await page.goto(web.url)
  await button('Try a sample recording').waitFor()
  await page.locator('[data-restore]').setInputFiles({
    name: 'sample.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ app: 'optisense', version: 1, sessions })),
  })
  await click('History')
  await rows.first().waitFor()
  await page.evaluate(() => document.fonts.ready)
  assert.equal(await rows.count(), 30)
  await rows.first().getByText('10/10', { exact: true }).waitFor()
  for (const width of [1432, 1200, 1111, 1110, 930, 900, 820, 685, 656, 655, 540, 440, 390, 340, 320]) {
    await page.setViewportSize({ width, height: 900 })
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth),
      width,
      'document at ' + width,
    )
    const bad = await page.locator('.sessionSearch').evaluate((el) =>
      Array.from(el.querySelectorAll('table,tr,td,.link,.actions'))
        .filter((item) => item.scrollWidth > item.clientWidth + 1)
        .map((item) => item.className + ' ' + item.scrollWidth + ' ' + item.clientWidth),
    )
    assert.deepEqual(bad, [], 'Overflow in History at ' + width)
  }
  await click('Next')
  assert.equal(await rows.count(), 5)
  await field('Search recordings').fill('lotus jett')
  assert.equal(await rows.count(), 1)
  await field('Game mode').selectOption('Deathmatch')
  await page.getByText('No recordings match these filters.').waitFor()
  await click('Clear filters')
  assert.equal(await rows.count(), 30)
  await field('Sort by').selectOption('newest')
  assert.match(await rows.first().innerText(), /Replay 34/)
  await field('Sensitivity').selectOption('0.280')
  assert.equal(await rows.count(), 1)
  await field('Show').selectOption('review')
  assert.equal(await rows.count(), 6)
  assert.equal(await field('Sensitivity').isDisabled(), true)
  await field('Show').selectOption('different')
  assert.equal(await rows.count(), 11)
  const [file] = await Promise.all([page.waitForEvent('download'), click('Back up')])
  const saved = JSON.parse(await readFile(await file.path(), 'utf8'))
  assert.equal(saved.sessions.length, 35)
  const [csv] = await Promise.all([page.waitForEvent('download'), click('Export CSV')])
  const csvText = await readFile(await csv.path(), 'utf8')
  assert.equal(csvText.trimEnd().split('\r\n').length, 35 * 24 + 1)
  await click('Clear filters')
  await field('Search recordings').fill('Jett')
  await click('Edit A shaky night on Lotus.mp4')
  await click('Close')
  assert.equal(await rows.count(), 1)
  await click('A shaky night on Lotus.mp4')
  await page.getByRole('heading', { name: 'Session overview' }).waitFor()
  assert.deepEqual(problems, [])
  console.log(
    '  History search, filters, multi-page navigation, full exports, editing and layout at 15 widths passed.',
  )
} finally {
  await browser.close()
  web.close()
}
