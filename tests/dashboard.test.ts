import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { History, Optimizer } from '../src/dashboard'
import { markFlick } from '../src/fixes'
import { included, recommend } from '../src/optimizer'
import { progressRows } from '../src/progress'
import { startTrial } from '../src/trial'
import type { Session, Trial } from '../src/types'
import { flick, session } from './helpers'

const ignore = () => {}
const marked = markFlick(
  { x: 0.6, y: 0.5, radius: 0.01, time: 0.8 },
  { x: 0.5, y: 0.5, radius: 0.01, time: 1 },
  16 / 9,
)

function optimizerPage(history: Session[], trial?: Trial) {
  return renderToStaticMarkup(
    createElement(Optimizer, {
      session: history[0],
      advice: recommend(history[0], history),
      history,
      trial,
      setTrial: ignore,
      start: ignore,
      startRun: ignore,
    }),
  )
}

test('progress respects exclusions and missing path data after a manual correction', () => {
  const ignored = flick(2, { ignored: true, outcome: 'over' })
  const rows = progressRows([
    session(1, { events: [ignored] }),
    session(2, { events: [marked, ignored] }),
    session(3, { recorded: 500 }),
  ])
  assert.deepEqual(
    rows.map((row) => row.session.name),
    ['3.mp4', '2.mp4'],
  )
  assert.equal(rows[1].count, 1)
  assert.equal(rows[1].values.accurate, 100)
  assert.equal(rows[1].values.smoothness, null)
})

test('history leaves accuracy and score blank when every flick is excluded', () => {
  const html = renderToStaticMarkup(
    createElement(History, {
      temporary: new Set<string>(),
      list: [included(session(1, { events: [flick(1, { ignored: true })] }))],
      choose: ignore,
      edit: ignore,
      remove: ignore,
      backup: ignore,
      restore: ignore,
      exportCsv: ignore,
    }),
  )
  assert.ok(html.includes('<td>0</td><td>—</td><td>—</td>'))
})

test('optimizer distinguishes mixed trials from too little data and marks missing smoothness', () => {
  const baseline = session(1, {
    events: Array.from({ length: 20 }, (_, i) => ({
      ...marked,
      time: i + 1,
      outcome: i % 2 ? 'accurate' : 'over',
    })),
  })
  const history = [
    baseline,
    session(2, { events: baseline.events }),
    session(3, { sensitivity: 0.3 }),
    session(4, { sensitivity: 0.3, events: baseline.events }),
  ]
  const html = optimizerPage(history)
  assert.ok(html.includes('Repeat the tests to confirm a range.'))
  assert.ok(html.includes('<td>—</td>'))
})

test('the sample cannot show or end a real guided test', () => {
  const trial = startTrial(session(1), 0.296)
  const html = optimizerPage([session(2, { demo: true })], trial)
  assert.ok(html.includes('Analyze your own recording to start a test.'))
  assert.ok(!html.includes('End test'))
})

test('the default comparison stays distinct at the minimum sensitivity', () => {
  const html = optimizerPage([session(1, { sensitivity: 0.001 })])
  assert.ok(html.includes('value="0.002"'))
})
