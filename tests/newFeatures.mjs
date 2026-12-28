import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { serve } from './serve.mjs'

// Exercise the built guest website with distinct local recordings, including
// a second run with enough measured paths to qualify for personal bests.
const scratch = mkdtempSync(join(tmpdir(), 'optisense-features-'))
const first = join(scratch, 'first.mp4')
const second = join(scratch, 'Bind-Sova.mp4')
const site = await serve('dist-web')
let browser, page
try {
  execFileSync('python3', ['tests/fixture.py', first])
  execFileSync('ffmpeg', [
    '-loglevel',
    'error',
    '-stream_loop',
    '1',
    '-i',
    first,
    '-vf',
    'hflip',
    '-c:v',
    'libx264',
    '-threads',
    '2',
    '-preset',
    'veryfast',
    second,
  ])
  // Keep the report independent of a local week boundary during encoding.
  const recorded = new Date()
  for (const clip of [first, second]) utimesSync(clip, recorded, recorded)
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium' })
  page = await browser.newPage({ viewport: { width: 1440, height: 930 } })
  page.setDefaultTimeout(35000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  page.on('request', (r) => {
    if (!r.url().startsWith(site.url) && !/^(blob|data):/.test(r.url())) errors.push(r.url())
  })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => button(name).click()
  const label = (name) => page.getByLabel(name, { exact: true })
  const text = (value) => page.getByText(value, { exact: true }).first().waitFor()
  const layouts = async (selector = 'main') => {
    await page.evaluate(() => document.fonts.ready)
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 930 })
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth),
        width,
        'No page overflow',
      )
      const overflow = await page.locator(selector).evaluate((el) => el.scrollWidth - el.clientWidth)
      assert.ok(overflow <= 1, selector + ' overflows by ' + overflow + 'px at ' + width)
    }
  }

  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(site.url)

  // Check the actual photo, not just the theme variable or swatch. The two
  // LEDs are dimmer than the swatch, so compare their normalized RGB values.
  const mouse = page.locator('.mouseSetup img')
  await mouse.evaluate((img) => img.decode())
  const lightSamples = async () => {
    const png = await mouse.screenshot()
    return page.evaluate(async (encoded) => {
      const img = new Image()
      img.src = 'data:image/png;base64,' + encoded
      await img.decode()
      const canvas = document.createElement('canvas')
      const ctx = canvas.getContext('2d')
      canvas.width = 1000
      canvas.height = 400
      ctx.drawImage(img, 0, 0, 1000, 400)
      function brightest(x, y, height) {
        const column = ctx.getImageData(x, y, 1, height).data
        let best = [0, 0, 0]
        for (let i = 0; i < column.length; i += 4) {
          const pixel = Array.from(column.slice(i, i + 3))
          if (Math.max(...pixel) > Math.max(...best)) best = pixel
        }
        return best
      }
      return {
        wheel: brightest(223, 138, 47),
        strip: brightest(525, 294, 53),
        shell: brightest(508, 134, 1),
      }
    }, png.toString('base64'))
  }
  const { shell } = await lightSamples()
  for (const name of ['Ice', 'Gold', 'White', 'Lime', 'Peach']) {
    const choice = button(name + ' accent')
    await choice.click()
    assert.equal(await choice.getAttribute('aria-pressed'), 'true')
    const rgb = await choice
      .locator('i')
      .evaluate((el) => getComputedStyle(el).backgroundColor.match(/\d+/g).map(Number))
    const sample = await lightSamples()
    assert.deepEqual(sample.shell, shell, 'Changing the lights must leave the shell alone')
    for (const light of [sample.wheel, sample.strip]) {
      assert.ok(Math.max(...light) > 120)
      for (const i of [0, 1, 2])
        assert.ok(
          Math.abs(light[i] / Math.max(...light) - rgb[i] / Math.max(...rgb)) < 0.06,
          name + ' LED color',
        )
    }
  }
  await click('Tools')
  assert.equal(await button('Peach').getAttribute('aria-pressed'), 'true')
  await label('Starting sensitivity').fill('0.22')
  await label('New DPI').fill('1600')
  const output = page.locator('.converted output')
  assert.equal(await output.innerText(), '0.35')
  await click('Swap games')
  assert.equal(await output.innerText(), '0.22')
  await label('New DPI').fill('0')
  await page.getByText(/Enter whole DPI/).waitFor()
  await label('New DPI').fill('800')
  await click('Ice')
  assert.equal(
    await page.locator('.accentPreview .mouseLight').evaluate((el) => getComputedStyle(el).floodColor),
    'rgb(133, 218, 250)',
  )
  await label('Center dot').check()
  await label('Use in replays').check()
  await label('Line length').press('End')
  await layouts('dialog')
  await page.reload()
  assert.equal(await button('Ice accent').getAttribute('aria-pressed'), 'true')
  const ice = await lightSamples()
  assert.ok(ice.wheel[2] > ice.wheel[0] && ice.strip[2] > ice.strip[0])
  await click('Tools')
  assert.equal(await button('Ice').getAttribute('aria-pressed'), 'true')
  assert.equal(await label('Center dot').isChecked(), true)
  assert.equal(await label('Use in replays').isChecked(), true)
  assert.equal(await label('Line length').inputValue(), '16')
  await click('Close')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  console.log('  mouse lighting, converter, invalid input, persisted accent and crosshair')

  const details = {
    Map: 'Pearl',
    Agent: 'Jett',
    'Warm-up minutes': '12',
    'Minutes played before clip': '45',
  }
  const [picker] = await Promise.all([page.waitForEvent('filechooser'), click('Analyze recording')])
  await picker.setFiles(first)
  await page.locator('.clipDetails summary').click()
  for (const [field, value] of Object.entries(details)) await label(field).fill(value)
  await page.locator('[name=quality]').selectOption('balanced')
  await click('Start analysis')
  await text('6 flicks')
  await click('Analyze recording')
  await label('Recording').setInputFiles(second)
  await label('In-game sensitivity').fill('0.280')
  await click('Start analysis')
  await text('12 flicks')
  await click('History')
  await click('Edit first.mp4')
  await page.locator('.clipDetails summary').click()
  for (const [field, value] of Object.entries(details))
    assert.equal(await label(field).inputValue(), value)
  await click('Close')
  await click('Edit Bind-Sova.mp4')
  await page.locator('.clipDetails summary').click()
  assert.equal(await label('Map').inputValue(), 'Bind')
  assert.equal(await label('Agent').inputValue(), 'Sova')
  assert.equal(await label('Warm-up minutes').inputValue(), '')
  await click('Close')
  console.log('  per-clip details, filename identification and two scans')

  await click('Progress')
  await layouts()
  await page.locator('.recordLine').first().waitFor()
  const [file] = await Promise.all([page.waitForEvent('download'), click('Download report')])
  const report = readFileSync(await file.path(), 'utf8')
  assert.match(report, /Weekly report/)
  assert.match(report, /Bind-Sova\.mp4/)
  assert.match(report, /Included flicks\t18\t/)
  await page.locator('.recordLine').first().click()
  await text('12 flicks')
  console.log('  weekly report download and personal best link')

  await click('Library')
  const search = label('Search replay library')
  const rows = page.locator('.replayLibrary tbody tr')
  await search.fill('Pearl Jett 0.320')
  assert.equal(await rows.count(), 6)
  await search.fill('MissingMap')
  assert.equal(await rows.count(), 0)
  await search.fill('Bind Sova 0.280')
  assert.equal(await rows.count(), 12)
  await button('Compare').first().click()
  await click('Find similar at another sensitivity')
  await button('Play both').waitFor()
  await layouts()
  const videos = page.locator('.replayDuo video')
  const times = () => videos.evaluateAll((v) => v.map((player) => player.currentTime))
  const landings = await times()
  assert.equal(landings.length, 2)
  assert.ok(Math.abs(landings[0] - landings[1]) > 0.1, 'Compare clips with different landing times')
  await label('Comparison speed').selectOption('0.25')
  await click('Play both')
  await button('Pause both').waitFor()
  await page.waitForFunction(() =>
    [...document.querySelectorAll('.replayDuo video')].every(
      (v) => !v.paused && v.playbackRate === 0.25,
    ),
  )
  await click('Pause both')
  const paused = await times()
  assert.ok(paused[0] < landings[0])
  assert.ok(Math.abs(landings[0] - paused[0] - (landings[1] - paused[1])) < 0.08)
  await click('Landing')
  await button('Play both').waitFor()
  assert.ok((await times()).every((t, i) => Math.abs(t - landings[i]) < 0.002))
  console.log('  searchable library, matched sensitivities and synchronized slow motion')

  await click('Practice')
  await page.locator('.skillList button').filter({ hasText: 'Horizontal flicks' }).click()
  await layouts()
  const example = page.locator('.practiceExamples button').first()
  const stamp = await example.locator('b').innerText()
  await example.click()
  await page.locator('.replays .sightGraphic').waitFor()
  await page.locator('.certainty').waitFor()
  await page.locator('.marker').first().waitFor()
  const shown = await page.locator('.replays video').evaluate((v) => v.currentTime)
  const [min, sec] = stamp.split(':').map(Number)
  assert.ok(Math.abs(shown - min * 60 - sec) < 0.02)
  await label('Detection feedback').selectOption('ability')
  await text('Excluded from results')
  await text('11 flicks')
  await layouts()
  console.log('  drill example opens its replay, confidence, custom marker and feedback')

  const excluded = async () => {
    await click('Dashboard')
    await click('Library')
    await label('Review status').selectOption('excluded')
    await search.fill('ability')
  }
  await page.reload()
  await excluded()
  assert.equal(await rows.count(), 1)
  await rows.first().locator('button.link').click()
  assert.equal(await page.locator('.replays video').count(), 0)
  assert.equal(await label('Detection feedback').inputValue(), 'ability')
  await click('Restore flick')
  await text('12 flicks')
  assert.equal(await label('Detection feedback').inputValue(), '')
  await page.reload()
  await excluded()
  assert.equal(await rows.count(), 0)
  await search.fill('')
  assert.equal(await rows.count(), 0)
  await label('Review status').selectOption('included')
  assert.equal(await rows.count(), 18)
  assert.deepEqual(errors, [])
  console.log('  saved exclusion and restore without video after reload')
} catch (error) {
  if (page) console.error((await page.locator('body').innerText()).slice(-1700))
  throw error
} finally {
  await browser?.close()
  site.close()
  rmSync(scratch, { recursive: true, force: true })
}
