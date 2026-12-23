import assert from 'node:assert/strict'
import test from 'node:test'
import { progressRows } from '../src/progress'
import { calendarWeeks, personalBests, reportText, weekReport, weekStart } from '../src/reports'
import { flick, session } from './helpers'

const monday = new Date(2026, 2, 9, 0).getTime()
const sunday = new Date(2026, 2, 8, 23, 59).getTime()
const prior = new Date(2026, 2, 2, 0).getTime()
test('week boundaries use recorded dates and compare consecutive calendar weeks only', () => {
  assert.equal(weekStart(monday), monday)
  assert.equal(weekStart(sunday), prior)
  const weeks = calendarWeeks(
    progressRows([
      session(1, { recorded: sunday, events: [flick(1)] }),
      session(2, { recorded: monday, events: [flick(1), flick(2, { ignored: true })] }),
      session(3, {
        date: monday + 100,
        events: [flick(1, { outcome: 'over' }), flick(2, { outcome: 'under' })],
      }),
      session(4, { recorded: monday, demo: true }),
      session(5, { recorded: sunday, reviewOnly: true }),
      session(6, { recorded: new Date(2026, 1, 18).getTime() }),
    ]),
  )
  const report = weekReport(weeks, monday)!
  assert.equal(report.rows.length, 2)
  assert.deepEqual(
    report.readings.find((r) => r.label === 'Accuracy'),
    { label: 'Accuracy', value: '33%', before: '100%', change: '-67 pt' },
  )
  assert.equal(weekReport(weeks, prior)?.compared, false)
  assert.equal(weekReport(weeks, prior)?.readings[0].change, '—')
  const text = reportText(report, 'Practice range')
  assert.match(text, /Practice range/)
  assert.match(text, /2\.mp4/)
  assert.match(text, /3\.mp4/)
  assert.doesNotMatch(text, /[1456]\.mp4/)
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
  const report = weekReport(calendarWeeks([rows[1]]), weekStart(rows[1].session.date))!
  assert.equal(report.readings.find((r) => r.label === 'Smoothness')?.value, '—')
  assert.deepEqual(personalBests(rows, 12), [])
})
