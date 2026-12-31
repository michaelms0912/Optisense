import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { aimFingerprint, practicePlan, Practice } from '../src/practice'
import { session, flick } from './helpers'

test('practice uses target position at movement start, respecting aspect ratio and manual exclusions', () => {
  const wide = flick(1)
  wide.trace![0].y = 0.7
  const tall = flick(2, { outcome: 'under' })
  tall.trace![0].y = 0.8
  const unknown = flick(3, { trace: undefined, corrections: null, tracking: null })
  const ignored = flick(4, { ignored: true, outcome: 'under', placement: 12 })
  const [horizontal, vertical, changes, tracking, placement, timing] = aimFingerprint(
    session(1, { events: [wide, tall, unknown, ignored] }),
  )
  assert.equal(horizontal.count, 1)
  assert.equal(horizontal.score, 100)
  assert.equal(vertical.score, 0)
  assert.equal(vertical.examples[0].event, tall)
  assert.equal(changes.count, 2)
  assert.equal(tracking.count, 2)
  assert.equal(tracking.score, 60)
  assert.equal(placement.count, 3)
  assert.equal(placement.score, 100)
  assert.equal(timing.score, null)
})

test('timing compares similar start distances with five or more samples', () => {
  const events = Array.from({ length: 14 }, (_, i) => {
    const e = flick(i + 1, { flickMs: i < 5 ? 200 : 400 })
    if (i === 4) e.flickMs = 300
    if (i >= 5) e.trace![0].x = i >= 10 ? 0.56 : 0.8
    e.trace![0].time = e.time - e.flickMs / 1000
    return e
  })
  const result = aimFingerprint(session(1, { events })).at(-1)!
  assert.equal(result.count, 10)
  assert.equal(result.score, 90)
  assert.equal(result.examples[0].event, events[4])
})

test('practice selects only repeated deficits and omits unavailable scores', () => {
  const single = aimFingerprint(session(1, { events: [flick(1, { tracking: 0 })] }))
  assert.deepEqual(practicePlan(single), [])
  const records = Array.from({ length: 8 }, (_, i) =>
    flick(i + 1, { tracking: 50, corrections: i < 6 ? 3 : 1, placement: i < 1 ? 5 : 0 }),
  )
  const data = aimFingerprint(session(1, { events: records }))
  assert.deepEqual(
    practicePlan(data).map((s) => s.name),
    ['Micro-adjustments', 'Tracking'],
  )
  assert.equal(data[2].examples.length, 4)
  const perfect = records.map((event) => ({ ...event, tracking: 100, corrections: 0, placement: 1 }))
  assert.deepEqual(practicePlan(aimFingerprint(session(1, { events: perfect }))), [])
})

test('practice renders the checklist and handles all excluded flicks without browser storage', () => {
  const view = (s: ReturnType<typeof session>) =>
    renderToStaticMarkup(createElement(Practice, { session: s, replay: () => {} }))
  assert.match(view(session(1)), /Follow a strafe/)
  assert.match(view(session(1)), /0 of 2 done/)
  assert.match(view(session(2, { events: [flick(1, { ignored: true })] })), /No flicks included/)
})

test('practice hides empty scores and keeps one miss or a short drill from driving advice', () => {
  const render = (count: number, misses: number) => {
    const current = session(1, {
      events: Array.from({ length: count }, (_, i) =>
        flick(i + 1, { tracking: null, corrections: null, outcome: i < misses ? 'over' : 'accurate' }),
      ),
    })
    return renderToStaticMarkup(
      createElement(Practice, { session: current, history: [current], replay: () => {} }),
    )
  }
  const short = render(4, 1)
  assert.doesNotMatch(short, /Vertical flicks|Tracking|Micro-adjustments|Timing consistency/)
  assert.match(short, /Comparisons need five included flicks/)
  assert.doesNotMatch(short, /set this clip as your baseline/)
  const sufficient = render(5, 1)
  assert.match(sufficient, /set this clip as your baseline/)
  assert.doesNotMatch(sufficient, /went past the head/)
  assert.match(render(5, 2), /40% went past the head/)
})
