import assert from 'node:assert/strict'
import test from 'node:test'
import {
  accentColor,
  accents,
  backgroundColor,
  backgrounds,
  padFit,
  readAppearance,
  standardSight,
} from '../src/toolModel'

test('invalid turn distance or geometry never produces a fit', () => {
  for (const invalid of [NaN, Infinity, 0, -1]) {
    for (let i = 0; i < 5; i++) {
      const args: [number, number, number, number, number] = [45, 65, 7, 20, 180]
      args[i] = invalid
      assert.equal(padFit(...args), undefined)
    }
  }
  assert.equal(padFit(45, 65, 7, 20, 361), undefined)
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
  const fallback = { accent: 'Lime', background: 'Carbon', sight: standardSight }
  // Preferences from before background customization keep the existing crosshair.
  assert.deepEqual(readAppearance(JSON.stringify(valid)), { ...valid, background: 'Carbon' })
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

test('background choices, accent and crosshair are validated independently', () => {
  const valid = { accent: 'Peach', background: 'Pine', sight: { ...standardSight, enabled: true } }
  for (const background of [...Object.keys(backgrounds), '#000000', '#Ff84Ab', '#ffffff']) {
    const stored = { ...valid, background }
    assert.deepEqual(readAppearance(JSON.stringify(stored)), stored)
  }
  for (const background of [
    'Ice',
    '#abc',
    '#00112233',
    '#123456; color:red',
    'constructor',
    '__proto__',
    ['Pine'],
    null,
    7,
  ]) {
    const stored = JSON.stringify({ ...valid, background })
    assert.deepEqual(readAppearance(stored), { ...valid, background: 'Carbon' })
  }
  assert.deepEqual(readAppearance('{"background":"Slate","accent":"Slate","sight":{}}'), {
    background: 'Slate',
    accent: 'Lime',
    sight: standardSight,
  })
})

const luminance = (hex: string, white = 0) =>
  [1, 3, 5].reduce((sum, i, k) => {
    const channel = parseInt(hex.slice(i, i + 2), 16)
    const value = Math.round(channel * (1 - white) + 255 * white) / 255
    return (
      sum +
      [0.2126, 0.7152, 0.0722][k] * (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
    )
  }, 0)

test('dark backgrounds retain their color and bright choices preserve readable text and accents', () => {
  assert.equal(backgroundColor('Carbon'), '#09090b')
  assert.equal(backgroundColor('#0B182E'), '#0B182E')
  assert.match(backgroundColor('#ff0000'), /^#[0-9a-f]{2}0000$/)
  const text = ['#a0a0a7', ...Object.values(accents), accentColor('#000000'), accentColor('#0011ff')]
  const custom = ['#ffffff', '#e8f2ff', '#00ff00', '#ff0000', '#0000ff', '#000000', '#252525'] as const
  for (const color of [...Object.values(backgrounds), ...custom.map(backgroundColor)]) {
    for (const ink of text) {
      assert.ok((luminance(ink) + 0.05) / (luminance(color, 0.08) + 0.05) >= 4.5, ink + ' on ' + color)
    }
  }
})

test('custom accents keep small text readable across the workspace and primary actions', () => {
  for (const input of [
    '#000000',
    '#0000ff',
    '#330040',
    '#990000',
    '#ff00ff',
    '#666666',
    '#ffffff',
  ] as const) {
    const accent = luminance(accentColor(input))
    assert.ok((accent + 0.05) / (luminance('#313134') + 0.05) >= 4.5)
    assert.ok((accent + 0.05) / (luminance('#0d0e0b') + 0.05) >= 7)
  }
})
