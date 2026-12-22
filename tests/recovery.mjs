import assert from 'node:assert/strict'

// Hold a file check until the user has moved on to a different job.
async function holdFingerprint(page) {
  await page.evaluate(() => {
    const original = SubtleCrypto.prototype.digest
    SubtleCrypto.prototype.digest = async function (...args) {
      SubtleCrypto.prototype.digest = original
      const digest = await original.apply(this, args)
      await new Promise((resume) => {
        window.releaseCheck = resume
      })
      return digest
    }
  })
  return async () => {
    await page.waitForFunction(() => !!window.releaseCheck)
    await page.evaluate(() => {
      window.releaseCheck()
      delete window.releaseCheck
    })
  }
}

export async function checkRecovery(page, clip, shifted) {
  const click = (name) => page.getByRole('button', { name, exact: true }).click()
  const input = page.getByLabel('Recording', { exact: true })
  const text = (value) => page.getByText(value, { exact: true }).first().waitFor()
  await page.evaluate(() =>
    localStorage.setItem('settings', JSON.stringify({ dpi: 1350, sensitivity: null })),
  )
  await page.reload()
  await text('Start analysis')
  assert.equal(await page.locator('[name=sensitivity]').inputValue(), '0.320')
  await page.locator('[name=dpi]').fill('1350')
  await page.locator('[name=quality]').selectOption('balanced')

  const resume = await holdFingerprint(page)
  await input.setInputFiles([clip, shifted])
  await click('Analyze 2 recordings')
  await page.getByText(/Checking recording…/).waitFor()
  await click('Skip this one')
  await page.getByText(/2 of 2 · shifted.mp4/).waitFor()
  await click('Stop')
  await text('Skipped')
  await text('Not analyzed')
  await resume()
  await click('Close')
  assert.equal(await page.locator('[name=dpi]').inputValue(), '1350')
  assert.equal(await page.locator('[name=quality]').inputValue(), 'balanced')

  const release = await holdFingerprint(page)
  await input.setInputFiles(clip)
  await click('Start analysis')
  await page.getByText(/Checking recording…/).waitFor()
  await click('Cancel')
  await text('Start analysis')

  // Fail the next save and let the database recover. A late return from
  // cancellation should have no effect on the next job.
  await page.evaluate(() => {
    const original = IDBDatabase.prototype.transaction
    IDBDatabase.prototype.transaction = () => {
      IDBDatabase.prototype.transaction = original
      throw new DOMException('Database closed', 'InvalidStateError')
    }
  })
  await click('Start analysis')
  await release()
  await text('Local storage unavailable. This analysis is temporary.')
  await text('6 flicks')
  await click('Replays')
  await page.locator('.marker').waitFor()

  // A stale tab must not overwrite a session saved after it was opened.
  const other = await page.context().newPage()
  try {
    await other.goto(page.url())
    await other.getByText('Start analysis').waitFor()
    await click('Analyze recording')
    await input.setInputFiles(shifted)
    await click('Start analysis')
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    await text('6 flicks')
    await click('History')
    await text('2 sessions')
    const temporary = page.locator('tbody tr').filter({ hasText: 'Temporary' })
    assert.match(await temporary.innerText(), /range\.mp4/)

    await other.getByLabel('Recording', { exact: true }).setInputFiles(shifted)
    await other.locator('[name=dpi]').fill('1000')
    await other.getByRole('button', { name: 'Start analysis' }).click()
    await other.getByText(/already saved/).waitFor()
    await page.evaluate(() => {
      IDBObjectStore.prototype.delete = () => {
        throw new Error('Temporary clips have no stored row')
      }
    })
    await click('Delete range.mp4')
    await click('Delete analysis')
    await text('1 session')
    await page.reload()
    await text('1350 DPI')
    await click('History')
    await text('1 session')
  } finally {
    await other.close()
  }
}
