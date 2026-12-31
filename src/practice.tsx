import { useEffect, useMemo, useState } from 'react'
import { labels, sens, storeName } from './data'
import { flickStart } from './fixes'
import { aimPatterns, missBias, timingChecks } from './aimHistory'
import { included } from './optimizer'
import { timestamp } from './replayPairs'
import { WarmupRoutine } from './warmupRoutine'
import { findRetest, readRetest, type Retest } from './warmupTimer'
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
      'First stops on target when the horizontal gap was at least as large as the vertical gap.',
      {
        name: 'Level transfers',
        minutes: 3,
        how: 'Alternate between two bots at the same height. Pause on each head. Widen the gap after five clean stops.',
      },
      horizontal,
    ),
    skill(
      'Vertical flicks',
      'First stops on target when the vertical gap was larger than the horizontal gap.',
      {
        name: 'Height changes',
        minutes: 3,
        how: 'Alternate between a low mark and a higher head. Check whether you stop above or below the target.',
      },
      vertical,
    ),
    skill(
      'Micro-adjustments',
      'Flicks with at most one correction in the first 350 ms after landing. Target motion can add corrections.',
      {
        name: 'One correction',
        minutes: 2,
        how: 'Flick between two nearby bots. Allow one small correction. Slow down if you reverse twice.',
      },
      events.flatMap((event) =>
        event.corrections === null
          ? []
          : [
              {
                event,
                value: percent(event.corrections <= 1),
                detail: event.corrections + (event.corrections === 1 ? ' correction' : ' corrections'),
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
        how: 'Follow a moving bot through a full strafe. Keep your crosshair at head height as it turns.',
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
        how: 'Line up with a bot’s head. Step behind cover and peek again. Check your height before adjusting.',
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
        how: 'Repeat the same flick between two targets ten times. Keep the pace steady and check your first stop.',
      },
      timing,
    ),
  ]
}

export function practicePlan(skills: Skill[]) {
  return skills
    .filter((s) => s.score !== null && s.score < 100 && s.count >= minimum)
    .sort((a, b) => a.score! - b.score! || b.count - a.count)
    .slice(0, 2)
}

function readComparison(key: string) {
  try {
    return readRetest(localStorage.getItem(key))
  } catch {
    return undefined
  }
}

export function retestRows(pair: NonNullable<ReturnType<typeof findRetest>>) {
  const scores = (clip: Session) => {
    const skills = aimFingerprint(clip)
    return [
      {
        name: 'First stop on target',
        count: clip.events.length,
        score: Math.round(
          (100 * clip.events.filter((e) => e.outcome === 'accurate').length) / clip.events.length,
        ),
      },
      ...skills.filter((s) => pair.test.skills.includes(s.name)),
    ]
  }
  const later = pair.next ? scores(pair.next) : []
  return scores(pair.baseline).map((before, index) => {
    const after = later[index]
    const change =
      before.count >= minimum && before.score !== null && after?.count >= minimum && after.score !== null
        ? after.score - before.score
        : null
    return { before, after, change }
  })
}

