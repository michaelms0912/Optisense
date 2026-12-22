// Scan the actual motion in all the demo videos. This is a diagnostic, not a
// false-positive count. Some frames contain opponents the player can shoot.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Analyzer } from '../../src/vision.ts'

const files = readFileSync(new URL('./abilities.tsv', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .slice(1)
const chunk = Number(process.argv[3] ?? 0)
const partitions = Number(process.argv[4] ?? 1)
let total = 0,
  all = 0
const frame = new Uint8ClampedArray(640 * 360 * 4)
const colors = ['red', 'yellow', 'purple']
for (const [idx, line] of files.entries()) {
  if (idx % partitions !== chunk) continue
  const [key] = line.split('\t')
  const v = spawn(
    'ffmpeg',
    [
      '-loglevel',
      'error',
      '-threads',
      '1',
      '-i',
      join(process.argv[2], key + '.mp4'),
      '-vf',
      'fps=20,scale=640:360:flags=bilinear',
      '-pix_fmt',
      'rgba',
      '-f',
      'rawvideo',
      '-threads',
      '1',
      '-',
    ],
    { stdio: ['ignore', 'pipe', 'inherit'] },
  )
  const done = once(v, 'close')
  const runners = colors.map((c) => new Analyzer(c))
  let bytes = 0,
    count = 0
  for await (const buffer of v.stdout) {
    let offset = 0
    while (offset < buffer.length) {
      const size = Math.min(frame.length - bytes, buffer.length - offset)
      frame.set(buffer.subarray(offset, offset + size), bytes)
      offset += size
      bytes += size
      if (bytes === frame.length) {
        for (const tracker of runners) tracker.push(count / 20, frame, 640, 360)
        bytes = 0
        count++
      }
    }
  }
  if ((await done)[0] || bytes || !count) throw Error('Incomplete decode: ' + key)
  for (const [id, tracker] of runners.entries()) {
    const flicks = tracker.finish()
    for (const e of flicks)
      console.log(key, colors[id], e.time, Math.round((0.5 - e.x) * 640), Math.round((0.5 - e.y) * 360))
    all += flicks.length
  }
  total += count
}
console.log(total, 'frames checked,', all, 'flicks')
