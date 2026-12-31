import assert from 'node:assert/strict'
import test from 'node:test'
import { cleanSession, cleanSettings, makeBackup, makeCsv, mergeBackup, readBackup } from '../src/backup'
import { defaults } from '../src/data'
import { moveLanding } from '../src/fixes'
import { TooLarge, pack, unpack } from '../src/pack'
import { flick, session } from './helpers'

test('a backup restores every saved field', () => {
  const full = session(1, {
    recorded: 900,
    updated: 1200,
    warmup: 8,
    timeOrigin: 3.25,
    reviewOnly: true,
    ignore: [{ x: 0, y: 0.7, width: 0.2, height: 0.3 }],
  })
  full.events[0].ignored = true
  full.events[0].trace![1].outlineVisible = false
  full.events[0].trace![2].outlineVisible = true
  full.events[1] = moveLanding(full.events[1], { x: 0.47, y: 0.5 }, 16 / 9)
  full.events[2] = flick(5, {
    added: true,
    smoothness: null,
    tracking: null,
    corrections: null,
    jitter: null,
  })
  const file = makeBackup([full, session(2), session(3, { demo: true })], defaults)
  const restored = readBackup(file)
  assert.equal(restored.invalid, 0)
  assert.deepEqual(restored.settings, defaults)
  assert.deepEqual(restored.sessions, [full, session(2)])
})

test('warm-up ratings belong to individual clips and survive sync and CSV export', async () => {
  const clips = [1, 10, undefined].map((warmup, i) => session(i, { warmup, events: [flick(1)] }))
  for (const clip of clips) {
    const copy = await unpack(await pack(clip))
    assert.ok(copy)
    assert.equal(copy.warmup, clip.warmup)
  }
  const [header, ...rows] = makeCsv(clips).trimEnd().split('\r\n')
  const column = header.split(',').indexOf('warmup')
  assert.deepEqual(
    rows.map((row) => row.split(',')[column]),
    ['1', '10', ''],
  )
  assert.deepEqual(cleanSettings({ ...defaults, warmup: 5 }), defaults)
})

test('a malformed warm-up rating is dropped without losing a session', () => {
  const original = session(1)
  for (const warmup of [null, false, '8', 0, -1, 11, 4.5, NaN, Infinity]) {
    assert.deepEqual(cleanSession({ ...original, warmup }), original)
  }
})

test('damaged or foreign files are rejected without losing the valid sessions', () => {
  for (const text of ['', 'hello', '[]', '{}', '{"app":"other","sessions":[]}', 'null'])
    assert.throws(() => readBackup(text), /not an Optisense backup/)
  assert.throws(() => readBackup('{"app":"optisense","version":2,"sessions":[]}'), /newer version/)
  const bad = [
    { ...session(1), id: '../other' },
    { ...session(1), dpi: '800' },
    { ...session(1), sensitivity: 0 },
    { ...session(1), events: [{ ...flick(1), outcome: 'great' }] },
    { ...session(1), events: [{ ...flick(1), x: null }] },
    { ...session(1), events: {} },
    null,
  ]
  const text = JSON.stringify({ app: 'optisense', version: 1, sessions: [...bad, session(2)] })
  const { sessions, invalid } = readBackup(text)
  assert.equal(invalid, bad.length)
  assert.deepEqual(sessions, [session(2)])
  const extra = cleanSession({ ...session(1), html: '<img>', demo: true })!
  assert.ok(!('html' in extra) && !('demo' in extra))
})

test('restoring keeps the newest copy of each session', () => {
  const [a, b, c] = [1, 2, 3].map((n) => session(n, { updated: 5000 }))
  const { added, newer } = mergeBackup(
    [a, b],
    [{ ...a, updated: 4000 }, { ...b, updated: 6000, name: 'new' }, c, c],
  )
  assert.deepEqual(
    added.map((s) => s.id),
    [c.id],
  )
  assert.deepEqual(
    newer.map((s) => s.name),
    ['new'],
  )
})

test('duplicate rows in a backup cannot hide a newer edit', () => {
  const existing = session(1, { updated: 5000 })
  const edited = { ...existing, updated: 6000 }
  const added = session(2, { updated: 5001 })
  const incoming = [edited, existing, added, session(2)]
  for (const rows of [incoming, [...incoming].reverse()])
    assert.deepEqual(mergeBackup([existing], rows), { added: [added], newer: [edited] })
})

test('settings saved by older versions gain defaults, and broken ones are ignored', () => {
  assert.deepEqual(cleanSettings({ dpi: 1600 }), { ...defaults, dpi: 1600 })
  assert.deepEqual(cleanSettings(null), defaults)
  assert.equal(cleanSettings({ dpi: 'fast' }), undefined)
})

test('CSV quotes names, blocks formulas and leaves unknown values empty', () => {
  const s = session(1, {
    name: '=SUM(1,"2")',
    events: [flick(1), flick(3, { trace: undefined, jitter: null })],
  })
  const lines = makeCsv([s]).trimEnd().split('\r\n')
  assert.equal(lines.length, 3)
  assert.ok(lines[1].startsWith(`"'=SUM(1,""2"")",`))
  const header = lines[0].split(',')
  const second = lines[2].slice(lines[2].indexOf('",') + 2).split(',')
  const value = (name: string) => second[header.indexOf(name) - 1]
  assert.equal(value('distance_percent'), '')
  assert.equal(value('shakiness'), '')
  assert.equal(value('smoothness'), '80')
  assert.equal(value('edpi'), '256')
})

test('compressed sessions keep their precision and refuse oversized records', async () => {
  const s = session(1, { events: [flick(1.0333333333), flick(2.0666666667)] })
  const copy = (await unpack(await pack(s)))!
  for (const [i, event] of copy.events.entries()) {
    assert.ok(Math.abs(event.time - s.events[i].time) < 1e-6)
    assert.ok(Math.abs(event.x - s.events[i].x) < 1e-5)
    // Replays match the landing to its own track by time.
    assert.ok(event.trace!.some((p) => p.time === event.time))
  }
  assert.equal(await unpack(new Uint8Array([1, 2, 3])), undefined)
  const noisy = Array.from({ length: 12000 }, (_, i) =>
    flick(i + 1, {
      trace: Array.from({ length: 64 }, () => ({
        time: Math.random() * 1000,
        x: Math.random(),
        y: Math.random(),
        radius: Math.random(),
      })),
    }),
  )
  await assert.rejects(pack(session(2, { events: noisy })), TooLarge)
})
