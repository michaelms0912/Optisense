import assert from 'node:assert/strict'
import test from 'node:test'
import { cm360, defaults } from '../src/data'
import {
  accentColor,
  convertSensitivity,
  padFit,
  readAppearance,
  standardSight,
  yaw,
  type Game,
} from '../src/toolModel'

test('FPS conversion preserves horizontal turn distance when changing game and DPI', () => {
  for (const game of Object.keys(yaw) as Game[]) {
    const converted = convertSensitivity('Valorant', defaults.sensitivity, defaults.dpi, game, 1600)!
    assert.ok(Math.abs(converted.cm - cm360(defaults)) < 1e-10)
    const back = convertSensitivity(game, converted.value, 1600, 'Valorant', defaults.dpi)!
    assert.ok(Math.abs(back.value - defaults.sensitivity) < 1e-10)
  }
  assert.ok(
    Math.abs(convertSensitivity('Valorant', 0.32, 800, 'Counter-Strike 2', 800)!.value - 1.01818182) <
      1e-8,
  )
  assert.equal(convertSensitivity('Valorant', 0.32, 800, 'Valorant', 1600)!.value, 0.16)
  assert.ok(Math.abs(convertSensitivity('Overwatch 2', 10, 800, 'Apex Legends', 800)!.value - 3) < 1e-8)
})

test('invalid DPI, sensitivity or geometry never yields a conversion', () => {
  for (const invalid of [NaN, Infinity, 0, -1]) {
    assert.equal(convertSensitivity('Valorant', invalid, 800, 'Counter-Strike 2', 800), undefined)
    assert.equal(convertSensitivity('Valorant', 1, invalid, 'Counter-Strike 2', 800), undefined)
    assert.equal(convertSensitivity('Valorant', 1, 800, 'Counter-Strike 2', invalid), undefined)
    assert.equal(padFit(45, 65, 7, invalid, 180), undefined)
  }
  assert.equal(padFit(45, 6, 7, 20, 180), undefined)
  assert.equal(padFit(45, 6, 6, 20, 180), undefined)
})

test('the mousepad and comfortable reach independently limit one centered turn', () => {
  assert.deepEqual(padFit(40, 46, 6, 20, 180), {
    required: 20,
    padWidth: 46,
    travel: 20,
    degrees: 180,
    fitsPad: true,
    fitsReach: true,
  })
  assert.deepEqual(padFit(40, 26, 6, 23, 180), {
    required: 20,
    padWidth: 46,
    travel: 10,
    degrees: 90,
    fitsPad: false,
    fitsReach: true,
  })
  assert.deepEqual(padFit(40, 46, 6, 5, 90), {
    required: 10,
    padWidth: 26,
    travel: 5,
    degrees: 45,
    fitsPad: true,
    fitsReach: false,
  })
})

test('customizing the accent and replay sight survives storage and rejects corrupt preferences', () => {
  assert.equal(accentColor('Ice'), '#85dafa')
  assert.equal(accentColor('#72e7b2'), '#72e7b2')
  assert.notEqual(accentColor('#003300'), '#003300')
  assert.equal(readAppearance('{"accent":"#ff22aa"}').accent, '#ff22aa')
  assert.equal(readAppearance('{"accent":"#fffffe; color:red"}').accent, 'Lime')
  const valid = { accent: 'Ice', sight: { ...standardSight, enabled: true, gap: 3, color: '#a9c0cc' } }
  const fallback = { accent: 'Lime', sight: standardSight }
  assert.deepEqual(readAppearance(JSON.stringify(valid)), valid)
  assert.deepEqual(readAppearance(null), fallback)
  assert.deepEqual(readAppearance('{'), fallback)
  assert.deepEqual(readAppearance('{"accent":"__proto__"}'), fallback)
  for (const patch of [
    { gap: -1 },
    { length: 999 },
    { color: 'url(other)' },
    { thickness: 1.5 },
    { enabled: 'false' },
  ]) {
    const stored = JSON.stringify({ ...valid, sight: { ...valid.sight, ...patch } })
    assert.deepEqual(readAppearance(stored), { ...fallback, accent: 'Ice' })
  }
})
