import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

// Run after the manual edits have been undone in checkPausedReplay.
export async function checkReplayStudio(page, scratch) {
  const button = (name) => page.getByRole('button', { name, exact: true })
  const marks = page.locator('.autoBookmarks button')
  assert.ok((await marks.count()) >= 3)
  await marks.nth(1).click()
  await page.locator('.aimTrail').waitFor()
  assert.equal(await marks.nth(1).getAttribute('aria-current'), 'true')
  assert.match(await page.locator('.certainty').innerText(), /\d+% estimated confidence/i)
  await page.keyboard.press('t')
  await page.locator('.aimTrail').waitFor({ state: 'detached' })
  await page.keyboard.press('t')
  await page.locator('.aimTrail').waitFor()
  await button('Enter fullscreen').click()
  await page.waitForFunction(() =>
    document.fullscreenElement?.contains(document.querySelector('.controls')),
  )
  const slider = page.getByLabel('Seek replay')
  const landing = await slider.inputValue()
  await button('Previous detected frame').click()
  await page.locator('.marker').waitFor()
  await page.keyboard.press('f')
  await page.waitForFunction(() => !document.fullscreenElement)
  assert.notEqual(await slider.inputValue(), landing)
  await marks.nth(1).click()
  await page.locator('.marker').waitFor()
  assert.equal(await slider.inputValue(), landing)

  await page.getByLabel('Replay speed').selectOption('1×')
  await button('Play highlights').click()
  await page.locator('.frameDetails [role=status]').filter({ hasText: '2 /' }).waitFor()
  await button('Play highlights').waitFor()
  assert.equal(await marks.last().getAttribute('aria-current'), 'true')
  await button('Download clip').click()
  await button('Cancel export').click()
  await page.getByText('Export canceled.').waitFor()

  // Read the actual replay windows, including the first cut clipped at zero.
  // At half speed each second on the slider produces 60 frames of 30 fps video.
  const frames = []
  for (const mark of await marks.all()) {
    await mark.click()
    frames.push(await slider.evaluate((s) => Math.round((s.max - s.min) * 60)))
  }
  await checkDownload('Download clip', /flick-[\d.]+\.webm$/, frames.at(-1))
  await checkDownload(
    'Download reel',
    /highlights\.webm$/,
    frames.reduce((a, b) => a + b),
  )

  async function checkDownload(name, pattern, count) {
    const pending = page.waitForEvent('download')
    await button(name).click()
    const download = await pending
    assert.match(download.suggestedFilename(), pattern)
    const file = join(scratch, download.suggestedFilename())
    await download.saveAs(file)
    checkVideo(file, count)
  }
}

function checkVideo(file, count) {
  const { streams, format } = JSON.parse(
    execFileSync(
      'ffprobe',
      [
        '-v',
        'error',
        '-count_frames',
        '-show_entries',
        'stream=codec_name,codec_type,nb_read_frames,avg_frame_rate:format=duration',
        '-of',
        'json',
        file,
      ],
      { encoding: 'utf8' },
    ),
  )
  assert.equal(streams.length, 1, 'Export should contain only the annotated video')
  assert.equal(streams[0].codec_type, 'video')
  assert.equal(streams[0].codec_name, 'vp8')
  assert.equal(streams[0].avg_frame_rate, '30/1')
  assert.equal(Number(streams[0].nb_read_frames), count)
  assert.ok(Math.abs(Number(format.duration) - count / 30) <= 0.001)
}
