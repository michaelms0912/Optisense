import { useMemo, useState } from 'react'
import { labels, playedAt, sens } from './data'
import { flickStart } from './fixes'
import { aimPatterns, contrast, timingChecks } from './aimHistory'
import { PatternTable } from './patterns'
import { warmupPlan, readinessGroups, readinessNote } from './insightLogic'
import { included, matched } from './optimizer'
import { timestamp } from './replayPairs'
import type { AimEvent, Session } from './types'

type Observation = { event: AimEvent; value: number; detail: string }
type Drill = { name: string; minutes: number; how: string }
type Skill = {
  name: string
  measure: string
  drill: Drill
  count: number
  score: number | null
  examples: Observation[]
}

const minimum = 5
const percent = (value: boolean) => (value ? 100 : 0)

function skill(name: string, measure: string, drill: Drill, observations: Observation[]): Skill {
  const count = observations.length
  const score = count ? Math.round(observations.reduce((sum, r) => sum + r.value, 0) / count) : null
  const examples = observations
    .filter((r) => r.value < 100)
    .sort((a, b) => a.value - b.value)
    .slice(0, 4)
  return { name, measure, drill, count, score, examples }
}

/** A missing measurement contributes neither a pass nor a failure. Group timing by
 * distance so that an entire clip of wider flicks need not look inconsistent. */
export function aimFingerprint(session: Session) {
  const clip = included(session)
  const { events, width, height } = clip
  const horizontal: Observation[] = [],
    vertical: Observation[] = []
  for (const event of events) {
    const start = flickStart(event)
    if (!start) continue
    const dx = (start.x - 0.5) * width
    const dy = (start.y - 0.5) * height
    if (!dx && !dy) continue
    const across = Math.abs(dx) >= Math.abs(dy)
    const direction = across ? (dx > 0 ? 'Right' : 'Left') : dy > 0 ? 'Down' : 'Up'
    const group = across ? horizontal : vertical
    group.push({
      event,
      value: percent(event.outcome === 'accurate'),
      detail: direction + ' · ' + labels[event.outcome],
    })
  }

  const timing = timingChecks(clip).map(({ event, label, median, consistent }) => ({
    event,
    value: percent(consistent),
    detail: label + ' · ' + event.flickMs + ' ms vs ' + median + ' ms',
  }))

  return [
    skill(
      'Horizontal flicks',
      'First stops on target when the starting gap was wider than it was tall, including ties.',
      {
        name: 'Level transfers',
        minutes: 3,
        how: 'Pick two range bots at the same height. Alternate left and right. Pause on each head before you move back. Widen the gap after five clean stops.',
      },
      horizontal,
    ),
    skill(
      'Vertical flicks',
      'First stops on target when the starting gap was taller than it was wide.',
      {
        name: 'Height changes',
        minutes: 3,
        how: 'Stand near a ledge in the range. Alternate between a low mark and a higher head. Check whether your first stop lands above or below the target.',
      },
      vertical,
    ),
    skill(
      'Micro-adjustments',
      'Flicks with at most one correction in the first 350 ms after landing. Target motion can add corrections.',
      {
        name: 'One correction',
        minutes: 2,
        how: 'Aim between two close bots. After each flick, pause and allow yourself one small correction. Slow down if you need to reverse twice.',
      },
      events.flatMap((event) =>
        event.corrections === null
          ? []
          : [
              {
                event,
                value: percent(event.corrections <= 1),
                detail: event.corrections + ' corrections',
              },
            ],
      ),
    ),
    skill(
      'Tracking',
      'Average share of frames on target per flick, from landing through the next 350 ms or until the track ends.',
      {
        name: 'Follow a strafe',
        minutes: 3,
        how: 'Follow one moving bot through a full strafe. Keep the crosshair at head height as it turns. Switch directions each time the bot does.',
      },
      events.flatMap((event) =>
        event.tracking === null
          ? []
          : [{ event, value: event.tracking, detail: event.tracking + '% on target' }],
      ),
    ),
    skill(
      'Crosshair placement',
      'Flicks that started within 2% of the screen height above or below the target head.',
      {
        name: 'Pre-aim a corner',
        minutes: 2,
        how: 'Choose a corner beside a bot. Line up with its head, step behind cover and peek again. Check your height before adjusting the crosshair.',
      },
      events.map((event) => ({
        event,
        value: percent(event.placement <= 2),
        detail: event.placement.toFixed(1) + '% height gap',
      })),
    ),
    skill(
      'Timing consistency',
      'Flick times within 20% of the median for their distance. Short, medium and wide flicks each need five starts to count.',
      {
        name: 'Even tempo',
        minutes: 2,
        how: 'Choose a fixed pair of targets and repeat the same transfer ten times at a comfortable pace. Keep the distance fixed and aim for a repeatable first stop.',
      },
      timing,
    ),
  ]
}

