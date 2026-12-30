import assert from 'node:assert/strict'
import test from 'node:test'
import { recordingQuality } from '../src/recordingQuality'
import type { PreviewFrame } from '../src/video'

function frame(height = 360): PreviewFrame {
  return { width: 640, height, sourceFps: 60, time: 0, pixels: new Uint8ClampedArray(640 * height * 4) }
}

test('frame timing uses actual durations, ignoring gaps between sparse preview samples', () => {
  const sample = frame()
  const regular = [59.94, 60, 60.1, 59.97].map((sourceFps, i) => ({
    ...sample,
    sourceFps,
    time: i * i * 23,
  }))
  assert.equal(recordingQuality(regular).irregular, false)
  assert.equal(recordingQuality(regular).fps, 60)
  const uneven = recordingQuality([...regular, { ...sample, sourceFps: 20 }])
  assert.equal(uneven.irregular, true)
  assert.equal(uneven.longest, 50)
  assert.equal(recordingQuality([{ ...sample, sourceFps: undefined }]).fps, undefined)
})

test('detail distinguishes sharp edges, gradual transitions and featureless scenes', () => {
  const sharp = frame(),
    soft = frame()
  for (let y = 0; y < 360; y++)
    for (let x = 0; x < 640; x++) {
      const i = (y * 640 + x) * 4
      sharp.pixels.fill(x % 32 < 16 ? 225 : 0, i, i + 3)
      soft.pixels.fill(Math.abs((x % 32) - 16) * 14, i, i + 3)
    }
  assert.equal(recordingQuality([sharp]).detail, 'sharp')
  assert.equal(recordingQuality([soft]).detail, 'soft')
  assert.equal(recordingQuality([frame()]).detail, 'sparse')
})

test('crosshair hints require a persistent small center mark', () => {
  const plain = frame()
  const colors = {
    yellow: [250, 245, 40],
    red: [245, 40, 60],
    purple: [190, 50, 250],
    other: [255, 255, 255],
  }
  for (const [key, color] of Object.entries(colors)) {
    const dot = frame()
    dot.pixels.set(color, (180 * 640 + 320) * 4)
    assert.deepEqual(recordingQuality([dot, dot, dot, plain]).crosshair, [key])
    assert.equal(recordingQuality([plain, dot, plain, plain]).crosshair, undefined)
    for (let y = 177; y < 183; y++)
      for (let x = 317; x < 323; x++) dot.pixels.set(color, (y * 640 + x) * 4)
    assert.equal(recordingQuality([dot, dot, dot, dot]).crosshair, undefined)
  }
})

test('a HUD clue requires both a visible number and a contrasting reserve icon at 16:9', () => {
  const counter = frame()
  for (let y = 337; y < 347; y++) counter.pixels.fill(255, (y * 640 + 476) * 4, (y * 640 + 478) * 4)
  assert.equal(recordingQuality([counter]).hud, 0)
  for (let y = 339; y < 345; y++) counter.pixels.fill(255, (y * 640 + 485) * 4, (y * 640 + 493) * 4)
  assert.equal(recordingQuality([counter, frame()]).hud, 1)
  assert.equal(recordingQuality([frame(480)]).hud, undefined)
})
