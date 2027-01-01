// Optional comparison on real frames from prepare.py. No network access here.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Outlines } from '../../src/vision.ts'

const available = process.argv.includes('--available')
const [cache, comparison] = process.argv.slice(2).filter((arg) => arg !== '--available')
const Detector = comparison ? (await import(pathToFileURL(resolve(comparison)))).Outlines : Outlines
const rows = (file) =>
  readFileSync(new URL(file, import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .slice(1)
    .map((line) => line.split('\t'))
const find = (name, color) => {
  const frame = new Uint8ClampedArray(readFileSync(join(cache, name + '.rgba')))
  assert.equal(frame.length, 640 * 360 * 4)
  return new Detector().detect(0, frame, 640, 360, color).map((h) => [320 + h.x, 180 + h.y])
}
const samples = rows('abilities.tsv').filter(([clip]) => !available || !clip.startsWith('hush/'))
assert.equal(new Set(samples.map(([clip]) => clip)).size, available ? 116 : 120)
if (available) console.log('Four Hush videos excluded. The pinned source is unavailable.')
let rings = 0
for (const [name, , omit] of samples) {
  const [l, t, r, b] = omit.split(',').map(Number)
  for (const color of ['red', 'purple', 'yellow'])
    for (const [x, y] of find(name, color)) {
      if (omit === '-' || x < l || y < t || x > r || y > b) rings++
    }
}
console.log('Calibration frames', samples.length, 'rings outside marked player areas', rings)

const labels = new Map()
for (const row of rows('heads.tsv')) {
  const [frame, x, y, radius] = row.map(Number)
  assert.ok(frame < 140, 'Training and evaluation overlap')
  if (!labels.has(frame)) labels.set(frame, [])
  labels.get(frame).push([x, y, radius])
}
let hits = 0,
  extra = 0
for (const [i, targets] of labels) {
  const found = find('fps/' + i, 'red')
  for (const [x, y, radius] of targets) {
    const distance = ([u, v]) => Math.hypot(x - u, y - v)
    found.sort((a, b) => distance(a) - distance(b))
    if (found.length && distance(found[0]) <= radius + 1) {
      hits++
      found.shift()
    }
  }
  extra += found.length
}
console.log(
  'Red outline centers within tolerance',
  hits,
  'of',
  rows('heads.tsv').length,
  'extra rings',
  extra,
)
let yellow = 0,
  other = 0
for (const [file, ...values] of rows('yellow.tsv')) {
  const [x, y, w, h] = values.map(Number)
  const found = find('yellow/' + file.replace('.jpg', ''), 'yellow')
  const hit = found.some(([u, v]) => Math.abs(x - u) <= w / 2 && Math.abs(y - v) <= h / 2)
  yellow += Number(hit)
  other += found.length - Number(hit)
}
console.log(
  'Yellow outline centers in labeled box',
  yellow,
  'of',
  rows('yellow.tsv').length,
  'extra rings',
  other,
)
