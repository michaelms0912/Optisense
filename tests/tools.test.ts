import assert from 'node:assert/strict'
import test from 'node:test'
import { accentColor, padFit, readAppearance, standardSight } from '../src/toolModel'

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