function Routine({ session, history, uid, repeat, plan }: Props & { plan: Skill[] }) {
  const key = storeName(uid) + '.retest'
  const [test, setTest] = useState(() => readComparison(key))
  const [blocked, warn] = useState(false)
  const canTrack = !session.demo && !session.reviewOnly && !!history
  // Timers are per tab, but only the newest comparison is saved per account.
  useEffect(() => {
    if (!canTrack) return
    const sync = (event: StorageEvent) => {
      if (event.key === key || event.key === null) {
        setTest(readComparison(key))
        warn(false)
      }
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [canTrack, key])
  const pair = useMemo(
    () => (canTrack && history ? findRetest(test, history) : undefined),
    [test, history, canTrack],
  )
  // Starting a short drill must not replace a saved, usable comparison.
  const canStartComparison = canTrack && included(session).events.length >= minimum
  const names = plan.map((s) => s.name)
  const storage = [storeName(uid), 'practice', session.id, session.date, ...names].join('.')

  function link(next?: Retest) {
    setTest(next)
    try {
      if (next) localStorage.setItem(key, JSON.stringify(next))
      else {
        const latest = readComparison(key)
        // A second tab may have started a new plan before the storage event arrived.
        if (latest && (latest.id !== test?.id || latest.started !== test.started)) {
          setTest(latest)
          return
        }
        localStorage.removeItem(key)
      }
      warn(false)
    } catch {
      warn(true)
    }
  }
  const baseline = pair?.baseline
  const bias = useMemo(
    () => missBias(aimPatterns([session]).directions.filter((d) => Math.max(d.over, d.under) >= 2)),
    [session],
  )
  return (
    <>
      <WarmupRoutine
        key={storage}
        storage={storage}
        trackable={canStartComparison}
        replacesComparison={!!pair}
        drills={plan.map((s) => ({
          ...s.drill,
          evidence: s.name + ' · ' + s.score + '% over ' + s.count + ' flicks',
        }))}
        begin={(minutes, started) => {
          if (canStartComparison)
            link({ id: session.id, date: session.date, started, skills: names, minutes })
        }}
        reset={(started) => {
          if (baseline?.id === session.id && !pair?.next && test?.started === started) link()
        }}
      />
      {bias && (
        <p className="practiceBias">
          <strong>
            {bias.label} · {bias.count} flicks
          </strong>
          {bias.lead > 0
            ? bias.overRate + '% went past the head. Start braking a little earlier in this direction.'
            : bias.underRate + '% stopped short. Try reaching the head in one motion at a slower pace.'}
        </p>
      )}
      {canTrack && (pair || blocked) && (
        <section className="practiceRetest">
          <div className="cardtitle">
            <h2>Warm-up check</h2>
            {pair && (
              <button className="link" onClick={() => link()}>
                Clear comparison
              </button>
            )}
          </div>
          {blocked && (
            <p role="alert">
              Couldn’t save the comparison on this device. Check your browser storage permissions.
            </p>
          )}
          {pair && baseline && (
            <>
              <p>
                {pair.test.minutes}-minute plan · {baseline.mode} · {sens(baseline.sensitivity)} ·{' '}
                {baseline.dpi} DPI
                <br />
                Baseline <strong>{baseline.name}</strong>
                {pair.next && (
                  <>
                    {' '}
                    · Next <strong>{pair.next.name}</strong>
                  </>
                )}
              </p>
              {pair.next ? (
                <>
                  <div className="patternTable">
                    <table aria-label="Warm-up results">
                      <thead>
                        <tr>
                          <th>Skill</th>
                          <th>Before</th>
                          <th>Next</th>
                          <th>Change</th>
                        </tr>
                      </thead>
                      <tbody>
                        {retestRows(pair).map(({ before, after, change }) => (
                          <tr key={before.name}>
                            <th scope="row">{before.name}</th>
                            {[before, after].map((s, i) => (
                              <td key={i}>
                                {s.score === null ? '—' : s.score + '%'}
                                <small>{s.count} tries</small>
                              </td>
                            ))}
                            <td>{change === null ? '—' : (change > 0 ? '+' : '') + change + ' pp'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <p>
                    Change is in percentage points (pp). A dash means a run has fewer than five
                    measurements for that skill.
                  </p>
                </>
              ) : (
                <>
                  <p>
                    Record the same drill with the same setup and at least five included flicks. Practice
                    compares the first matching clip recorded and imported after you start. Missing
                    recording dates use the import time.
                  </p>
                  {baseline.id === session.id && repeat && (
                    <button className="btn" onClick={repeat}>
                      Import retest
                    </button>
                  )}
                </>
              )}
            </>
          )}
        </section>
      )}
    </>
  )
}

interface Props {
  session: Session
  history?: Session[]
  uid?: string
  repeat?: () => void
  replay: (event: AimEvent) => void
}
function Fingerprint(props: Props) {
  const { session, replay } = props
  const skills = useMemo(() => aimFingerprint(session).filter((s) => s.count), [session])
  const plan = practicePlan(skills)
  const [selected, select] = useState<string>()
  const active = skills.find((s) => s.name === selected) ?? plan[0] ?? skills[0]
  if (!active)
    return (
      <section>
        <h2>No flicks included</h2>
        <p>Review excluded flicks in Replays or analyze a new clip.</p>
      </section>
    )
  return (
    <>
      <Routine {...props} plan={plan} />
      <div className="aimFingerprint">
        <section>
          <h2>Skills in this clip</h2>
          <p>Choose a skill to see the scoring rule and replay examples.</p>
          <div className="skillList">
            {skills.map((s) => (
              <button key={s.name} aria-pressed={s === active} onClick={() => select(s.name)}>
                {s.name}
                <span aria-hidden>
                  <i style={{ width: (s.score ?? 0) + '%' }} />
                </span>
                <b>{s.score}%</b>
              </button>
            ))}
          </div>
        </section>
        <section className="skillDetail" aria-live="polite">
          <h2>{active.name}</h2>
          <p>{active.measure}</p>
          <p>
            {active.count} {active.count === 1 ? 'flick' : 'flicks'}
            {active.count < minimum && ' · Small sample'}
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
          {!plan.includes(active) && (
            <>
              <h3>
                {active.drill.name} · {active.drill.minutes} min
              </h3>
              <p>{active.drill.how}</p>
            </>
          )}
        </section>
      </div>
    </>
  )
}

export function Practice(props: Props) {
  return <Fingerprint key={storeName(props.uid) + '.' + props.session.id} {...props} />
}
