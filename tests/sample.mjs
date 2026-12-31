import assert from 'node:assert/strict'

// Exercise both the website's MP4 and the copy embedded in the standalone build.
export async function checkMatchSample(page, screenshot) {
  const button = (name) => page.getByRole('button', { name, exact: true })
  const start = button('Try a sample recording')
  await start.click()
  await page.getByText('Sample clip', { exact: true }).waitFor()
  const rows = page.locator('.duelList button')
  const screen = page.locator('.duelPlayer .screen[tabindex="0"]')
  await screen.locator('.marker').waitFor()
  const video = screen.locator('video')
  const [width, height, duration] = await video.evaluate((v) => [
    v.videoWidth,
    v.videoHeight,
    v.duration,
  ])
  assert.deepEqual([width, height], [1920, 1080])
  assert.ok(Math.abs(duration - 11.267) < 0.02)
  assert.equal(await rows.count(), 4)
  assert.equal(await rows.filter({ hasText: 'Encounter' }).count(), 3)
  assert.match(await rows.last().innerText(), /Flick\s*left/)
  await screenshot('sample-duels')

  // The first target must already be selected without a second click.
  for (const [i, time] of [0.433, 3, 6.067, 10.267].entries()) {
    const row = rows.nth(i)
    if (i) await row.click()
    assert.equal(await row.getAttribute('aria-current'), 'true')
    const stamp = await row.locator('.duelTime').textContent()
    await screen.getByText(stamp, { exact: true }).waitFor()
    await screen.locator('.marker').waitFor()
    const [paused, current] = await video.evaluate((v) => [v.paused, v.currentTime])
    assert.ok(paused && Math.abs(current - time) < 0.08, 'Expected paused head marker at ' + stamp)
    if (i === 0) {
      await button('Play recording').click()
      await page.waitForFunction(() => document.querySelector('.duelPlayer video').currentTime > 0.6)
      await button('Pause recording').click()
    }
  }

  // Scrubbing the video itself should also follow the corresponding target.
  const jump = page.getByLabel('Jump to time', { exact: true })
  await jump.fill('3.000')
  await jump.press('Enter')
  await rows.nth(1).and(page.locator('[aria-current="true"]')).waitFor()
  await screen.getByText('00:03.000', { exact: true }).waitFor()
  await screen.locator('.marker').waitFor()

  // This match has two visually verified firing sequences. The shorter
  // one loses its head marker before the second shot.
  await button('Review spray control').click()
  const spray = page.locator('.sprayReview')
  const pick = spray.getByLabel('Spray to review')
  assert.equal(await pick.locator('option').count(), 2)
  assert.equal(await pick.inputValue(), '1')
  await spray.getByText('Aim dropped', { exact: true }).waitFor()
  assert.match(await spray.innerText(), /5 of 8 measured/)
  await spray.locator('.spraySteps button').nth(3).click()
  await screen.getByText('00:10.733', { exact: true }).waitFor()
  await screen.locator('.marker').waitFor()
  await button('Next shot').click()
  await screen.getByText('00:10.850', { exact: true }).waitFor()
  await screen.locator('.marker.estimated').waitFor()
  await button('Next shot').click()
  await screen.getByText('00:10.950', { exact: true }).waitFor()
  assert.equal(await screen.locator('.marker').count(), 0)
  await button('Back to pattern').click()
  assert.match(await spray.locator('figcaption').innerText(), /No head marker/)
  await pick.selectOption('0')
  await spray.getByText('Too little tracking', { exact: true }).waitFor()
  assert.match(await spray.innerText(), /1 of 4 measured/)
  await button('Replays').click()
  await page.locator('.flicklist button').first().waitFor()
  await page.locator('.marker').waitFor()
  assert.deepEqual(await page.locator('.flicklist button span').allTextContents(), ['Accurate'])
  await screenshot('replay')
  await button('Overview').click()
  await page.locator('.point').waitFor()
  await screenshot('overview')
  assert.equal(await page.locator('.flickBrowser time').innerText(), '00:10.267')
  assert.equal(await page.getByLabel('Flick direction', { exact: true }).count(), 0)
  assert.equal(await page.locator('.flickPager, .confidence').count(), 0)
  assert.equal(await page.locator('.comparison strong').count(), 1)
  await page.getByText('Example setting', { exact: true }).waitFor()
  await button('Open optimizer').click()
  await page.getByText('Guided test', { exact: true }).waitFor()
  await button('Close sample').click()
  await start.waitFor()
  // A saved sample would leave a dashboard available after reload.
  await page.reload()
  await start.waitFor()
  assert.equal(await button('Dashboard').count(), 0)
}
