import assert from 'node:assert/strict'

// Continue the browser scenario with one saved clip and its fourth flick excluded.
export async function checkHistory(page, clip, wrongClip) {
  const click = (name) => page.getByRole('button', { name, exact: true }).click()
  const text = (value) => page.getByText(value, { exact: true }).first().waitFor()
  const input = page.locator('input[type=file]:not([data-restore])')
  const flicks = page.locator('.flicklist button')
  const dialog = page.getByRole('dialog')
  const field = (name) => dialog.locator('[name=' + name + ']')
  async function saved() {
    const rows = await page.evaluate(
      () =>
        new Promise((resolve, reject) => {
          const req = indexedDB.open('optisense', 1)
          req.onsuccess = () => {
            const db = req.result
            const q = db.transaction('sessions').objectStore('sessions').getAll()
            q.onsuccess = () => resolve(q.result)
            q.onerror = () => reject(q.error)
            db.close()
          }
          req.onerror = () => reject(req.error)
        }),
    )
    assert.equal(rows.length, 1)
    return rows[0]
  }
  const original = await saved()
  await click('Replays')
  assert.equal(await input.getAttribute('accept'), 'video/*,.mp4,.mkv,.webm,.mov')
  for (let i = 0; i < 2; i++) {
    await input.setInputFiles(wrongClip)
    await text('That file does not match this session.')
    assert.equal(await input.inputValue(), '')
  }
  for (const index of [0, 1, 2, 4, 5]) {
    await flicks.nth(index).click()
    await click('Exclude flick')
  }
  await text('0 flicks')
  assert.ok((await saved()).events.every((event) => event.ignored))
  await page.reload()
  await click('Review excluded flicks')
  assert.equal(await page.locator('video').count(), 0)
  await click('Restore flick')
  await text('1 flick')

  // Correct metadata without attaching the video, even with hidden exclusions.
  await click('History')
  await click('Edit range.mp4')
  assert.equal(await input.count(), 0)
  await field('dpi').fill('1200')
  await field('sensitivity').fill('0.273')
  await field('mode').selectOption('Competitive')
  await field('polling').fill('500')
  await field('width').fill('1280')
  await field('height').fill('720')
  await page.getByRole('radio', { name: '7 out of 10', exact: true }).check()
  await click('Save changes')
  await text('1200 DPI')
  await text('500 Hz')
  await page.reload()
  await text('1200 DPI')
  const corrected = await saved()
  assert.equal(corrected.id, original.id)
  assert.equal(corrected.date, original.date)
  assert.equal(corrected.sensitivity, 0.273)
  assert.equal(corrected.mode, 'Competitive')
  assert.equal(corrected.width, 1280)
  assert.equal(corrected.warmup, 7)
  assert.equal(corrected.height, 720)
  assert.equal(corrected.events.filter((e) => e.ignored).length, 5)
  assert.equal(corrected.events.length, 6)
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('settings')).dpi), 1600)

  // A missing file, an unrelated file or a scan with no detections cannot overwrite history.
  await click('History')
  await click('Edit range.mp4')
  await dialog.getByLabel('Run analysis again').check()
  await input.setInputFiles(clip)
  await click('Reanalyze recording')
  await page.waitForFunction(() => document.querySelector('progress')?.value > 0)
  await click('Cancel')
  await dialog.getByLabel('Run analysis again').uncheck()
  assert.deepEqual(await saved(), corrected)
  await click('Close')
  await click('Edit range.mp4')
  await field('quality').selectOption('balanced')
  await field('color').selectOption('purple')
  await click('Reanalyze recording')
  await text('Choose the original recording to run analysis again.')
  await input.setInputFiles(wrongClip)
  await click('Reanalyze recording')
  await text('That file does not match this session.')
  await input.setInputFiles(clip)
  await click('Reanalyze recording')
  await page.getByText(/No flicks found/).waitFor()
  assert.deepEqual(await saved(), corrected)
  await click('Close')
  await click('Overview')
  await click('Replays')
  await input.setInputFiles(clip)
  await page.locator('.marker').waitFor()
  await flicks.nth(3).click()
  await click('Restore flick')
  await text('2 flicks')

  // A duplicate upload offers the existing session with its own saved settings.
  await click('Analyze recording')
  await input.setInputFiles(clip)
  await page.getByText(/recording is in History/).waitFor()
  assert.equal(await dialog.getByRole('button', { name: 'Start analysis' }).count(), 0)
  await click('Edit session')
  assert.equal(await field('dpi').inputValue(), '1200')
  assert.equal(await field('sensitivity').inputValue(), '0.273')
  await field('quality').selectOption('balanced')
  await click('Reanalyze recording')
  await text('6 flicks')
  const rescanned = await saved()
  assert.equal(rescanned.id, original.id)
  assert.equal(rescanned.date, original.date)
  assert.equal(rescanned.quality, 'balanced')
  assert.equal(rescanned.warmup, 7)
  assert.equal(
    rescanned.events.some((e) => e.ignored),
    false,
  )
  await click('History')
  await click('Edit range.mp4')
  await field('reviewOnly').check()
  await click('Save changes')
  await click('Optimizer')
  await page.getByText(/does not affect your sensitivity results/).waitFor()
  await click('History')
  await click('Edit range.mp4')
  assert.equal(await field('reviewOnly').isChecked(), true)
  await field('reviewOnly').uncheck()

  // A synchronous write failure must leave the editor usable and the old row intact.
  await page.evaluate(() => {
    IDBObjectStore.prototype.put = () => {
      throw new DOMException('Cannot clone', 'DataCloneError')
    }
  })
  await click('Save changes')
  await page.getByText(/Could not save changes/).waitFor()
  assert.equal((await saved()).reviewOnly, true)
  await click('Close')
  await page.reload()
  await text('6 flicks')
}
