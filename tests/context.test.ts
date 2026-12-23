import assert from 'node:assert/strict'
import test from 'node:test'
import { identify, qualityCheck, SceneCheck } from '../src/context'
import { session } from './helpers'

const width = 640,
  height = 360
// Moving scene with a small set of fixed high-contrast markings where a
// first-person HUD would normally be. No image fixture needs to be cached.
function scene(frame: number, hud = true, observer = false) {
  const pixels = new Uint8ClampedArray(width * height * 4)
  function rect(x: number, y: number, w: number, h: number, l: number) {
    for (let j = 0; j < h; j++) {
      const i = 4 * ((y + j) * width + x)
      pixels.fill(l, i, i + 4 * w)
    }
  }
  rect(0, 0, width, height, 52)
  rect(210 + frame * 2, 135, 62, 75, 148)
  if (hud) {
    for (let i = 0; i < 8; i++) {
      rect(155 + i * 6, 336, 2, 10, 245)
      rect(234 + i * 23, 329, 2, 12, 245)
      rect(235 + i * 23, 333, 6, 2, 245)
      rect(20 + i * 16, 35 + i * 4, 2, 38, 245)
    }
  }
  if (observer) {
    for (let i = 0; i < 6; i++) rect(39 + i * 4, 272, 2, 8, 240)
    for (let i = 0; i < 17; i++) rect(550 + i * 4, 287, 2, 8, 240)
  }
  return pixels
}

test('skips frozen and blank frames, but resumes on the first changed frame', () => {
  const check = new SceneCheck(width, height)
  const first = scene(0, false)
  assert.equal(check.skip(0, first), false)
  assert.equal(check.skip(1, first), false)
  assert.equal(check.skip(1.6, first), true)
  assert.equal(check.skip(1.65, scene(2, false)), false)
  assert.equal(check.skip(1.7, new Uint8ClampedArray(first.length)), true)
  assert.equal(check.skip(1.75, scene(3, false)), false)
})

test('only trusts missing HUD after a stable first-person section', () => {
  const check = new SceneCheck(width, height)
  for (let i = 0; i < 24; i++) assert.equal(check.skip(i / 4, scene(i, i >= 16)), false)
  assert.equal(check.skip(6, scene(24, false)), false)
  assert.equal(check.skip(6.25, scene(25, false)), false)
  assert.equal(check.skip(6.55, scene(26, false)), true)
  assert.equal(check.skip(6.6, scene(27)), false)
})

test('a persistent spectator prompt is skipped and never used for HUD matching', () => {
  const check = new SceneCheck(width, height)
  for (let i = 0; i < 10; i++) assert.equal(check.skip(i / 4, scene(i, true, true)), i >= 2)
  assert.equal(check.skip(2.3, scene(10)), false)
  assert.equal(check.keys().agentKey, undefined)
})

test('filename context needs distinct words, recognizes KAY/O and rejects conflicting tags', () => {
  assert.deepEqual(identify('ACE_KAY-O_Ascent_3.mp4', {}, []), { agent: 'KAY/O', map: 'Ascent' })
  assert.deepEqual(identify('sages_ascention.mp4', {}, []), {})
  assert.deepEqual(identify('Bind_Viper_vs_Sage.mov', {}, []), { map: 'Bind' })
  assert.deepEqual(identify('Jett-the-range.webm', {}, []), { agent: 'Jett', map: 'The Range' })
})

test('stable HUD signatures reuse labels, skip ignored regions and leave conflicts blank', () => {
  const check = new SceneCheck(width, height)
  const masked = new SceneCheck(width, height, [{ x: 0, y: 0, width: 0.2, height: 0.3 }])
  for (let i = 0; i < 9; i++) {
    check.skip(i / 4, scene(i))
    masked.skip(i / 4, scene(i))
  }
  const keys = check.keys()
  assert.ok(keys.agentKey && keys.mapKey)
  assert.ok(keys.agentKey.length <= 512 && keys.mapKey.length <= 512)
  assert.equal(masked.keys().mapKey, undefined)
  assert.equal(masked.keys().agentKey, keys.agentKey)
  const clip = session(1, { ...keys, map: 'Bind', agent: 'Jett' })
  assert.deepEqual(identify('clip.mp4', keys, [clip]), { agent: 'Jett', map: 'Bind' })
  assert.deepEqual(identify('clip.mp4', keys, [clip, session(2, { ...keys, agent: 'Sage' })]), {
    map: 'Bind',
  })
  assert.deepEqual(identify('clip.mp4', keys, [{ ...clip, demo: true }]), {})
  assert.deepEqual(identify('Sage_Ascent.mp4', keys, [clip]), { agent: 'Sage', map: 'Ascent' })
  assert.deepEqual(identify('clip.mp4', { mapKey: '0'.repeat(keys.mapKey.length) }, [clip]), {})
})

test('quality check uses the source resolution and robust frame rate, and warns about dark captures', () => {
  const frame = {
    sourceWidth: 1920,
    sourceHeight: 1080,
    width,
    height,
    sourceFps: 29.97,
    time: 0,
    pixels: scene(1),
  }
  assert.deepEqual(qualityCheck([frame, frame, { ...frame, sourceFps: 2 }]), {
    source: '1920 × 1080 · about 30 fps',
    warning: '',
  })
  const dark = qualityCheck([
    { ...frame, sourceHeight: 350, sourceFps: 10, pixels: new Uint8ClampedArray(width * height * 4) },
  ])
  assert.match(dark!.warning, /720p/)
  assert.match(dark!.warning, /30 fps/)
  assert.match(dark!.warning, /very dark/)
  assert.equal(qualityCheck([]), undefined)
})
