import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { serve } from './serve.mjs'
const site = await serve('dist-web')
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
})
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(20000)
  await page.goto(site.url)
  const button = (name) => page.getByRole('button', { name, exact: true })
  await button('Tools').click()
  await button('Run benchmark').click()
  await button('Cancel benchmark').click()
  await button('Run benchmark').click()
  await page
    .locator('.benchmark .benchRow, .benchmark [role="alert"]')
    .first()
    .waitFor({ timeout: 180000 })
  console.log(await page.locator('.benchmark').innerText())
  const [file] = await Promise.all([page.waitForEvent('download'), button('Download benchmark').click()])
  const score = JSON.parse(await readFile(await file.path(), 'utf8'))
  assert.equal(score.sampledFrames, 136)
  assert.equal(score.heads.matches + score.heads.missed, 24)
  assert.equal(score.heads.matches, 24)
  assert.ok(score.heads.extra <= 1)
  assert.equal(score.flicks.matches, 1)
  assert.equal(score.flicks.extra, 0)
  assert.deepEqual(score.scripted, { correct: 36, total: 36, missed: 0, extra: 0 })
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  site.close()
}
