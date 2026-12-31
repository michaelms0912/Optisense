import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Advice, History, Optimizer } from '../src/dashboard'
import { markFlick } from '../src/fixes'
import { Progress, progressRows, warmupGroups } from '../src/progress'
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

test('warm-up comparisons count eligible flicks at each rating in the selected mode', () => {
  const miss = flick(2, { outcome: 'over' })
  const ignored = flick(3, { ignored: true })
  const history = [
    session(1, { warmup: 8, events: [flick(1), miss, ignored] }),
    session(2, { warmup: 8, events: [miss] }),
    session(3, { warmup: 2, mode: 'Competitive', events: [flick(1)] }),
    session(4, { warmup: 8, reviewOnly: true }),
    session(5, { warmup: 8, demo: true }),
    session(6, { warmup: 3, events: [ignored] }),
    session(7),
  ]
  const rows = progressRows(history)
  const range = { rating: 8, clips: 2, flicks: 3, accuracy: 33 }
  assert.deepEqual(warmupGroups(rows), [{ rating: 2, clips: 1, flicks: 1, accuracy: 100 }, range])
  assert.deepEqual(warmupGroups(rows.filter((row) => row.session.mode === 'Practice range')), [range])
  const html = renderToStaticMarkup(createElement(Progress, { history, choose: ignore }))
  assert.match(html, /<th>Warm-up<\/th>/)
  assert.match(html, /<td>8\/10<\/td>/)
  assert.match(html, /2 clips · 3 flicks/)
  assert.match(html, /<b>33%<\/b>/)
})

test('history keeps the rating and leaves accuracy and score blank when every flick is excluded', () => {
  const html = renderToStaticMarkup(
    createElement(History, {
      temporary: new Set<string>(),
      list: [session(1, { warmup: 7, events: [flick(1, { ignored: true, confidence: 'low' })] })],
      detector: 'aaaaaaaaaaaa',
      review: ignore,
      choose: ignore,
      edit: ignore,
      remove: ignore,
      backup: ignore,
      restore: ignore,
      exportCsv: ignore,
    }),
  )
  assert.match(html, /data-field="Warm-up"><span>7\/10<\/span>/)
  assert.match(html, /data-field="Flicks">0<\/td>/)
  assert.match(html, /data-field="Accuracy">—<\/td>/)
  assert.match(html, /data-field="Score">—<\/td>/)
  assert.match(html, /Check 1 flagged flick</)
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

test('overview distinguishes the locked DPI from the imported session DPI', () => {
  const html = renderToStaticMarkup(
    createElement(Advice, {
      session: session(1),
      lock: { sensitivity: 0.16, dpi: 1600 },
      open: ignore,
      advice: {
        sensitivity: 0.16,
        adjustment: 0,
        reason: 'Locked',
        coaching: [],
        confidence: 0,
        range: null,
      },
    }),
  )
  assert.match(html, /0.160<\/strong><small>1600 DPI/)
  assert.match(html, /Recorded at 0.320 · 800 DPI/)
})