const retest: Drill = {
  name: 'Check the same drill',
  minutes: 2,
  how: 'Record another run with the same settings and target distances. Open Practice on the new clip to compare the percentages.',
}

export function practicePlan(skills: Skill[]) {
  return skills
    .filter((s) => s.score !== null && s.score < 100 && s.count >= minimum)
    .sort((a, b) => a.score! - b.score! || b.count - a.count)
    .slice(0, 2)
}

function Routine({ focus, storage }: { focus: Skill[]; storage: string }) {
  const drills = [...focus.map((s) => s.drill), retest]
  const total = drills.reduce((sum, d) => sum + d.minutes, 0)
  const [done, mark] = useState<boolean[]>(() => {
    try {
      return drills.map((d) => sessionStorage.getItem(storage + d.name) === '1')
    } catch {
      return []
    }
  })
  const change = (i: number, checked: boolean) => {
    mark(drills.map((_, j) => (j === i ? checked : !!done[j])))
    try {
      const key = storage + drills[i].name
      if (checked) sessionStorage.setItem(key, '1')
      else sessionStorage.removeItem(key)
    } catch {
      /* Keep the checklist usable when browser storage is blocked. */
    }
  }
  const completed = done.filter(Boolean).length
  return (
    <section className="practicePlan">
      <div className="cardtitle">
        <h2>{total}-minute routine</h2>
        <span aria-live="polite">
          {completed} of {drills.length} done
        </span>
      </div>
      <p>Start with the lowest percentages from at least five measurements each.</p>
      {drills.map((d, i) => (
        <label key={d.name}>
          <input
            type="checkbox"
            checked={!!done[i]}
            onChange={(e) => change(i, e.currentTarget.checked)}
            aria-label={d.name}
          />
          <span>
            <strong>{d.name}</strong>
            {d.how}
          </span>
          <b>{d.minutes} min</b>
        </label>
      ))}
    </section>
  )
}

