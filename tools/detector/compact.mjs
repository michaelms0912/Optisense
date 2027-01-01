// Calibration only. See prepare.py --compact. These are boxes, not head labels.
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Outlines } from '../../src/vision.ts'

const [cache, comparison] = process.argv.slice(2)
const Detector = comparison ? (await import(pathToFileURL(resolve(comparison)))).Outlines : Outlines
const frames = JSON.parse(readFileSync(join(cache, 'compact.json'), 'utf8'))
if (frames.length !== 300) throw Error('Incorrect calibration data')
let total = 0,
  hits = 0,
  extra = 0,
  distant = 0,
  found = 0,
  friendly = 0
for (const [index, labels] of frames.entries()) {
  const frame = new Uint8ClampedArray(readFileSync(join(cache, 'fps', index + '.rgba')))
  const heads = new Detector().detect(0, frame, 640, 360, 'red')
  const contains = (box, head) =>
    Math.abs(head.x + 320 - box.x) <= box.w / 2 && Math.abs(head.y + 180 - box.y) <= box.h / 2
  for (const box of labels.filter((b) => b.enemy)) {
    total++
    if (box.h <= 36) distant++
    const id = heads.findIndex((head) => contains(box, head))
    if (id === -1) continue
    heads.splice(id, 1)
    hits++
    if (box.h <= 36) found++
  }
  extra += heads.length
  friendly += heads.filter((head) => labels.some((box) => !box.enemy && contains(box, head))).length
}
console.log('Calibration frames', frames.length, { total, hits, extra, distant, found, friendly })
