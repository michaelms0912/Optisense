import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { serve } from './serve.mjs'
import { session, flick } from './helpers.ts'

const site = await serve(process.env.OPTISENSE_WEB_DIR || 'dist-web')
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
})
try {
  const page = await browser.newPage({
    viewport: { width: 1366, height: 768 },
    reducedMotion: 'reduce',
    hasTouch: true,
  })
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const button = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => button(name).click()
  const dialog = page.getByRole('dialog')
  const baseline = () => page.evaluate(() => localStorage.getItem('optisense.retest'))
  const field = dialog.locator('.aimField')
  const target = field.locator('.aimTarget')

  // Only the excluded flick starts to the left. Recorded outcomes alternate
  // so the round score cannot simply mirror the original misses.
  const events = Array.from({ length: 11 }, (_, i) => {
    const time = 1 + i * 2
    const x = i % 2 ? 0.023 : -0.023
    const startY = 0.46 + (i % 3) * 0.04
    return flick(time, {
      x,
      ignored: i === 0,
      direction: i ? 'right' : 'left',
      outcome: i === 0 || i % 2 ? 'over' : 'under',
      placement: Math.abs(startY - 0.5) * 100,
      trace: [
        { time: time - 0.2, x: i ? 0.6 + i * 0.01 : 0.33, y: startY, radius: 0.01 },
        { time, x: 0.5 - x, y: 0.5, radius: 0.01 },
      ],
    })
  })
  // The only measured vertical flick was accurate. It should still be
  // available for a focused round, without displacing any missed stops.
  events.push(
    flick(25, {
      direction: 'up',
      placement: 24,
      trace: [
        { time: 24.8, x: 0.5, y: 0.26, radius: 0.01 },
        { time: 25, x: 0.498, y: 0.5, radius: 0.01 },
      ],
    }),
  )
  await page.goto(site.url)
  await page.locator('[data-restore]').setInputFiles({
    name: 'round.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({ app: 'optisense', version: 1, sessions: [session(1, { events })] }),
    ),
  })
  await click('Practice')
  await click('Start timer')
  await click('Pause timer')
  const before = await baseline()
  assert.ok(before)
  const remaining = await page.getByRole('timer').innerText()
  const direction = page.getByRole('combobox', { name: 'Practice direction' })
  assert.deepEqual(await direction.locator('option').allTextContents(), [
    'All directions',
    'Right only',
    'Up only',
  ])
  await direction.selectOption('up')
  await click('Practice these flicks')
  await click('Start rep')
  const vertical = await target.boundingBox()
  const arena = await field.boundingBox()
  assert.ok(vertical.y + vertical.height < arena.y + arena.height / 2)
  await page.keyboard.press('Escape')
  await direction.selectOption('')
  await click('Practice these flicks')

  async function startRep(touch = false) {
    if (touch) await button('Start rep').tap()
    else await click('Start rep')
    await target.waitFor()
    const box = await field.boundingBox()
    const spot = await target.boundingBox()
    const x = spot.x + spot.width / 2
    const y = spot.y + spot.height / 2
    const dx = x - box.x - box.width / 2
    const dy = y - box.y - box.height / 2
    assert.ok(dx > 0, 'excluded leftward flick entered the round')
    return { x, y, dx, dy, radius: spot.width / 2 }
  }

  // Interrupted reps must restart from the center and keep the queue unchanged.
  const idle = await startRep()
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await dialog.getByText(/Rep paused/).waitFor()
  const missed = await startRep()
  assert.ok(Math.hypot(idle.x - missed.x, idle.y - missed.y) < 1)
  await page.mouse.click(missed.x, missed.y, { button: 'right' })
  await target.waitFor()
  const extra = (missed.radius + 8) / Math.hypot(missed.dx, missed.dy)
  await page.mouse.click(missed.x + extra * missed.dx, missed.y + extra * missed.dy)
  await button('Start rep').waitFor()
  assert.match(await dialog.innerText(), /past|over/i)
  for (let i = 1; i < 10; i++) {
    const { x, y } = await startRep()
    await page.mouse.click(x, y)
  }
  await button('Retry misses').waitFor()
  assert.match(await dialog.innerText(), /9\s*(?:\/|of)\s*10\b/)

  // Only the one missed target should return, at the same offset.
  await click('Retry misses')
  const retry = await startRep()
  assert.ok(Math.hypot(retry.dx - missed.dx, retry.dy - missed.dy) < 2)
  await page.mouse.click(retry.x, retry.y)
  await button('Repeat all').waitFor()
  assert.match(await dialog.innerText(), /1\s*(?:\/|of)\s*1\b/)
  if (await button('Retry misses').isVisible()) assert.ok(await button('Retry misses').isDisabled())
  await click('Repeat all')
  for (let i = 0; i < 10; i++) {
    const { x, y } = await startRep()
    await page.mouse.click(x, y)
  }
  await button('Review original').waitFor()
  assert.match(await dialog.innerText(), /10\s*(?:\/|of)\s*10\b/)
  assert.match(await dialog.innerText(), /Previous round · 9\/10/)
  await dialog.locator('.aimPicks button').last().click()
  assert.match(await dialog.locator('.aimSource').innerText(), /Rep 10[\s\S]*00:21/)
  assert.equal(await dialog.locator('.aimLanding').count(), 1)
  assert.equal(await baseline(), before)

  await click('Review original')
  await page.getByRole('heading', { name: 'Replays', exact: true }).waitFor()
  const chosen = await page.locator('.flicklist .chosen').innerText()
  assert.doesNotMatch(chosen, /Excluded/)
  assert.match(chosen, /00:21/)
  await click('Practice')
  await page.setViewportSize({ width: 320, height: 680 })
  await click('Practice these flicks')
  const tap = await startRep(true)
  assert.ok((await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)) <= 1)
  assert.ok(tap.x >= 0 && tap.x < 320 && tap.y >= 0 && tap.y < 680)
  await page.touchscreen.tap(tap.x, tap.y)
  await button('Start rep').waitFor()
  await startRep(true)
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  assert.equal(await baseline(), before)
  assert.equal(await page.getByRole('timer').innerText(), remaining)
  assert.deepEqual(errors, [])
  console.log('  Personal flick round, targeted retry, replay, touch and warm-up isolation passed.')
} finally {
  await browser.close()
  site.close()
}