interface Props {
  session: Session
  history?: Session[]
  replay: (event: AimEvent) => void
}
function Fingerprint({ session, history, replay }: Props) {
  const skills = useMemo(() => aimFingerprint(session), [session])
  const plan = practicePlan(skills)
  const [selected, select] = useState<string>()
  const active =
    skills.find((s) => s.name === selected) ?? plan[0] ?? skills.find((s) => s.count) ?? skills[0]
  if (!skills.some((s) => s.count))
    return (
      <section>
        <h2>No flicks included</h2>
        <p>Review excluded flicks in Replays or analyze a new clip.</p>
      </section>
    )
  return (
    <>
      <div className="aimFingerprint">
        <section>
          <h2>Aim fingerprint</h2>
          <p>Select a skill to see how it was measured and review individual flicks.</p>
          <div className="skillList">
            {skills.map((s) => (
              <button key={s.name} aria-pressed={s === active} onClick={() => select(s.name)}>
                {s.name}
                <span aria-hidden>
                  <i style={{ width: (s.score ?? 0) + '%' }} />
                </span>
                <b>{s.score === null ? '—' : s.score + '%'}</b>
              </button>
            ))}
          </div>
        </section>
        <section className="skillDetail" aria-live="polite">
          <h2>{active.name}</h2>
          <p>{active.measure}</p>
          <p>
            {active.count
              ? active.count +
                (active.count === 1 ? ' flick' : ' flicks') +
                (active.count < minimum ? ' · Small sample' : '')
              : 'No qualifying measurements in this clip.'}
          </p>
          {!!active.examples.length && (
            <div className="practiceExamples">
              <h3>Review in Replays</h3>
              {active.examples.map(({ event, detail }) => (
                <button key={event.time} onClick={() => replay(event)}>
                  <b>{timestamp(event.time)}</b> <span>{detail}</span>
                  <svg
                    aria-hidden="true"
                    width="14"
                    height="14"
                    viewBox="0 0 14 14"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.4"
                  >
                    <path d="M2 12 11 3 M3 3h8v8" />
                  </svg>
                </button>
              ))}
            </div>
          )}
          <h3>
            {active.drill.name} · {active.drill.minutes} min
          </h3>
          <p>{active.drill.how}</p>
        </section>
      </div>
      {history &&
        (session.demo || session.reviewOnly ? (
          <p>
            Analyze your own recordings to see Aim DNA, your weekly training plan and the warm-up finder.
            Samples and review-only recordings stay out of your history comparisons.
          </p>
        ) : (
          <HistoryCoach session={session} history={history} />
        ))}
      {plan.length ? (
        <Routine
          key={plan.map((s) => s.name).join()}
          focus={plan}
          storage={'optisense.practice.' + session.id + '.' + session.date + '.'}
        />
      ) : (
        <p>
          {skills.some((s) => s.count >= minimum)
            ? 'Every skill with at least five measurements reached 100%. Try a longer run or vary the target distances.'
            : 'Record at least five flicks for a suggested routine. You can try each skill’s drill now.'}
        </p>
      )}
    </>
  )
}

export function Practice(props: Props) {
  return <Fingerprint key={props.session.id} {...props} />
}

// An older recording should never receive coaching based on a later result.
// Average each qualifying run once, so a long match cannot erase a short retest.
export function trainingHistory(session: Session, history: Session[]) {
  if (session.demo || session.reviewOnly) return
  const earlier = matched(session, history)
    .filter((s) => s.sensitivity === session.sensitivity && playedAt(s) < playedAt(session))
    .sort((a, b) => playedAt(b) - playedAt(a))
    .slice(0, 5)
  const current = included(session)
  if (!current.events.length) return
  const clips = [current, ...earlier]
  const runs = clips.map(aimFingerprint)
  const skills = runs[0].flatMap((skill, i) => {
    if (skill.count < minimum || skill.score === null) return []
    const prior = runs
      .slice(1)
      .flatMap((run) => (run[i].count >= minimum && run[i].score !== null ? [run[i].score] : []))
    const total = prior.reduce((sum, n) => sum + n, 0)
    return [
      {
        ...skill,
        score: skill.score,
        runs: prior.length + 1,
        before: prior.length ? Math.round(total / prior.length) : null,
        average: Math.round((total + skill.score) / (prior.length + 1)),
      },
    ]
  })
  const deficits = skills.filter((s) => s.average < 100)
  const repeated = deficits.filter((s) => s.before !== null)
  const ranked = (repeated.length ? repeated : deficits).sort(
    (a, b) => a.average - b.average || b.runs - a.runs || b.count - a.count,
  )
  const patterns = aimPatterns(clips)
  const gap = contrast(patterns.directions) ?? contrast(patterns.movements)
  const tied = ranked.length > 1 && ranked[0].average === ranked[1].average
  const warmup = warmupPlan(clips)
  const readiness = readinessNote(readinessGroups(clips, 'warmup'), 'warmup')
  return { clips, ...patterns, gap, tied, focus: ranked[0], secondary: ranked[1], warmup, readiness }
}

