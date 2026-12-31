import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { aimPatterns, contrast, mapPatterns, missBias } from '../src/aimHistory'
import { Practice } from '../src/practice'
import { Progress, progressRows } from '../src/progress'
import { calendarDays, calendarMonths, monthReport, monthStart } from '../src/reports'
import { flick, session } from './helpers'

test('practice picks the current clip even when another run has more flicks', () => {
  const current = session(30, {
    events: Array.from({ length: 6 }, (_, i) => flick(i, { tracking: 80 })),
  })
  const history = [
    session(1, { events: Array.from({ length: 90 }, (_, i) => flick(i, { tracking: 20 })) }),
    current,
  ]
  const html = renderToStaticMarkup(
    createElement(Practice, { session: current, history, replay: () => {} }),
  )
  assert.match(html, /Tracking · 80% over 6 flicks/)
  assert.match(html, /Skills in this clip/)
  assert.equal(html.match(/role="timer"/g)?.length, 1)
})

test('directional cues include vertical flicks and distinguish movement labels from estimates', () => {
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

test('monthly comparisons cross the year and skip gaps', () => {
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
  assert.equal(monthReport(months, january - 1), undefined)
  assert.equal(monthReport(months, monthStart(january, -1))?.compared, false)
})
