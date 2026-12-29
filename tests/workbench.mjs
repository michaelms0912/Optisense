import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { serve } from './serve.mjs'
import { session, flick } from './helpers.ts'

const site = await serve('dist-web')
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
})
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 890 } })
  page.setDefaultTimeout(16000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const button = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => button(name).click()
  const label = (name) => page.getByLabel(name, { exact: true })
  const heading = (name) => page.getByRole('heading', { name, exact: true }).waitFor()
  const widths = async () => {
    for (const width of [320, 390, 867, 1366]) {
      await page.setViewportSize({ width, height: 890 })
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
    }
  }
  await page.goto(site.url)
  await click('How to record your first clip')
  await heading('Start in the practice range')
  await click('Close')
  await click('Try a sample recording')
  await page.locator('.trackAudit summary').click()
  await label('Detection decisions').selectOption('rejected')
  await page.locator('.decisionLine').first().click()
  await page.locator('.trackStill i').waitFor()
  await label('Detection decisions').selectOption('accepted')
  assert.equal(await page.locator('.decisionLine').count(), 1)
  await page.locator('.decisionLine').click()
  await click('Review flick · included')
  await heading('Flick replay')
  await click('Close sample')

  const rows = Array.from({ length: 6 }, (_, i) =>
    session(i + 1, {
      date: new Date(2026, 2, i + 1).getTime(),
      map: 'Lotus',
      warmup: 8,
      warmupMinutes: 5,
      sensitivity: [0.28, 0.3, 0.32][Math.floor(i / 2)],
      audit: [
        {
          time: 0.1,
          start: 0,
          end: 0.2,
          x: 0.5,
          y: 0.5,
          frames: 4,
          accepted: false,
          reason: 'Too little movement',
          signature: 'a'.repeat(40),
        },
        {
          time: 9,
          start: 8.8,
          end: 9.1,
          x: 0.5,
          y: 0.5,
          frames: 5,
          accepted: false,
          reason: 'Low confidence, held for review',
          signature: 'b'.repeat(40),
        },
      ],
      events: Array.from({ length: 30 }, (_, n) =>
        flick(1 + 2 * n, {
          outcome: n % 3 ? 'accurate' : 'over',
          direction: n % 2 ? 'left' : 'right',
          ...(n === 4 && { ignored: true, confidence: 'low', signature: 'b'.repeat(40) }),
          duel: { terrain: 'Stairs', movement: n % 2 ? 'Close peek' : 'Stationary hold' },
        }),
      ),
    }),
  )
  await page.locator('[data-restore]').setInputFiles({
    name: 'runs.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ app: 'optisense', version: 1, sessions: rows })),
  })
  await click('Replays')
  await label('Jump to flick').press('ArrowRight')
  assert.match(await label('Jump to flick').getAttribute('aria-valuetext'), /00:03/)
  await label('Use recurring mistakes for the reel').check()
  assert.equal(await page.locator('.autoBookmarks button').count(), 5)
  await page.locator('.trackAudit summary').click()
  await page.locator('.decisionLine').first().click()
  await label('Audit target').selectOption('ability')
  await page.waitForFunction(
    () => document.querySelector('[aria-label="Audit target"]')?.value === 'ability',
  )
  // Low confidence landings already have a replay label and must not get two votes.
  await page.locator('.decisionLine').nth(1).click()
  assert.equal(await label('Audit target').count(), 0)
  await click('Review flick · excluded')
  assert.match(await label('Jump to flick').getAttribute('aria-valuetext'), /00:09/)
  await widths()
  await page.reload()
  await page.locator('.resumeSession').click()
  await page.locator('.trackAudit summary').click()
  await page.locator('.decisionLine').first().click()
  assert.equal(await label('Audit target').inputValue(), 'ability')
  await click('Library')
  await click('Compare before and after')
  await page.locator('.pairSummary').waitFor()
  assert.equal(await page.locator('.replayDuo .reconnect').count(), 2)
  await click('Optimizer')
  await label('Estimate sensitivity').fill('0.295')
  await page
    .locator('.labEstimate')
    .getByText(/Interpolated between/)
    .waitFor()
  await widths()
  await click('Inspect recordings at 0.280')
  await click('Open 1.mp4 in Overview')
  await heading('Session overview')
  await click('Progress')
  await heading('Aim consistency calendar')
  await heading('Map patterns')
  await widths()
  const [file] = await Promise.all([page.waitForEvent('download'), click('Download anonymous report')])
  const report = await readFile(await file.path(), 'utf8')
  assert.ok(report.includes('<svg') && !/Lotus|\.mp4|2026/.test(report))
  await click('Practice')
  await heading('Weekly training plan')
  await widths()
  assert.deepEqual(errors, [])
  console.log(
    '  First clip, audit, correction, timeline, mistake reel, paired clips, estimates and monthly report passed.',
  )
} finally {
  await browser.close()
  site.close()
}
