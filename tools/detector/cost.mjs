// CPU cost of red frame detection only. Excludes file reads and video decoding.
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Outlines } from '../../src/vision.ts'

const available = process.argv.includes('--available')
const [cache, comparison] = process.argv.slice(2).filter((arg) => arg !== '--available')
const Detector = comparison ? (await import(pathToFileURL(resolve(comparison)))).Outlines : Outlines
const demos = readFileSync(new URL('./abilities.tsv', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .slice(1)
  .map((line) => line.split('\t')[0])
  .filter((clip) => !available || !clip.startsWith('hush/'))
const files = [...Array.from({ length: 140 }, (_, i) => 'fps/' + i), ...demos]
const frames = files.map((file) => {
  const frame = new Uint8ClampedArray(readFileSync(join(cache, file + '.rgba')))
  if (frame.length !== 640 * 360 * 4) throw Error('Wrong size for ' + file)
  return frame
})

function run() {
  const outlines = new Detector()
  const start = process.cpuUsage()
  for (const frame of frames) outlines.detect(0, frame, 640, 360, 'red')
  const cost = process.cpuUsage(start)
  return (cost.user + cost.system) / 1000 / frames.length
}

run()
const samples = Array.from({ length: 3 }, run).sort((a, b) => a - b)
console.log(
  'Median CPU ms/frame over three warm runs of',
  frames.length,
  'images:',
  samples[1].toFixed(2),
)