function HistoryCoach({ session, history }: { session: Session; history: Session[] }) {
  const data = useMemo(() => trainingHistory(session, history), [session, history])
  if (!data) return null
  const { clips, directions, movements, focus, secondary, gap, tied, warmup, readiness } = data
  const change = focus?.before != null ? focus.score - focus.before : null
  return (
    <div className="halves historyCoach">
      <section>
        <h2>Aim DNA</h2>
        <p>
          Sensitivity fingerprint at {sens(session.sensitivity)} · {session.dpi} DPI. This recording
          {clips.length > 1
            ? ' and ' +
              (clips.length - 1) +
              ' earlier ' +
              (clips.length === 2 ? 'run' : 'runs') +
              ' with matching settings.'
            : ' only. Add matching runs to compare up to five earlier results.'}
        </p>
        <PatternTable label="Direction" rows={directions} showBias />
        <PatternTable label="Movement" rows={movements} showBias />
        <p>
          {movements.length
            ? 'Movement includes classified flicks only. Confirm estimates in Duels.'
            : 'Tag movement in Duels to see how peeks, holds and other movements compare.'}{' '}
          Comparisons need five flicks per group. We flag accuracy gaps of ten points or a difference of
          15 points between overflicks and underflicks.
        </p>
      </section>
      <section>
        <h2>Weekly training plan</h2>
        {focus ? (
          <>
            <p className="prioritySkill">
              {tied ? 'Tied for lowest' : focus.before === null ? 'First focus' : 'Biggest weakness'} ·{' '}
              {focus.name}
            </p>
            <p>
              You averaged {focus.average}% over {focus.runs} {focus.runs === 1 ? 'run' : 'runs'}. The
              plan prioritizes your lowest repeated score and counts runs with at least five
              measurements.
              {change === null ? (
                ' Repeat this drill to set a comparison.'
              ) : (
                <>
                  {' '}
                  This run scored {focus.score}% against {focus.before}% earlier.{' '}
                  {change >= 5
                    ? 'Keep the same pace and test a wider gap.'
                    : change <= -5
                      ? 'Slow the drill down and check your first stop.'
                      : 'Repeat at the same pace before increasing the difficulty.'}
                </>
              )}
            </p>
            <details open>
              <summary>Seven days · {focus.drill.name}</summary>
              <ol className="trainingWeek">
                <li>Record a baseline of 20 attempts at {sens(session.sensitivity)}.</li>
                <li>
                  <b>
                    {focus.drill.name} · {focus.drill.minutes} min.
                  </b>{' '}
                  {focus.drill.how}
                </li>
                <li>
                  {gap
                    ? 'Alternate “' +
                      gap.worst.label +
                      '” and “' +
                      gap.best.label +
                      '” for five attempts each. Compare the first stops.'
                    : 'Repeat the same drill, starting from the opposite side.'}
                </li>
                <li>Take a break. Review two first stops from day one in Replays.</li>
                <li>
                  {secondary ? (
                    <>
                      <b>
                        {secondary.drill.name} · {secondary.drill.minutes} min.
                      </b>{' '}
                      {secondary.drill.how}
                    </>
                  ) : (
                    'Repeat “' + focus.drill.name + '” at the same speed.'
                  )}
                </li>
                <li>
                  Repeat “{focus.drill.name}” for two {focus.drill.minutes}-minute sets with a break
                  between them.
                </li>
                <li>
                  Record 20 attempts under day one’s conditions. Compare {focus.name.toLowerCase()} in
                  Practice.
                </li>
              </ol>
            </details>
          </>
        ) : (
          <p>
            Record at least five attempts per skill. The plan targets the lowest measured skill below
            100%, favoring skills you tested across runs.
          </p>
        )}
        <details>
          <summary>
            Warm-up finder{warmup.target ? ' · Try ' + warmup.target.label.toLowerCase() : ''}
          </summary>
          <p>{warmup.note}</p>
          <p>
            {readiness ??
              'Rate how warmed up you feel from 1 to 10. Compare two ratings with two runs of 20 flicks each.'}
          </p>
        </details>
      </section>
    </div>
  )
}
