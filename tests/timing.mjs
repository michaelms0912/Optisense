import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

export async function checkReplayTiming(browser, url, clip, scratch) {
  const shifted = join(scratch, 'shifted.mp4')
  const origin = 3.25
  execFileSync('ffmpeg', [
    '-loglevel',
    'error',
    '-i',
    clip,
    '-c',
    'copy',
    '-output_ts_offset',
    String(origin),
    '-y',
    shifted,
  ])
  const page = await browser.newPage()
  const click = (name) => page.getByRole('button', { name, exact: true }).click()
  const input = page.locator('input[type=file]:not([data-restore])')
  try {
    await page.goto(url)
    await input.setInputFiles(shifted)
    await page.locator('[name=quality]').selectOption('balanced')
    await click('Start analysis')
    await page.getByText('6 flicks', { exact: true }).waitFor()
    // Reload so playback depends on the saved origin rather than just the worker result.
    await page.reload()
    await click('Replays')
    await input.setInputFiles(shifted)

    async function checkLanding(seconds, x) {
      await page.locator('.marker').waitFor()
      const frame = await page.locator('video').evaluate((video) => {
        // Read the head strip from the decoded frame, independently of the overlay.
        const canvas = document.createElement('canvas')
        canvas.width = 640
        canvas.height = 360
        const ctx = canvas.getContext('2d')
        ctx.drawImage(video, 0, 0, 640, 360)
        const pixels = ctx.getImageData(0, 175, 640, 1).data
        const red = []
        for (let i = 0; i < 640; i++) if (pixels[4 * i] > 180 && pixels[4 * i + 1] < 100) red.push(i)
        return { time: video.currentTime, center: (red[0] + red.at(-1)) / 2 }
      })
      assert.ok(Math.abs(frame.time - origin - seconds) < 0.08, 'Wrong seek time ' + frame.time)
      assert.ok(Math.abs(frame.center - x) <= 2, 'Wrong displayed head at ' + frame.center)
    }
    await checkLanding(0.5, 306)
    await click('Play replay')
    // Frame callbacks should move the slider in clip time without jumping to the end.
    await page.waitForFunction((origin) => {
      const player = document.querySelector('video')
      const time = document.querySelector('[aria-label="Seek replay"]').valueAsNumber
      return (
        !player.paused && time > 0.1 && time < 0.4 && Math.abs(player.currentTime - origin - time) < 0.08
      )
    }, origin)
    await page.locator('.flicklist button').last().click()
    await page.waitForFunction(() => document.querySelector('video').currentTime > 7)
    await checkLanding(7, 320)
  } finally {
    await page.close()
  }
}
