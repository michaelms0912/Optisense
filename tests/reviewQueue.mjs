import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { fingerprint } from '../src/data.ts'
import { session, flick } from './helpers.ts'
import { serve } from './serve.mjs'

const site = await serve(process.env.OPTISENSE_WEB_DIR || 'dist-web')
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
})
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 890 }, reducedMotion: 'reduce' })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(15000)
  const button = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => button(name).click()
  const panel = page.locator('.guidedReview')
  const progress = (value) => panel.getByText(value, { exact: true }).waitFor()
  const snapshot = async (name) => {
    if (process.env.SCREENSHOTS)
      await page.screenshot({ path: process.env.SCREENSHOTS + '/queue-' + name + '.png' })
  }
  const clip = new File([await readFile('tests/drill.mp4')], 'drill.mp4')
  const row = session(1, {
    name: clip.name,
    id: await fingerprint(clip),
    duration: 42,
    events: [
      flick(1),
      flick(2, { confidence: 'low', ignored: true, signature: 'a'.repeat(40) }),
      flick(3, { confidence: 'low', ignored: true, feedback: 'map' }),
      flick(4, { confidence: 'low', ignored: true, reviewReason: 'similar', signature: 'b'.repeat(40) }),
      flick(5, { confidence: 'low', ignored: true }),
    ],
  })
  // A completely excluded clip still needs an entry point, even when another
  // recording is selected and there is no attached video for either one.
  const excluded = session(2, {
    date: row.date - 1,
    name: 'Unscored.mp4',
    events: [flick(8, { confidence: 'low', ignored: true })],
  })
  await page.goto(site.url)
  await page.locator('[data-restore]').setInputFiles({
    name: 'queue.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ app: 'optisense', version: 1, sessions: [row, excluded] })),
  })
  await click('Overview')
  await click('Check flagged flicks')
  await progress('0 of 3 reviewed')
  await page.keyboard.press('n')
  await panel.getByText(/resembles one you rejected/).waitFor()
  await page.keyboard.press('p')
  await panel.getByText(/00:02\.000/).waitFor()
  await click('History')
  await page.getByRole('combobox', { name: 'Show', exact: true }).selectOption('flagged')
  await click('Check 1 flagged flick')
  await progress('0 of 1 reviewed')
  await panel.getByText(/00:08\.000/).waitFor()
  await click('Overview')
  await page.getByText('No flicks included', { exact: true }).waitFor()
  await click('Check flagged flicks')
  await progress('0 of 1 reviewed')
  await click('Map object')
  await progress('0 included · 1 excluded')
  await click('History')
  await page.getByRole('combobox', { name: 'Show', exact: true }).selectOption('flagged')
  assert.equal(await page.locator('.sessionList tbody tr').count(), 1)
  await click('Check 3 flagged flicks')
  await progress('0 of 3 reviewed')
  await click('Back to all flicks')
  await click('Review flagged flicks')
  await progress('0 of 3 reviewed')
  await panel.getByText(/Choose the recording/).waitFor()
  await snapshot('missing')
  await click('Skip for now')
  await progress('1 skipped')
  await panel.getByText(/resembles one you rejected/).waitFor()
  await click('Ability')
  await progress('1 of 3 reviewed')
  await click('Undo last decision')
  await progress('0 of 3 reviewed')
  await panel.getByText(/resembles one you rejected/).waitFor()
  await click('Ability')
  await click('Confirm enemy')
  await progress('Skipped flicks remain')
  await click('Revisit skipped')
  await progress('2 of 3 reviewed')
  await page.locator('.replays input[type=file]').setInputFiles('tests/drill.mp4')
  await page.locator('.replays .marker').waitFor()
  assert.ok(Math.abs((await page.locator('.replays video').evaluate((v) => v.currentTime)) - 2) < 0.002)
  await snapshot('desktop')
  for (const width of [320, 390, 770, 870, 1180]) {
    await page.setViewportSize({ width, height: 890 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
    if (width === 390) await snapshot('phone')
  }
  await click('Map object')
  await progress('Review complete')
  await progress('1 included · 2 excluded')
  await click('Undo last decision')
  await page.keyboard.press('x')
  await progress('2 included · 1 excluded')
  await click('Undo last decision')
  await click('Teammate')
  await progress('Review complete')
  await click('Back to all flicks')
  await page.getByLabel('Detection feedback').waitFor()
  assert.equal(await page.getByLabel('Detection feedback').inputValue(), 'teammate')
  assert.equal(await button('Review flagged flicks').count(), 0)
  await page.reload()
  await page.locator('.resumeSession').click()
  await click('Replays')
  assert.equal(await button('Review flagged flicks').count(), 0)
  await page.locator('.flicklist button').nth(3).click()
  assert.equal(await page.getByLabel('Detection feedback').inputValue(), 'ability')
  await page.keyboard.press('n')
  assert.equal(await page.getByLabel('Detection feedback').inputValue(), 'enemy')
  await click('History')
  await page.getByRole('combobox', { name: 'Show', exact: true }).selectOption('flagged')
  await page.getByText('No recordings match these filters.').waitFor()
  assert.deepEqual(errors, [])
  console.log(
    '  Guided target review, skip, undo, relink, decisions after reload and phone layouts passed.',
  )
} finally {
  await browser.close()
  site.close()
}
