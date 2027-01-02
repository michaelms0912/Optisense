import assert from 'node:assert/strict'
import test from 'node:test'
import { retestFeedback, retestRows } from '../src/retestFeedback'
import { findRetest, type Retest } from '../src/warmupTimer'
import type { Session } from '../src/types'
import { flick, session } from './helpers'

const baseline = session(1)
const plan: Retest = {
  id: baseline.id,
  date: baseline.date,
  started: 1005,
  minutes: 5,
  skills: ['Tracking', 'Micro-adjustments'],
}
function feedback(clips: Session[], skills = plan.skills) {
  const history = [baseline, ...clips]
  return retestFeedback(findRetest({ ...plan, skills }, history)!, history)
}

test('waiting for a retest considers only the latest personal import since the warm-up began', () => {
  assert.equal(feedback([session(2), session(9, { demo: true })]), undefined)
  assert.match(
    feedback([session(7, { recorded: 1004 }), session(6, { dpi: 1600 })])!,
    /7.mp4.+before the warm-up/,
  )
  assert.match(feedback([session(7, { reviewOnly: true })])!, /review only/)
  const events = Array.from({ length: 8 }, (_, i) => flick(i + 1, { ignored: i >= 4 }))
  assert.match(feedback([session(7, { events })])!, /4 of 5 required flicks \(4 excluded\)/)
  assert.match(feedback([session(7, { events: [flick(1, { ignored: true })] })])!, /0 of 5/)
})

test('a skipped retest shows only the setup values that differ from the baseline', () => {
  const wrongDpi = feedback([session(5, { dpi: 400 })])!
  assert.match(wrongDpi, /800 DPI/)
  assert.doesNotMatch(wrongDpi, /400|quality|sensitivity/)
  const different = session(7, {
    height: 1200,
    polling: 250,
    sensitivity: 0.4,
    quality: 'balanced',
    color: 'purple',
    mode: 'Competitive',
  })
  assert.match(
    feedback([different])!,
    /Practice range, 0.320 sensitivity, 1920 × 1080, 1000 Hz, red outlines, eco quality/,
  )
})

test('the first matching retest keeps its guidance after later mismatches and focuses on a lower trained skill', () => {
  const events = Array.from({ length: 10 }, (_, i) =>
    flick(i + 1, { tracking: 75, corrections: i < 4 ? 3 : 1 }),
  )
  const history = [session(8, { dpi: 400 }), baseline, session(5, { events }), session(6)]
  const pair = findRetest(plan, history)!
  const message = retestFeedback(pair, history, retestRows(pair))!
  assert.match(message, /Micro-adjustments scored lower.+correction/)
  assert.equal(message, retestFeedback(pair, history))
  assert.match(feedback([session(5, { events })], ['Tracking'])!, /Tracking scored higher/)
  assert.match(feedback([session(5)], [])!, /First stop on target scored the same/)
})

test('feedback distinguishes too few measurements from a drop, including edits to the baseline', () => {
  const events = Array.from({ length: 10 }, (_, i) => flick(i + 1, { tracking: i < 4 ? 40 : null }))
  assert.match(feedback([session(5, { events })])!, /Tracking needs 5 measurements in the retest/)
  const history = [session(1, { events }), session(5)]
  assert.match(
    retestFeedback(findRetest(plan, history)!, history)!,
    /Tracking needs 5 measurements in the baseline/,
  )
})

test('manual flicks cannot fill the follow-up measurement gap for a tracking retest', () => {
  const events = Array.from({ length: 5 }, (_, i) =>
    flick(i + 1, { added: true, tracking: null, corrections: null }),
  )
  assert.match(feedback([session(5, { events })], ['Tracking'])!, /Manually added flicks/)
})
