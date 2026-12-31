import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement as h, Fragment } from 'react'
import { session, flick } from './helpers'
import { nextStep, previousRun, type BriefOptions } from '../src/sessionBrief'
import { guideIndex, guideResults } from '../src/guideSearch'
import { scoreBreakdown, performanceScore, priorities } from '../src/sensitivity'
import { recommend, summarize } from '../src/optimizer'
import { startTrial } from '../src/trial'

test('next step counts only comparable, included flicks and avoids duplicate history entries', () => {
  const current = session(1)
  const old = session(2, { events: [flick(1), flick(2, { ignored: true })] })
  const history = [
    current,
    old,
    session(3, { quality: 'full' }),
    session(4, { reviewOnly: true }),
    session(5, { sensitivity: 0.28 }),
    session(6, { demo: true }),
  ]
  const opts: BriefOptions = {
    session: current,
    history,
    pending: 0,
    locked: false,
    fatigue: false,
    recommendation: recommend(current, history),
  }
  const step = nextStep(opts)
  assert.equal(step.action, 'repeat')
  assert.equal(step.progress, 25 / 30)
  assert.match(step.title, /5 more flicks at 0.320/)
  assert.equal(nextStep({ ...opts, pending: 3 }).action, 'review')
  assert.equal(nextStep({ ...opts, session: { ...current, reviewOnly: true } }).action, 'duels')
  assert.equal(nextStep({ ...opts, session: { ...current, demo: true } }).action, 'landing')
})

test('a total near the minimum can still need a full set of left or right attempts', () => {
  for (const length of [29, 40, 100]) {
    const current = session(1, {
      events: Array.from({ length }, (_, i) =>
        flick(i + 1, { outcome: length === 100 ? 'accurate' : 'under' }),
      ),
    })
    const opts: BriefOptions = {
      session: current,
      history: [],
      pending: 0,
      locked: false,
      fatigue: false,
      recommendation: recommend(current, []),
    }
    const brief = nextStep(opts)
    assert.match(brief.title, /8 more flicks/)
    assert.match(brief.detail, /8 to the left/)
    assert.equal(brief.progress, length / (length + 8))
  }
})
test('next step respects active guided runs and holds for fatigue and locks', () => {
  const current = session(1)
  const trial = startTrial(current, 0.3, 3000)
  const opts: BriefOptions = {
    session: current,
    history: [current],
    pending: 0,
    locked: false,
    fatigue: false,
    recommendation: recommend(current, []),
    trial,
  }
  const next = nextStep(opts)
  assert.equal(next.action, 'run')
  assert.match(next.title, /Run 2 of 4 at 0.300/)
  const unrelated = session(2, { sensitivity: 0.5 })
  const own = nextStep({ ...opts, session: unrelated, recommendation: recommend(unrelated, [current]) })
  assert.equal(own.action, 'repeat')
  assert.match(own.title, /6 more flicks at 0.500/)
  assert.equal(nextStep({ ...opts, locked: true }).action, 'practice')
  assert.equal(nextStep({ ...opts, locked: true, fatigue: true }).action, 'practice')
  assert.equal(nextStep({ ...opts, fatigue: true }).action, 'repeat')
  const changed = nextStep({
    ...opts,
    trial: undefined,
    history: [current, session(2)],
    recommendation: { ...opts.recommendation, adjustment: 2, sensitivity: 0.326 },
  })
  assert.equal(changed.action, 'optimizer')
  assert.match(changed.title, /0.326/)
})
test('score uses the last earlier qualifying run by recording time, even after a batch import', () => {
  const current = session(5, { recorded: 2000 })
  const previous = session(8, { recorded: 1800 })
  const tiny = session(9, { recorded: 1900, events: [flick(1)] })
  const history = [
    previous,
    tiny,
    session(6, { recorded: 2100 }),
    session(7, { recorded: 1700 }),
    session(3, { recorded: 1900, reviewOnly: true }),
    session(1, { recorded: 1950, dpi: 1600 }),
    session(2, { recorded: 1990, sensitivity: 0.4 }),
    session(4, { recorded: 1960, demo: true }),
  ]
  assert.equal(previousRun(current, history)?.id, previous.id)
  assert.equal(previousRun(tiny, history), undefined)
  assert.equal(previousRun({ ...current, demo: true }, history), undefined)
  assert.equal(previousRun({ ...current, reviewOnly: true }, history), undefined)
})
test('the score explanation and ranking use exactly the same measured points', () => {
  for (const events of [
    [flick(1), flick(2, { outcome: 'under', flickMs: 260 })],
    [flick(1, { smoothness: null, jitter: null })],
  ]) {
    const parts = scoreBreakdown(events)
    const earned =
      Object.values(parts.values).reduce<number>(
        (sum, n, i) => sum + (n ?? 0) * priorities.Balanced[i],
        0,
      ) / parts.denominator
    assert.ok(Math.abs(earned - performanceScore(events)) < 1e-8)
    assert.equal(Math.round(earned), summarize(events).score)
  }
  assert.equal(scoreBreakdown([flick(1, { smoothness: null, jitter: null })]).denominator, 65)
  const one = scoreBreakdown([flick(1, { outcome: 'over', flickMs: 450 })])
  assert.equal(one.values.consistency, null)
  assert.equal(one.denominator, 85)
  assert.equal(scoreBreakdown([flick(1), flick(2)]).values.consistency, 100)
  for (const priority of Object.keys(priorities) as (keyof typeof priorities)[]) {
    assert.equal(
      performanceScore(
        [flick(1, { smoothness: null, jitter: null, outcome: 'under', flickMs: 450 })],
        priority,
      ),
      0,
    )
  }
  assert.equal(performanceScore([]), 0)
})
test('guide search ranks headings, indexes formatted terms and leaves notices out', () => {
  const index = guideIndex([
    {
      label: 'Replay controls',
      title: 'Target review',
      body: h(
        Fragment,
        null,
        h('p', null, 'Check the ', h('b', null, 'warm-up'), ' rating.'),
        h('h4', null, 'No enemies detected'),
        h('p', null, 'Check your outline color.'),
        h('details', null, h('p', null, 'unrelated license')),
      ),
    },
  ])
  assert.equal(guideResults(index, 'No enemies')[0].paragraph, 2)
  assert.equal(guideResults(index, 'why no enemy')[0].section, 'No enemies detected')
  assert.equal(guideResults(index, 'Warmup')[0].paragraph, 0)
  assert.equal(guideResults(index, 'license').length, 0)
  assert.equal(guideResults(index, '[!').length, 0)
})
test('guide questions prefer exact control names over scattered words in spray tips', () => {
  const index = guideIndex([
    {
      label: 'Review',
      title: 'Spray control',
      body: h(
        Fragment,
        null,
        h('p', null, 'Check visible impacts before pulling down.'),
        h('h4', null, 'Optimizer'),
        h('p', null, 'Use ', h('b', null, 'Check impact'), ' to test one clip.'),
      ),
    },
  ])
  assert.equal(guideResults(index, 'How do I check impact?')[0].section, 'Optimizer')
  assert.equal(guideResults(index, 'visible impacts')[0].section, 'Spray control')
})
