// Use the runtime sampler for every training crop. Never use evaluation heads.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { HeadSearch, probes } from '../../src/headSearch.ts'
const cache = process.argv[2],
  mine = process.argv.includes('--mine')
const tsv = (name) =>
  readFileSync(new URL('./' + name + '.tsv', import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .slice(1)
    .map((row) => row.split('\t'))
const labels = tsv('train-heads').map((row) => row.map(Number))
if (labels.some(([id]) => id < 140)) throw Error('Evaluation frame in training set')
let seed = 1234
function random() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return seed / 4294967296
}
const frames = JSON.parse(readFileSync(join(cache, 'players.json')))
const search = new HeadSearch(),
  samples = []
function add(k, x, y, r) {
  if (x - 4 * r < 1 || x + 4 * r >= 640 || y - 2 * r < 1 || y + 9 * r >= 360) return
  const offsets = probes(r, 640),
    i = 4 * (Math.round(x) + 640 * Math.round(y))
  const data = Buffer.alloc(1 + offsets.length)
  data[0] = k
  for (let j = 0; j < offsets.length; j++) data[1 + j] = search.field[i + offsets[j]]
  samples.push(data)
}
function load(name, negative) {
  const data = new Uint8ClampedArray(readFileSync(join(cache, name + '.rgba')))
  search.prepare(data, 640, 360)
  const seeds = []
  for (let y = 47; y < 303; y += 2)
    for (let x = 52; x < 588; x += 2) {
      if (search.field[(x + y * 640) * 4] >= 42) seeds.push((1 + (y >> 1)) * 322 + 1 + (x >> 1))
    }
  if (!seeds.length) return
  if (mine) {
    const peaks = search.find(640, 360, seeds, Math.min(seeds.length, 2500), 322, 2, -1, true)
    const picked = []
    for (const { x, y, r } of peaks) {
      if (!negative(x, y, r) || picked.some((p) => Math.hypot(x - p.x, y - p.y) < r * 0.8)) continue
      picked.push({ x, y })
      add(2, x, y, r)
      if (picked.length >= 40) break
    }
  } else {
    for (let j = 0; j < 240; j++) {
      const cell = seeds[Math.floor(random() * seeds.length)]
      const r = 2 * Math.pow(8, random())
      const x = ((cell % 322) - 0.5) * 2 + (random() * 4 - 2) * r
      const y = (Math.floor(cell / 322) - 0.5) * 2 + (random() * 5 - 4) * r
      if (negative(x, y, r)) add(0, x, y, r)
    }
  }
}
for (let frame = 140; frame < frames.length; frame++) {
  const heads = labels.filter(([id]) => id === frame)
  const boxes = frames[frame].filter((b) => b.enemy)
  const negative = (x, y, r) =>
    !boxes.some((b) => Math.abs(b.x - x) < b.w * 0.6 + r && Math.abs(b.y - y) < b.h * 0.55 + 2 * r)
  load('fps/' + frame, negative)
  if (mine) continue
  for (const [, x, y, r] of heads) {
    for (let i = 0; i < 75; i++) {
      const radius = r * (0.74 + random() * 0.6)
      const a = random() * Math.PI * 2
      const d = random() * 0.64 * r
      add(1, x + Math.cos(a) * d, y + Math.sin(a) * d, radius)
      const dist = r * (1.55 + random() * 5)
      add(3, x + Math.cos(a) * dist, y + Math.sin(a) * dist, radius)
    }
  }
}
for (const [name, , omit] of tsv('abilities')) {
  const [x0, y0, x1, y1] = omit.split(',').map(Number)
  load(
    name,
    (x, y, r) => omit === '-' || x + 4 * r < x0 || y + 9 * r < y0 || x - 4 * r > x1 || y - 2 * r > y1,
  )
}
console.log('Crops', samples.length, 'heads', labels.length)
writeFileSync(join(cache, mine ? 'mined.bin' : 'heads.bin'), Buffer.concat(samples))
