import assert from 'node:assert/strict'

// The first flick in fixture.py moves rapidly between 350 and 400 ms.
export async function checkPausedReplay(page) {
  const button = (name) => page.getByRole('button', { name, exact: true })
  const marker = page.locator('.marker')
  await marker.waitFor()
  const slider = page.getByLabel('Seek replay')
  await slider.fill('0.382')
  await page.waitForFunction(() => {
    const video = document.querySelector('video')
    return Math.abs(video.currentTime - 0.382) < 0.001 && video.paused && !video.seeking
  })
  // The seek target lies just before frame 23. Compare to the video pixels
  // instead of assuming which frame the browser decoded.
  const result = await marker.evaluate((ring) => {
    const video = document.querySelector('video')
    const canvas = document.createElement('canvas')
    canvas.width = 640
    canvas.height = 360
    const ctx = canvas.getContext('2d')
    ctx.drawImage(video, 0, 0, 640, 360)
    const strip = ctx.getImageData(0, 175, 640, 1).data
    const red = []
    for (let x = 0; x < 640; x++) if (strip[x * 4] > 180 && strip[x * 4 + 1] < 100) red.push(x)
    const bounds = video.getBoundingClientRect()
    const box = ring.getBoundingClientRect()
    return {
      center: (red[0] + red.at(-1)) / 2,
      marker: (640 * (box.x + box.width / 2 - bounds.x)) / bounds.width,
      interpolated: ring.classList.contains('estimated'),
    }
  })
  assert.ok(Math.abs(result.center - result.marker) <= 2, JSON.stringify(result))
  assert.equal(result.interpolated, false)
  // Keep the slider at the user's requested time. Snapping its value to the
  // previous video frame would prevent small keyboard increments.
  assert.equal(await slider.inputValue(), '0.382')
  // Small moves within the same paused frame must not lose the marker.
  for (const value of ['0.379', '0.38', '0.382']) {
    await slider.fill(value)
    await page.waitForFunction(() => !document.querySelector('video').seeking)
    await marker.waitFor()
    assert.equal(await slider.inputValue(), value)
    assert.ok(!(await marker.evaluate((el) => el.classList.contains('estimated'))))
  }
  await button('Previous detected frame').click()
  await marker.waitFor()
  assert.ok(Math.abs(Number(await slider.inputValue()) - 0.35) < 0.001)
  for (let i = 0; i < 2; i++) {
    await button('Jump to landing').click()
    await marker.waitFor()
  }

  // A manual landing correction must refer to the landing frame.
  await button('Move ring').click()
  const beforeEdit = await slider.inputValue()
  await page.keyboard.press('x')
  await page.keyboard.press('n')
  assert.equal(await slider.inputValue(), beforeEdit)
  assert.equal(await button('Exclude flick').count(), 0)
  await button('Previous detected frame').click()
  await page.getByText(/Jump to Landing to correct/).waitFor()
  assert.ok(await button('Save position').isDisabled())
  await button('Cancel').click()
  await marker.waitFor()

  // Changing the outcome should keep the edited flick selected and visible.
  const filter = page.getByLabel('Outcome', { exact: true })
  await filter.selectOption('Overflick')
  await page.getByLabel('Flick outcome').selectOption('Underflick')
  assert.equal(await filter.inputValue(), 'All flicks')
  assert.equal(await page.locator('.flicklist .chosen').count(), 1)
  await button('Undo manual fix').click()

  const landing = Number(await slider.inputValue())
  await button('Add a missed flick').click()
  await page.keyboard.press('x')
  await page.getByText('6 flicks', { exact: true }).waitFor()
  await slider.fill('2.5')
  await button('Cancel').click()
  await marker.waitFor()
  assert.equal(Number(await slider.inputValue()), landing)

  // Manually added flicks can be longer than the normal 600 ms pre-roll.
  await button('Add a missed flick').click()
  await slider.fill('0.2')
  const box = await page.locator('.screen').boundingBox()
  await page.mouse.click(box.x + box.width * 0.7, box.y + box.height / 2)
  await button('Set start').click()
  await slider.fill('1')
  await button('Add flick').click()
  await page.getByText('7 flicks', { exact: true }).waitFor()
  await button('Previous detected frame').click()
  await marker.waitFor()
  assert.ok(Math.abs(Number(await slider.inputValue()) - 0.2) < 0.001)
  await page.keyboard.press('x')
  await button('Restore flick').click()
  await page.getByText('7 flicks', { exact: true }).waitFor()
  await button('Remove flick').click()
  await page.getByText('6 flicks', { exact: true }).waitFor()
}
