// Linux. Run after build:web. Restrict the whole browser with taskset when desired.
// taskset -c 0,1 node tools/profile-scan.mjs tests/drill.mp4 red eco
import { chromium } from 'playwright-core'
import { readFileSync } from 'node:fs'
import { serve } from '../tests/serve.mjs'

const [, , file = 'tests/drill.mp4', color = 'red', quality = 'eco'] = process.argv
const site = await serve(process.env.OPTISENSE_WEB_DIR || 'dist-web')
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
})
let timer
try {
  const cdp = await browser.newBrowserCDPSession()
  const { gpu } = await cdp.send('SystemInfo.getInfo')
  const page = await browser.newPage({ reducedMotion: 'reduce', viewport: { width: 1366, height: 768 } })
  page.setDefaultTimeout(600000)
  await page.goto(site.url)
  const processInfo = async () => (await cdp.send('SystemInfo.getProcessInfo')).processInfo
  // PSS divides shared pages among processes. Do not sum per-process RSS.
  function memory(processes) {
    let kib = 0
    for (const { id } of processes) {
      try {
        const stats = readFileSync('/proc/' + id + '/smaps_rollup', 'utf8')
        kib += Number(stats.match(/^Pss:\s+(\d+)/m)[1])
      } catch (error) {
        if (error.code !== 'ENOENT' && error.code !== 'ESRCH') throw error
      }
    }
    if (!kib) throw Error('Cannot inspect Chromium process memory')
    return Math.round(kib / 1024)
  }
  const snapshot = async () => ({ time: performance.now(), processes: await processInfo() })
  const report = (before, after) => {
    const seconds = (after.time - before.time) / 1000
    let cpu = 0,
      gpuProcessCpu = 0
    for (const p of after.processes) {
      const used = p.cpuTime - (before.processes.find((q) => q.id === p.id)?.cpuTime || 0)
      cpu += used
      if (p.type === 'GPU') gpuProcessCpu += used
    }
    return {
      seconds: +seconds.toFixed(2),
      cpuSeconds: +cpu.toFixed(2),
      oneCorePct: Math.round((100 * cpu) / seconds),
      gpuProcessCpuSeconds: +gpuProcessCpu.toFixed(2),
    }
  }
  const before = await snapshot()
  const idleMiB = memory(before.processes)
  let peakMiB = idleMiB,
    sampling = false,
    samplingError
  timer = setInterval(async () => {
    if (sampling) return
    sampling = true
    try {
      peakMiB = Math.max(peakMiB, memory(await processInfo()))
    } catch (e) {
      samplingError = e
    } finally {
      sampling = false
    }
  }, 500)
  await page.getByLabel('Recording', { exact: true }).setInputFiles(file)
  await page.locator('.previewFrame, [role=alert]').first().waitFor()
  const preview = await snapshot()
  await page.locator('select[name=color]').selectOption(color)
  await page.locator('select[name=quality]').selectOption(quality)
  const start = await snapshot()
  await page.getByRole('button', { name: 'Start analysis' }).click()
  const progress = setInterval(
    () =>
      page
        .locator('.busy')
        .first()
        .textContent({ timeout: 1000 })
        .then(
          (message) => console.error(message),
          () => {},
        ),
    20000,
  )
  try {
    await page
      .locator('.duelList:visible, .overviewToolbar:visible, [role=alert]:visible, .scanSummary:visible')
      .first()
      .waitFor()
  } finally {
    clearInterval(progress)
  }
  const end = await snapshot()
  clearInterval(timer)
  if (samplingError) throw samplingError
  const errors = await page.locator('[role=alert]').allTextContents()
  if (errors.length) throw Error(errors.join(' '))
  console.log(
    JSON.stringify({
      quality,
      color,
      renderer: gpu.auxAttributes?.glRenderer,
      threads: await page.evaluate(() => navigator.hardwareConcurrency),
      preview: report(before, preview),
      analysis: report(start, end),
      idleMiB,
      peakMiB: Math.max(peakMiB, memory(end.processes)),
    }),
  )
} finally {
  clearInterval(timer)
  await browser.close()
  site.close()
}
