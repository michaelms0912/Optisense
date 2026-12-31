import assert from 'node:assert/strict'
import test from 'node:test'
import { progressRows } from '../src/progress'
import { calendarMonths, personalBests, monthReport, monthStart } from '../src/reports'
import { flick, session } from './helpers'

const firstDay = new Date(2026, 2, 1, 0).getTime()
const lastDay = new Date(2026, 1, 28, 23, 59).getTime()
const prior = new Date(2026, 1, 1, 0).getTime()
test('month boundaries use recorded dates and compare consecutive calendar months only', () => {
  assert.equal(monthStart(firstDay), firstDay)
  assert.equal(monthStart(lastDay), prior)
  const months = calendarMonths(
    progressRows([
      session(1, { recorded: lastDay, events: [flick(1)] }),
      session(2, { recorded: firstDay, events: [flick(1), flick(2, { ignored: true })] }),
      session(3, {
        date: firstDay + 100,
        events: [flick(1, { outcome: 'over' }), flick(2, { outcome: 'under' })],
      }),
      session(4, { recorded: firstDay, demo: true }),
      session(5, { recorded: lastDay, reviewOnly: true }),
      session(6, { recorded: new Date(2025, 11, 18).getTime() }),
    ]),
  )
  const report = monthReport(months, firstDay)!
  assert.equal(report.rows.length, 2)
  assert.deepEqual(
    report.readings.find((r) => r.label === 'Accuracy'),
    { label: 'Accuracy', value: '33%', before: '100%', change: '-67 pt' },
  )
  assert.equal(monthReport(months, prior)?.compared, false)
  assert.equal(monthReport(months, prior)?.readings[0].change, '—')
  assert.deepEqual(
    report.rows.map((r) => r.session.name),
    ['2.mp4', '3.mp4'],
  )
})
test('personal bests skip short clips, ignored flicks and unavailable path measurements', () => {
  const hand = flick(5, {
    added: true,
    smoothness: null,
    tracking: null,
    jitter: null,
    corrections: null,
  })
  const short = Array.from({ length: 9 }, (_, i) => flick(i, { smoothness: 100 }))
  const rows = progressRows([
    session(1, { events: [...short, flick(10, { ignored: true })] }),
    session(2, { events: Array(10).fill(hand) }),
    session(3, { events: Array(11).fill(flick(1, { outcome: 'under' })) }),
    session(4, { reviewOnly: true }),
    session(5, { demo: true }),
  ])
  const best = personalBests(rows, 10)
  assert.deepEqual(
    best.map((b) => b.row.session.name),
    ['2.mp4', '3.mp4', '3.mp4'],
  )
  const report = monthReport(calendarMonths([rows[1]]), monthStart(rows[1].session.date))!
  assert.equal(report.readings.find((r) => r.label === 'Smoothness')?.value, '—')
  assert.deepEqual(personalBests(rows, 12), [])
})
