import { useMemo, useState } from 'react'
import { movementGroups } from './movement'
import { preciseClock } from './data'
import type { ReviewTarget } from './types'
import './movement.css'

export function MovementReview({
  events,
  aspect,
  open,
}: {
  events: ReviewTarget[]
  aspect: number
  open: (event: ReviewTarget) => void
}) {
  const [confirmed, setConfirmed] = useState(false)
  const groups = useMemo(() => movementGroups(events, aspect, confirmed), [events, aspect, confirmed])
  const [selected, select] = useState<string>()
  const group = groups.find((g) => g.kind === selected)
  return (
    <section className="movementReview" aria-label="Movement comparison">
      <div className="duelTags">
        <h2>Movement comparison</h2>
        <label>
          <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />{' '}
          Confirmed only
        </label>
      </div>
      <p>
        Choose a row to review the duels. Only scored flicks count toward accuracy and average flick
        time. Reaction includes timed encounters.
      </p>
      {groups.length ? (
        <div className="movementTable">
          <table>
            <thead>
              <tr>
                <th>Movement</th>
                <th>Duels</th>
                <th>Estimated</th>
                <th>Accurate flicks</th>
                <th>Avg. flick</th>
                <th>Median reaction</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((row) => (
                <tr key={row.kind}>
                  <th scope="row">
                    <button
                      aria-expanded={group === row}
                      onClick={() => select(row === group ? undefined : row.kind)}
                    >
                      {row.kind} {group === row ? '−' : '+'}
                    </button>
                  </th>
                  <td>{row.events.length}</td>
                  <td>{row.estimates}</td>
                  <td>
                    {row.flicks
                      ? row.accurate +
                        ' / ' +
                        row.flicks +
                        ' · ' +
                        Math.round((100 * row.accurate) / row.flicks) +
                        '%'
                      : '—'}
                  </td>
                  <td>{row.duration === null ? '—' : row.duration + ' ms'}</td>
                  <td>{row.median === null ? '—' : Math.round(row.median) + ' ms'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p>No confirmed movements. Tag a duel above or mark a transfer shot.</p>
      )}
      {group && (
        <div className="movementClips">
          {group.events.map((event, i) => (
            <button className="smallBtn" key={i} onClick={() => open(event)}>
              {preciseClock(event.time)}
            </button>
          ))}
        </div>
      )}
      <p>
        Estimates use relative motion, swing or hold tags and distance on screen. Either player can cause
        the movement. Tag crouch sprays yourself. Choose “Unclassified” to clear an estimate.
      </p>
    </section>
  )
}
