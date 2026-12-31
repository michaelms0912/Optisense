import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { serve } from './serve.mjs'
import { flick, session } from './helpers.ts'
import { fingerprint } from '../src/data.ts'

const site = await serve(process.env.OPTISENSE_WEB_DIR || 'dist-web')
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
})
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 880 }, reducedMotion: 'reduce' })
  page.setDefaultTimeout(20000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const button = (name) => page.getByRole('button', { name, exact: true })
  const panel = page.locator('.highlightReel')
  const theme = panel.getByRole('combobox', { name: 'Highlights', exact: true })
  const speed = panel.getByRole('combobox', { name: 'Reel speed', exact: true })
  const download = button('Download highlight reel')
  async function library() {
    await button('Replays').click()
    await button('Library').click()
    await panel.locator('summary').click()
    await theme.waitFor()
  }
  async function save(name, frames) {
    const [result] = await Promise.all([page.waitForEvent('download'), download.click()])
    assert.equal(result.suggestedFilename(), name)
    const contents = JSON.parse(
      execFileSync(
        'ffprobe',
        [
          '-v',
          'error',
          '-count_frames',
          '-show_entries',
          'stream=codec_name,codec_type,nb_read_frames:format=duration',
          '-of',
          'json',
          await result.path(),
        ],
        { encoding: 'utf8' },
      ),
    )
    assert.equal(contents.streams.length, 1)
    const [video] = contents.streams
    assert.equal(video.codec_type, 'video')
    assert.equal(video.codec_name, 'vp8')
    assert.equal(Number(video.nb_read_frames), frames)
    assert.ok(Math.abs(Number(contents.format.duration) - frames / 30) < 0.002)
  }

  await page.goto(site.url)
  await button('Try a sample recording').click()
  await library()
  await theme.selectOption('over')
  await panel.getByText(/No matching flicks/).waitFor()
  await theme.selectOption('spray')
  await panel.getByText('Aim dropped · Estimated shots', { exact: true }).waitFor()
  const choice = panel.getByRole('checkbox')
  await choice.uncheck()
  assert.ok(await download.isDisabled())
  await choice.check()
  await speed.selectOption('0.25')
  await download.click()
  await button('Cancel export').click()
  await panel.getByText('Export canceled.').waitFor()
  await speed.selectOption('0.5')
  await save('Optisense-spray-reel.webm', 72)
  await button('Close sample').click()

  // Restore two different video sources, then exercise the original-file checks
  // and one continuous encoder timeline across the source switch.
  async function capture(n, path, time, sensitivity) {
    const name = path.split('/').at(-1)
    const file = new File([await readFile(path)], name)
    return session(n, {
      name,
      id: await fingerprint(file),
      sensitivity,
      duration: 10,
      events: [flick(time)],
    })
  }
  const sessions = await Promise.all([
    capture(1, 'tests/drill.mp4', 2, 0.32),
    capture(2, 'src/sample.mp4', 5, 0.35),
  ])
  await page.locator('[data-restore]').setInputFiles({
    name: 'sessions.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ app: 'optisense', version: 1, sessions })),
  })
  await library()
  await panel.getByRole('combobox', { name: 'Source', exact: true }).selectOption(sessions[0].id)
  assert.equal(await panel.getByRole('checkbox').count(), 1)
  await theme.selectOption('pair')
  await panel.getByText(/Before · 0.320/).waitFor()
  assert.ok(await download.isDisabled())
  const original = panel.getByLabel('Choose original drill.mp4')
  await original.setInputFiles('src/sample.mp4')
  await panel.getByText(/does not match/).waitFor()
  await original.setInputFiles('tests/drill.mp4')
  await panel.getByLabel('Choose original sample.mp4').setInputFiles('src/sample.mp4')
  await panel.locator('.reconnect').first().waitFor({ state: 'detached' })
  for (const width of [320, 390, 768, 1366]) {
    await page.setViewportSize({ width, height: 880 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
    assert.ok(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    if (process.env.SCREENSHOTS && (width === 390 || width === 1366))
      await panel.screenshot({ path: process.env.SCREENSHOTS + '/reel-' + width + '.png' })
  }
  await speed.selectOption('1')
  await save('Optisense-pair-reel.webm', 64)
  assert.deepEqual(errors, [])
  console.log(
    '  Sample spray and two-source reels, cancellation, reattachment and silent WebM timing passed.',
  )
} finally {
  await browser.close()
  site.close()
}
