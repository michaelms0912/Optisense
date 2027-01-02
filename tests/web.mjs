import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { serve } from './serve.mjs'
import { checkMatchSample } from './sample.mjs'

// Features added with the website, checked as a guest on the built site.
const scratch = mkdtempSync(join(tmpdir(), 'optisense-web-'))
const clip = join(scratch, 'range.mp4')
const mirrored = join(scratch, 'mirrored.mp4')
const bad = join(scratch, 'bad.mp4')
const site = await serve(process.env.OPTISENSE_WEB_DIR || 'dist-web')
let browser, page
try {
  execFileSync('python3', ['tests/fixture.py', clip])
  execFileSync('ffmpeg', ['-loglevel', 'error', '-i', clip, '-vf', 'hflip', '-c:v', 'libx264', mirrored])
  writeFileSync(bad, 'not a video')
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium' })
  const context = await browser.newContext({ viewport: { width: 1440, height: 940 } })
  page = await context.newPage()
  page.setDefaultTimeout(35000)
  const problems = []
  page.on('pageerror', (e) => problems.push(e.message))
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()))
  page.on('request', (req) => {
    if (!req.url().startsWith(site.url) && !/^(data|blob):/.test(req.url()))
      problems.push('External request: ' + req.url())
  })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => button(name).click()
  const text = (value) => page.getByText(value).first().waitFor()
  const files = page.locator('input[type=file]:not([data-restore])')
  const restore = page.locator('[data-restore]')
  const flicks = page.locator('.flicklist button')
  const heading = (name) => page.getByRole('heading', { name, exact: true }).waitFor()
  const screenshot = async (name) => {
    if (!process.env.SCREENSHOTS) return
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: join(process.env.SCREENSHOTS, name + '.png'), fullPage: true })
  }
  const step = (name) => console.log('  ' + name)

  await page.goto(site.url)
  await button('Try a sample recording').waitFor()
  assert.equal(await button('Sign in').count(), 0, 'Accounts must stay hidden without a configuration')
  await page.locator('.mouseSetup img').evaluate((img) => img.decode())
  await screenshot('home')
  const scale = page.locator('.measure')
  assert.match(await scale.innerText(), /256\s*eDPI/)
  assert.match(await scale.innerText(), /DPI × sensitivity.*Show mouse travel/)
  await scale.locator('.measureHint').click()
  assert.match(await scale.innerText(), /51\.03\s*cm\/360°/)
  assert.match(await scale.innerText(), /Distance for a full turn.*Show eDPI/)
  await scale.press('Space')
  assert.match(await scale.innerText(), /256\s*eDPI/)
  await scale.press('Enter')
  assert.match(await scale.innerText(), /51\.03\s*cm\/360°/)
  await scale.press('Enter')
  assert.match(await scale.innerText(), /256\s*eDPI/)
  await click('Scroll to Why Optisense')
  await page.locator('.siteNav [aria-current="location"]').filter({ hasText: 'Why Optisense' }).waitFor()
  const story = page.locator('#why')
  await story.getByRole('button', { name: 'Start comparison' }).waitFor()
  assert.equal(await story.locator('video').count(), 0)
  assert.equal(await story.locator('.cueList button:enabled').count(), 0)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await click('Why Optisense')
  assert.equal(await page.evaluate(() => document.activeElement.id), 'why')
  assert.equal(await story.locator('video').count(), 0)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await click('Guide')
  await page.getByRole('tab', { name: 'Replay controls' }).click()
  await text('Check a landing in slow motion')
  await page.keyboard.press('Escape')
  for (const width of [320, 390, 768, 1024]) {
    await page.setViewportSize({ width, height: 844 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
    assert.ok(
      await story.evaluate((section) => {
        const visual = section.querySelector('figure').getBoundingClientRect()
        const caption = section.querySelector('.footageIntro').getBoundingClientRect()
        return (
          caption.right <= visual.left || caption.bottom <= visual.top || visual.bottom <= caption.top
        )
      }),
      'The sample must leave space for the explanation at ' + width,
    )
    if (width === 390) {
      await screenshot('mobile-home')
      await click('Guide')
      await page.getByLabel('Guide topic', { exact: true }).selectOption({ label: 'Aim metrics' })
      await text('What the numbers measure')
      await click('Close')
    }
  }
  await page.setViewportSize({ width: 1440, height: 940 })
  step('homepage, click-to-start match comparison and guide')
  await checkMatchSample(page, screenshot)
  step('match sample, indexed head markers and history isolation')

  // Detection preview
  const [picker] = await Promise.all([page.waitForEvent('filechooser'), click('Analyze recording')])
  await picker.setFiles(clip)
  await text(/Found red outlines in \d+ of \d+ frames/)
  assert.ok((await page.locator('.found').count()) >= 1)
  // The ring must sit on the head that the fixture draws at this height.
  const ring = await page.locator('.found').first().boundingBox()
  const frame = await page.locator('.previewFrame').boundingBox()
  assert.ok(Math.abs((ring.y + ring.height / 2 - frame.y) / frame.height - 0.5) < 0.02)
  await screenshot('preview')
  await page.locator('[name=color]').selectOption('purple')
  await text(/No purple outlines/)
  await click('Use red')
  assert.equal(await page.locator('[name=color]').inputValue(), 'red')
  await text(/Found red outlines/)
  // Cover the whole frame, then uncover it.
  await page.mouse.move(frame.x + 2, frame.y + 2)
  await page.mouse.down()
  await page.mouse.move(frame.x + frame.width / 2, frame.y + frame.height / 2, { steps: 4 })
  await page.mouse.move(frame.x + frame.width - 2, frame.y + frame.height - 2, { steps: 4 })
  await page.mouse.up()
  await text(/No red outlines/)
  assert.equal(await page.locator('.area').count(), 1)
  await screenshot('ignored')
  await click('Remove ignored area 1')
  await text(/Found red outlines/)
  // A corner area is saved with the session without touching the results.
  await click('Add area')
  await page.locator('.area').focus()
  const before = await page.locator('.area').boundingBox()
  await page.keyboard.press('ArrowRight')
  assert.ok((await page.locator('.area').boundingBox()).x > before.x)
  await text(/Found red outlines/)
  const preview = page.getByRole('slider', { name: 'Check outline at time' })
  const sample = Number(await preview.inputValue())
  await click('Next preview frame')
  await page.locator('.previewSeek button:enabled').first().waitFor()
  assert.ok(Math.abs(Number(await preview.inputValue()) - sample - 1 / 60) < 0.002)
  await click('Previous preview frame')
  await page.locator('.previewSeek button:enabled').first().waitFor()
  assert.equal(Number(await preview.inputValue()), sample)
  await preview.press('End')
  await page
    .locator('.previewReadout')
    .getByText(/No red head detected/)
    .waitFor()
  await preview.press('Home')
  await page
    .locator('.previewReadout')
    .getByText(/possible red head/)
    .waitFor()
  assert.equal(Number(await preview.inputValue()), 0)
  step('preview and ignored areas')

  // Import queue
  await page.getByRole('radio', { name: '7 out of 10', exact: true }).check()
  await files.setInputFiles([clip, bad, mirrored])
  const rating = (name) => page.getByLabel('Warm-up for ' + name, { exact: true })
  assert.equal(await rating('range.mp4').inputValue(), '')
  await rating('range.mp4').selectOption('1')
  await rating('mirrored.mp4').selectOption('10')
  await click('Remove bad.mp4')
  assert.equal(await rating('mirrored.mp4').inputValue(), '10')
  await click('Remove range.mp4')
  assert.equal(await page.getByRole('radio', { name: '10 out of 10' }).isChecked(), true)
  await files.setInputFiles([clip, bad, mirrored])
  await rating('range.mp4').selectOption('1')
  await rating('mirrored.mp4').selectOption('10')
  // Eco paces itself to leave room for a game, which only slows this check down.
  await page.locator('[name=quality]').selectOption('balanced')
  await click('Analyze 3 recordings')
  await text('2 of 3 recordings saved.')
  await screenshot('queue')
  await click('View results')
  await text('6 flicks')
  await text('Warm-up 1/10')
  await page.locator('.distribution[data-entered="true"]').waitFor()
  const path = page.locator('.heat .flickPath')
  // A horizontal trace has a zero-height geometric bounding box even when
  // stroked. Check the rendered path length and endpoint against the ring.
  await path.waitFor({ state: 'attached' })
  assert.ok(
    await path.evaluate((el) => {
      const length = el.getTotalLength()
      const endpoint = el.getPointAtLength(length)
      const marker = el.parentElement.querySelector('circle[r="7.5"]')
      return (
        length > 0 &&
        getComputedStyle(el).stroke !== 'none' &&
        Math.hypot(endpoint.x - marker.cx.baseVal.value, endpoint.y - marker.cy.baseVal.value) < 0.01
      )
    }),
  )
  const firstPath = await path.getAttribute('d')
  await click('Previous flick')
  assert.equal(await page.locator('.flickPager span').innerText(), '6 / 6')
  await click('Next flick')
  assert.equal(await page.locator('.flickPager span').innerText(), '1 / 6')
  assert.equal(await path.getAttribute('d'), firstPath)
  const direction = page.getByLabel('Flick direction', { exact: true })
  await direction.selectOption('Upward flicks')
  await page.getByText('No matching flicks').waitFor()
  await click('Clear filters')
  await page.locator('.heat .legend').getByRole('button', { name: 'Accurate', exact: true }).click()
  assert.equal(await page.locator('.heat .point').count(), 2)
  await page.locator('.heat .legend').getByRole('button', { name: 'Accurate', exact: true }).click()
  assert.equal(await page.locator('.heat .point').count(), 6)
  await page.locator('.sessionDetails summary').click()
  // Jumping to the bottom can skip an entire row on longer dashboards.
  for (const section of ['trend', 'distances']) {
    await page.locator('.' + section).scrollIntoViewIfNeeded()
    await page.locator('.' + section + '[data-entered="true"]').waitFor()
  }
  assert.equal(
    await page.locator('.trend').evaluate((el) => getComputedStyle(el).animationName),
    'arrive',
  )
  await click('History')
  await text('2 sessions')
  const recording = (name) => page.locator('tbody tr').filter({ has: button(name) })
  await recording('mirrored.mp4').getByText('10/10', { exact: true }).waitFor()
  await click('Edit range.mp4')
  await click('Clear warm-up rating')
  await click('Save changes')
  await heading('Session overview')
  assert.equal(
    await page
      .locator('.meta')
      .getByText(/Warm-up/)
      .count(),
    0,
  )
  await click('History')
  await click('Edit range.mp4')
  await page.getByRole('radio', { name: '8 out of 10', exact: true }).check()
  await click('Save changes')
  await text('Warm-up 8/10')
  await page.reload()
  await button('Try a sample recording').waitFor()
  await click('Dashboard')
  await heading('Session overview')
  await click('Progress')
  const groups = page.getByRole('region', { name: 'Accuracy by warm-up rating' })
  await groups.getByText('8/10', { exact: true }).waitFor()
  await groups.getByText('10/10', { exact: true }).waitFor()
  assert.equal(await groups.locator('.distance').count(), 2)
  await screenshot('warm-up')
  await click('Optisense')
  await click('Dashboard')
  await click('History')
  step('returning to the homepage and reopening saved warm-up ratings')
  await click('Analyze recording')
  await files.setInputFiles([clip, mirrored])
  await click('Analyze 2 recordings')
  await text('0 of 2 recordings saved.')
  assert.equal(await page.getByText('Already in History').count(), 2)
  await page.getByRole('dialog').locator('.report .btn').click()
  step('import queue')

  // Replays: shortcuts
  await button('range.mp4').click()
  await page.locator('.sessionDetails summary').click()
  await text('Accuracy by distance')
  await screenshot('overview-new')
  const navigation = page.getByRole('navigation', { name: 'Dashboard' })
  assert.equal(await navigation.getByRole('button').count(), 6)
  assert.equal(await button('Duels').count(), 0)
  await click('Replays')
  await page.getByRole('group', { name: 'Replay views' }).waitFor()
  assert.equal(await button('Flicks').getAttribute('aria-pressed'), 'true')
  // Reloading to check warm-up persistence dropped the in-memory recording.
  await files.setInputFiles(clip)
  await page.locator('.marker').waitFor()
  const time = () => page.locator('video').evaluate((v) => v.currentTime)
  const settled = () => page.waitForFunction(() => !document.querySelector('video').seeking)
  await page.waitForFunction(() => document.querySelector('video').currentTime > 0.3)
  await settled()
  const landing = await time()
  await page.keyboard.press('ArrowLeft')
  await page.waitForFunction((t) => document.querySelector('video').currentTime < t - 0.005, landing)
  await page.keyboard.press('l')
  await page.waitForFunction((t) => {
    const video = document.querySelector('video')
    return !video.seeking && Math.abs(video.currentTime - t) < 0.002
  }, landing)
  await page.keyboard.press(' ')
  // play() clears paused before Chromium has decoded a frame. Check that
  // playback actually advanced from the beginning before pausing again.
  await page.waitForFunction((t) => {
    const video = document.querySelector('video')
    return !video.paused && !video.seeking && video.currentTime > 0.02 && video.currentTime < t
  }, landing)
  await page.keyboard.press(' ')
  await page.waitForFunction(() => document.querySelector('video').paused)
  const chosen = () => flicks.evaluateAll((all) => all.findIndex((b) => b.classList.contains('chosen')))
  await page.keyboard.press('n')
  assert.equal(await chosen(), 1)
  await page.keyboard.press('p')
  assert.equal(await chosen(), 0)
  await page.keyboard.press('x')
  await text('5 flicks')
  await page.keyboard.press('x')
  await text('6 flicks')
  step('keyboard shortcuts')

  // Replays: move a ring. The first flick overshoots; put the head on the crosshair.
  const label = (i) => flicks.nth(i).locator('span').textContent()
  assert.equal(await label(0), 'Overflick')
  await settled()
  await click('Move ring')
  const hand = page.locator('.marker.hand')
  await hand.waitFor()
  await screenshot('move-ring')
  const screen = await page.locator('.screen').boundingBox()
  const bar = await page.locator('.topbar').boundingBox()
  assert.ok(screen.y >= bar.y + bar.height, 'Move ring keeps the whole video below navigation')
  await page.mouse.click(screen.x + screen.width / 2, screen.y + screen.height / 2)
  await hand.focus()
  await page.keyboard.press('ArrowRight')
  await click('Save position')
  assert.equal(await label(0), 'Accurate')
  // Dashboard opens the newest recording, so go back to the one being edited.
  const reopen = async () => {
    await page.reload()
    await click('Dashboard')
    await click('History')
    await click('range.mp4')
  }
  await reopen()
  await click('Replays')
  assert.equal(await label(0), 'Accurate', 'A manual fix must survive a reload')
  await click('Undo manual fix')
  assert.equal(await label(0), 'Overflick')
  await page.getByLabel('Flick outcome').selectOption('Underflick')
  assert.equal(await label(0), 'Underflick')
  await click('Undo manual fix')
  // Two changes before the first one reaches storage must both count.
  await page.evaluate(() => {
    const press = (key) =>
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
    press('x')
    setTimeout(() => (press('n'), setTimeout(() => press('x'))))
  })
  await text('4 flicks')
  await reopen()
  await text('4 flicks')
  await click('Replays')
  for (const i of [0, 1]) {
    await flicks.nth(i).click()
    await click('Restore flick')
  }
  await text('6 flicks')
  await flicks.nth(0).click()
  step('moving a ring and changing an outcome')

  // Replays: add a missed flick between two detected ones
  await files.setInputFiles(clip)
  await page.locator('.marker').waitFor()
  await click('Add a missed flick')
  await hand.waitFor()
  const slider = page.getByLabel('Seek replay')
  const seek = async (t) => {
    await slider.evaluate((el, value) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value)
      el.dispatchEvent(new Event('input', { bubbles: true }))
    }, String(t))
    await page.waitForFunction((t) => {
      const v = document.querySelector('video')
      return !v.seeking && Math.abs(v.currentTime - t) < 0.03
    }, t)
    await page.waitForTimeout(80)
  }
  const place = async (x) => {
    const box = await page.locator('.screen').boundingBox()
    await page.mouse.click(box.x + box.width * x, box.y + box.height / 2)
  }
  await seek(2.3)
  await place(0.7)
  await click('Set start')
  await text(/Step 2 of 2/)
  await screenshot('add-flick')
  await click('Add flick')
  await text('The landing must come after the start.')
  await seek(3.1)
  await click('Add flick')
  await text(/already a flick at this moment/)
  await seek(2.5)
  await place(0.5)
  await click('Add flick')
  await text('7 flicks')
  await text('Added by hand')
  await click('Remove flick')
  await text('6 flicks')
  assert.equal(await flicks.count(), 6)
  step('adding and removing a flick')

  // Duels: the second flick has a visible reaction start and a known head height.
  await click('Duels')
  const timeline = page.getByRole('slider', { name: 'Seek recording' })
  const player = page.locator('.duelPlayer .screen[tabindex="0"]')
  const rows = page.locator('.duelList button')
  const stats = (name) => page.locator('.duelStats tbody tr', { hasText: name }).locator('td')
  const atIndexedFrame = async () => {
    const stamp = await page.locator('.duelList [aria-current="true"] .duelTime').textContent()
    await page.waitForFunction(
      (t) => document.querySelector('.duelPlayer .screen[tabindex="0"] .stamp')?.textContent === t,
      stamp,
    )
  }
  await rows.filter({ hasText: 'Flick' }).nth(1).click()
  await atIndexedFrame()
  await page.getByLabel('Engagement', { exact: true }).selectOption('Hold')
  await page.getByLabel('Terrain', { exact: true }).selectOption('Stairs')
  await text('Hold · Stairs')
  const [count, median, p90] = await stats('Hold').allTextContents()
  assert.equal(count, '1')
  assert.match(median, /^\d+ ms$/)
  assert.equal(p90, median)
  const firstBullet = Number(await timeline.inputValue())
  await player.click()
  await text('Manual ring')
  await click('Mark first bullet')
  assert.equal(await stats('First bullet').first().textContent(), '1 / 1')
  await click('Add shot')
  await text(/That frame already has a shot/)
  await click('Next frame')
  await player.waitFor()
  const followUp = Number(await timeline.inputValue())
  assert.ok(Math.abs(followUp - firstBullet - 1 / 60) < 0.002)
  await player.click({ position: { x: 30, y: 30 } })
  await page.getByLabel('Follow-up type').selectOption('Transfer')
  await click('Add shot')
  assert.equal(await stats('Transfer').first().textContent(), '0 / 1')
  await click('Mark kill')
  await text(/17 ms TTK/)
  await screenshot('duels')
  await click('Previous frame')
  await player.waitFor()
  assert.equal(Number(await timeline.inputValue()), firstBullet)
  await click('Fast kills 1')
  await atIndexedFrame()
  assert.equal(await rows.count(), 1)
  assert.equal(Number(await timeline.inputValue()), followUp)
  await page
    .locator('.duelPins')
    .getByRole('button', { name: /^First bullet/ })
    .click()
  await text('Manual ring')
  assert.equal(Number(await timeline.inputValue()), firstBullet)
  await page.locator('.duelFilters button').filter({ hasText: 'All' }).click()
  await atIndexedFrame()
  await click('Mark whiff')
  await click('Whiffs 1')
  assert.equal(await rows.count(), 1)
  await click('Remove result')
  await text('No whiffs in this clip.')
  await click('Mark whiff')
  await page.getByLabel('Filter terrain').selectOption('Stairs')
  const heat = page.locator('.duelHeat button:enabled')
  assert.equal(await heat.count(), 1)
  await heat.click()
  await player.waitFor()
  assert.ok(Number(await timeline.inputValue()) < firstBullet)
  await heading('Duel 2')
  step('duel tagging, manual shots, timestamp jumps and heatmap')

  // Excluding a flick hides its marks from all breakdowns. Restoring needs no video.
  await reopen()
  await click('Replays')
  await flicks.nth(1).click()
  await click('Exclude flick')
  await click('Duels')
  await button('Fast kills 0').waitFor()
  assert.equal(await stats('First bullet').first().textContent(), '0 / 0')
  await click('Replays')
  await flicks.nth(1).click()
  await click('Restore flick')
  await click('Duels')
  await click('Fast kills 1')
  await text('Hold · Stairs')
  await button('Whiffs 1').waitFor()
  assert.equal(await stats('First bullet').first().textContent(), '1 / 1')
  assert.equal(await stats('Transfer').first().textContent(), '0 / 1')
  await files.setInputFiles(mirrored)
  await text('That file does not match this session.')
  await files.setInputFiles(clip)
  await atIndexedFrame()
  assert.equal(Number(await timeline.inputValue()), followUp)
  step('duel persistence, exclusion and reattaching the recording')

  // Backup and CSV
  await click('History')
  const save = async (name) => {
    const [file] = await Promise.all([page.waitForEvent('download'), click(name)])
    return { name: file.suggestedFilename(), path: await file.path() }
  }
  const backup = await save('Back up')
  assert.match(backup.name, /^optisense-backup-\d{4}-\d\d-\d\d\.json$/)
  const data = JSON.parse(readFileSync(backup.path, 'utf8'))
  assert.equal(data.sessions.length, 2)
  const savedDuels = data.sessions.find((s) => s.name === 'range.mp4').events.map((e) => e.duel)
  assert.equal(savedDuels[0].end.kind, 'Whiff')
  assert.equal(savedDuels[1].end.kind, 'Kill')
  assert.equal(savedDuels[1].shots[1].kind, 'Transfer')
  assert.ok(savedDuels[1].shots.every((shot) => shot.head))
  assert.equal(data.sessions.find((s) => s.name === 'range.mp4').warmup, 8)
  assert.equal(data.sessions.find((s) => s.name === 'mirrored.mp4').warmup, 10)
  assert.ok(!('warmup' in data.settings))
  // A facecam stays in the same place, so the area carries over to the next files.
  assert.equal(data.sessions[0].ignore.length, 1)
  const csv = readFileSync((await save('Export CSV')).path, 'utf8')
  assert.equal(csv.trimEnd().split('\r\n').length, 13)
  await restore.setInputFiles(backup.path)
  await text('Everything in this backup is already here.')
  await restore.setInputFiles(bad)
  await text('This file is not an Optisense backup.')

  // A longer history, restored from a file, for Progress
  const day = 86400000
  const [a, b] = data.sessions
  const flicksOf = (n, misses) =>
    Array.from({ length: n }, (_, i) => ({
      ...a.events[2],
      time: 1 + i,
      trace: undefined,
      outcome: i < misses ? 'over' : 'accurate',
      direction: i % 2 ? 'left' : 'right',
      smoothness: 70 + ((i * 7 + misses) % 20),
    }))
  const now = Date.now()
  data.sessions = Array.from({ length: 12 }, (_, i) => ({
    ...b,
    id: `${5000 + i}-${String(i).padStart(64, '0')}`,
    name: `Session ${i + 1} with a fairly long recording name.mp4`,
    date: now - (12 - i) * day,
    recorded: now - (12 - i) * day,
    sensitivity: i % 3 ? 0.32 : 0.296,
    mode: i % 4 ? 'Deathmatch' : 'Competitive',
    events: flicksOf(i === 5 ? 6 : 30, i === 5 ? 1 : 18 - i),
  }))
  const longer = join(scratch, 'longer.json')
  writeFileSync(longer, JSON.stringify(data))
  await restore.setInputFiles(longer)
  await text('Backup restored: 12 added.')
  await screenshot('history-new')
  await click('Dismiss')
  step('backup, CSV and restore')

  // Progress
  await click('Progress')
  await heading('Progress')
  assert.equal(await page.locator('.dot').count(), 14 * 3)
  const graph = page.locator('.graph.sessions')
  const box = await graph.boundingBox()
  await page.mouse.move(box.x + box.width * 0.4, box.y + box.height / 2)
  await page.locator('.sessionTip').waitFor()
  await screenshot('progress')
  await page.getByLabel('Mode', { exact: true }).selectOption('Competitive')
  assert.equal(await page.locator('.dot').count(), 3 * 3)
  await page.getByLabel('Mode', { exact: true }).selectOption('All modes')
  await graph.focus()
  await page.keyboard.press('ArrowRight')
  await page.locator('.sessionTip').getByText('Session 1 with').waitFor()
  await page.keyboard.press('Enter')
  await heading('Session overview')
  await text('30 flicks')
  step('progress')

  // Guided test
  await page.locator('.switch summary').click()
  await page.locator('.switch button', { hasText: 'Session 12' }).click()
  await click('Optimizer')
  await page.locator('[name=second]').fill('0.32')
  await click('Start test')
  await text('Choose a setting that differs from your current one.')
  await page.locator('[name=second]').fill('0.296')
  await click('Start test')
  await text('Run 2 of 4')
  await screenshot('guided')
  await page.reload()
  await click('Dashboard')
  await click('Optimizer')
  await button('Analyze run 2').click()
  await text('Guided test, run 2 of 4: play at 0.296.')
  assert.equal(await page.locator('[name=sensitivity]').inputValue(), '0.296')
  await text(/236\.8 eDPI/)
  await click('Close')
  await click('End test')
  await button('Start test').waitFor()
  step('guided test')

  // Every page must fit a phone without sideways scrolling.
  await page.setViewportSize({ width: 375, height: 812 })
  // Returning via the public link starts on the homepage, even with saved recordings.
  await page.goto(site.url)
  await button('Try a sample recording').waitFor()
  await page.evaluate(() => document.fonts.ready)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375)
  await click('Dashboard')
  await heading('Session overview')
  await text('6 flicks')
  for (const name of ['Overview', 'Replays', 'Duels', 'Progress', 'Optimizer', 'History']) {
    await click(name)
    await page.waitForTimeout(100)
    await button('Settings').waitFor()
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    assert.ok(wide <= 0, `${name} is ${wide}px too wide on a phone`)
    await screenshot('phone-' + name.toLowerCase())
  }
  await page.setViewportSize({ width: 1440, height: 940 })
  step('phone layout')

  // Offline after the first visit, including the sample
  await page.evaluate(() => navigator.serviceWorker.ready)
  await page.reload()
  await page.waitForFunction(() => navigator.serviceWorker.controller)
  site.close()
  await context.setOffline(true)
  await page.reload()
  await click('Dashboard')
  await heading('Session overview')
  await text('6 flicks')
  await click('Analyze recording')
  await files.setInputFiles(clip)
  await button('Open saved results').waitFor()
  assert.equal(await button('Start analysis').count(), 0)
  // The saved clip skips decoding. A different recording must preview
  // from the locally cached decoder even without a network connection.
  await files.setInputFiles('tests/drill.mp4')
  await text(/Found red outlines/)
  await click('Close')
  const other = await context.newPage()
  await other.goto(site.url)
  await other.getByRole('button', { name: 'Try a sample recording' }).waitFor()
  await other.getByRole('button', { name: 'Dashboard', exact: true }).click()
  await other.getByRole('heading', { name: 'Session overview' }).waitFor()
  step('offline')

  assert.deepEqual(problems, [])
  console.log('Website checks passed.')
} catch (error) {
  if (process.env.SCREENSHOTS)
    await page?.screenshot({ path: join(process.env.SCREENSHOTS, 'failure.png') }).catch(() => {})
  throw error
} finally {
  await browser?.close()
  site.close()
  rmSync(scratch, { recursive: true, force: true })
}
