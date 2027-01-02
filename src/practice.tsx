import { useEffect, useMemo, useState } from 'react'
import { sens, storeName } from './data'
import { FlickPractice } from './flickPractice'
import { aimFingerprint, minimum, personalizedPlan, type Skill } from './practicePlan'
import { retestFeedback, retestRows } from './retestFeedback'
import { aimPatterns, missBias } from './aimHistory'
import { included } from './optimizer'
import { timestamp } from './replayPairs'
import { WarmupRoutine } from './warmupRoutine'
import { findRetest, readRetest, type Retest } from './warmupTimer'
import type { AimEvent, Session } from './types'

export { aimFingerprint, practicePlan } from './practicePlan'
export { retestRows } from './retestFeedback'

function readComparison(key: string) {
  try {
    return readRetest(localStorage.getItem(key))
  } catch {
    return undefined
  }
}

function Routine({ session, history, uid, repeat, plan }: Props & { plan: Skill[] }) {
  const key = storeName(uid) + '.retest'
  const [test, setTest] = useState(() => readComparison(key))
  const [blocked, warn] = useState(false)
  const canTrack = !session.demo && !!history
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
  const count = included(session).events.length
  const canStartComparison = canTrack && !session.reviewOnly && count >= minimum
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
  const rows = useMemo(() => (pair?.next ? retestRows(pair) : undefined), [pair])
  const feedback = pair && history && retestFeedback(pair, history, rows)
  const bias = useMemo(
    () => missBias(aimPatterns([session]).directions.filter((d) => Math.max(d.over, d.under) >= 2)),
    [session],
  )
  const comparison = canTrack && (pair || blocked) && (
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
          {feedback && <p className="practiceBias">{feedback}</p>}
          {rows ? (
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
                    {rows.map(({ before, after, change }) => (
                      <tr key={before.name}>
                        <th scope="row">{before.name}</th>
                        {[before, after].map((s, i) => (
                          <td key={i}>
                            {s.score === null ? '—' : s.score + '%'}
                            <small>{s.count} tries</small>
                          </td>
                        ))}
                        <td data-change={!change ? 'flat' : change < 0 ? 'down' : 'up'}>
                          {change === null ? '—' : (change > 0 ? '+' : '') + change + ' pp'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p>
                Change is in percentage points (pp). A dash means a run has fewer than five measurements
                for that skill.
              </p>
            </>
          ) : (
            <>
              <p>
                Record the same drill with the same setup and at least five included flicks. Practice
                compares the first matching clip recorded and imported after you start. Missing recording
                dates use the import time.
              </p>
              {repeat && (
                <button className="btn" onClick={() => repeat(baseline)}>
                  Import retest
                </button>
              )}
            </>
          )}
        </>
      )}
    </section>
  )
  // Show the outcome of a retest before suggesting another timer.
  if (!count) return comparison
  const leadWithResults = pair?.next
    ? session.id === pair.next.id
    : !!feedback && baseline?.id !== session.id
  return (
    <>
      {leadWithResults && comparison}
      <WarmupRoutine
        key={storage}
        storage={storage}
        trackable={canStartComparison}
        replacesComparison={!!pair}
        drills={plan.map((s) => ({
          ...s.drill,
          evidence:
            s.name +
            ' · ' +
            s.score +
            '% over ' +
            s.count +
            ' flicks' +
            (s.drill.evidence ? ' · ' + s.drill.evidence : ''),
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
      {!leadWithResults && comparison}
    </>
  )
}

interface Props {
  session: Session
  history?: Session[]
  uid?: string
  repeat?: (baseline: Session) => void
  replay: (event: AimEvent) => void
}
function Fingerprint(props: Props) {
  const { session, replay } = props
  const skills = useMemo(() => aimFingerprint(session).filter((s) => s.count), [session])
  const plan = useMemo(
    () => personalizedPlan(session, props.history ?? [], skills),
    [session, props.history, skills],
  )
  const [selected, select] = useState<string>()
  const active = skills.find((s) => s.name === (selected ?? plan[0]?.name)) ?? skills[0]
  if (!active)
    return (
      <>
        <section>
          <h2>No flicks included</h2>
          <p>Review excluded flicks in Replays or analyze a new clip.</p>
        </section>
        <Routine {...props} plan={plan} />
      </>
    )
  return (
    <>
      <FlickPractice session={session} replay={replay} />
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
          {!plan.some((s) => s.name === active.name) && (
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
