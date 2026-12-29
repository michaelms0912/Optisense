import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { aimPatterns, contrast, mapPatterns, missBias } from '../src/aimHistory'
import { Practice, trainingHistory } from '../src/practice'
import { Progress, progressRows } from '../src/progress'
import { anonymousReport, calendarDays, calendarMonths, monthReport, monthStart } from '../src/reports'
import { flick, session } from './helpers'

test('weekly training compares earlier runs on the same setting and gives each run one vote', () => {
  const current = session(30, {
    events: Array.from({ length: 6 }, (_, i) => flick(i, { tracking: 80 })),
  })
  const history = [
    session(1, { events: Array.from({ length: 90 }, (_, i) => flick(i, { tracking: 20 })) }),
    session(2, { demo: true }),
    session(3, { reviewOnly: true }),
    session(4, { dpi: 900 }),
    session(5, { sensitivity: 0.31 }),
    session(6, { recorded: current.date + 1 }),
    session(7, { events: [flick(1, { ignored: true })] }),
    current,
  ]
  const plan = trainingHistory(current, history)!
  assert.equal(plan.clips.length, 2)
  assert.equal(plan.focus.name, 'Tracking')
  assert.equal(plan.focus.average, 50)
  assert.equal(plan.focus.before, 20)
  assert.equal(trainingHistory({ ...current, demo: true }, history), undefined)
  assert.equal(trainingHistory({ ...current, reviewOnly: true }, history), undefined)
  assert.equal(trainingHistory(session(1, { events: [] }), history), undefined)
  const html = renderToStaticMarkup(
    createElement(Practice, { session: current, history, replay: () => {} }),
  )
  assert.match(html, /Biggest weakness · Tracking/)
  assert.match(html, /This run scored 80% against 20% earlier/)
  assert.equal(html.match(/<li>/g)?.length, 7)
})

test('DNA includes vertical direction and distinguishes movement labels from estimates', () => {
  const events = Array.from({ length: 10 }, (_, i) =>
    i < 5
      ? flick(i, { direction: 'up', outcome: 'over', duel: { movement: 'Wide swing' } })
      : flick(i, { direction: 'down', duel: { engagement: 'Hold' } }),
  )
  events.push(flick(11, { direction: 'left', ignored: true }))
  const { directions, movements } = aimPatterns([session(1, { events })])
  assert.equal(directions.length, 2)
  assert.equal(directions[0].overRate, 100)
  assert.equal(missBias(directions)?.label, 'Up')
  assert.equal(missBias(directions.slice(1)), undefined)
  assert.equal(contrast(directions)?.worst.label, 'Up')
  assert.equal(contrast(movements)?.best.label, 'Stationary hold')
  assert.deepEqual(
    movements.map((m) => m.estimates),
    [0, 5],
  )
  assert.equal(contrast(aimPatterns([session(1, { events: events.slice(1) })]).directions), undefined)
})

test('map results normalize names, count tagged terrain separately and match the Duels angle view', () => {
  const high = flick(1, { duel: { terrain: 'Stairs', engagement: 'Swing' }, outcome: 'under' })
  high.trace![0].x = 0.2
  high.trace![0].y = 0.7
  const maps = mapPatterns([
    session(1, {
      map: ' Haven ',
      events: [high, flick(2, { ignored: true, duel: { terrain: 'Ramp' } })],
    }),
    session(2, { map: 'haven', events: [flick(1), flick(2, { trace: undefined })] }),
    session(3, { map: 'Abyss', reviewOnly: true }),
    session(4, { map: 'Bind', demo: true }),
    session(5),
  ])
  assert.equal(maps.length, 1)
  assert.equal(maps[0].clips.length, 2)
  assert.deepEqual(
    maps[0].terrain.map((t) => t.label),
    ['Stairs'],
  )
  assert.equal(maps[0].terrain[0].underRate, 100)
  assert.equal(maps[0].engagement[0].label, 'Swing')
  assert.deepEqual(
    maps[0].angle.map((a) => a.label),
    ['Wide left', 'Right'],
  )
  assert.deepEqual(
    maps[0].height.map((h) => h.label),
    ['High 3+', 'Head level'],
  )
})

test('calendar groups by local recorded day and separates missing timing and warm-up from zero', () => {
  const date = new Date(2026, 2, 8).getTime()
  const previous = date - 1
  const events = Array.from({ length: 5 }, (_, i) => flick(i))
  events[2].flickMs = 300
  events[2].trace![0].time = 1.7
  const history = [
    session(1, {
      recorded: date,
      events: [...events, flick(7, { ignored: true })],
      warmup: 9,
      warmupMinutes: 0,
    }),
    session(2, { recorded: date + 3000, events: [flick(1, { outcome: 'under' })], warmup: 4 }),
    session(3, { recorded: previous, events: [flick(1, { trace: undefined })] }),
    session(4, { recorded: previous, demo: true }),
    session(5, { recorded: date, reviewOnly: true }),
  ]
  const [before, day] = calendarDays(progressRows(history))
  assert.equal(before.warmup, null)
  assert.equal(before.minutes, null)
  assert.equal(before.consistency, null)
  assert.equal(day.time, date)
  assert.equal(day.accurate, 83)
  assert.equal(day.consistency, 80)
  assert.equal(day.timed, 5)
  assert.equal(day.warmup, 6.5)
  assert.equal(day.minutes, 0)
  const html = renderToStaticMarkup(createElement(Progress, { history, choose: () => {} }))
  assert.match(html, /Mar 8, 2026, Accuracy 83%/)
  assert.match(html, /Warm-up 6.5\/10 · 0 min · Consistency 80%/)
})

test('monthly comparisons cross the year, skip gaps and export only aggregate numbers', () => {
  const january = new Date(2026, 0, 1).getTime()
  const march = new Date(2026, 2, 1).getTime()
  const secret = session(1, {
    name: 'email@example.org<script>.mp4',
    map: 'Secret map',
    agent: 'Jett',
    recorded: january,
    sensitivity: 0.315,
    events: [flick(1, { outcome: 'over' })],
  })
  const months = calendarMonths(
    progressRows([
      secret,
      session(2, { recorded: january - 1, events: [flick(1)] }),
      session(3, { recorded: march }),
    ]),
  )
  assert.equal(monthStart(new Date(2026, 2, 31).getTime(), -1), new Date(2026, 1, 1).getTime())
  const report = monthReport(months, january)!
  assert.equal(report.readings.find((r) => r.label === 'Accuracy')?.change, '-100 pt')
  assert.equal(monthReport(months, march)?.compared, false)
  const svg = anonymousReport(report)
  assert.match(svg, /^<svg/)
  assert.match(svg, /-100 pt/)
  assert.ok(!svg.includes(secret.id))
  assert.doesNotMatch(svg, /script|example|Secret|mp4|Jett|0\.315|2026|NaN|Infinity/)
})
