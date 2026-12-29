import { useEffect, useMemo, useRef, useState } from 'react'
import { preciseClock } from './data'
import { download } from './backup'
import { sampleFrames } from './video'
import type { AuditEntry, Session, AimEvent } from './types'
import './audit.css'

function Still({ row, file }: { row: AuditEntry; file: File }) {
  const image = useRef<HTMLCanvasElement>(null)
  const [status, setStatus] = useState('Seeking…')
  useEffect(() => {
    let mounted = true
    // Stored times can round down slightly. Seek just inside the recorded frame.
    setStatus('Seeking…')
    const job = sampleFrames(file, row.time + 0.0002)
    job.result
      .then(({ frames: [frame] }) => {
        if (!mounted) return
        const canvas = image.current!
        canvas.width = frame.width
        canvas.height = frame.height
        canvas
          .getContext('2d')!
          .putImageData(new ImageData(frame.pixels, frame.width, frame.height), 0, 0)
        setStatus(Math.abs(frame.time - row.time) > 0.005 ? 'Exact frame unavailable.' : '')
      })
      .catch(() => {
        if (mounted) setStatus('Unable to read this frame.')
      })
    return () => {
      mounted = false
      job.cancel()
    }
  }, [file, row.time])
  return (
    <div className="trackStill">
      <canvas hidden={!!status} ref={image} aria-label="Recorded frame with candidate position" />
      {status ? (
        <p role="status">{status}</p>
      ) : (
        <i style={{ left: row.x * 100 + '%', top: row.y * 100 + '%' }} />
      )}
    </div>
  )
}

interface Props {
  rows: AuditEntry[]
  omitted?: number
  file?: File
  session?: Session
  revise?: (s: Session) => void
  open?: (event: AimEvent) => void
}

export function DetectionAudit({ rows, omitted, file, session, revise, open }: Props) {
  const [filter, change] = useState('all')
  const [page, go] = useState(0)
  const [selected, pick] = useState<number>()
  const [expanded, toggle] = useState(false)
  const filtered = useMemo(
    () =>
      expanded
        ? rows
            .map((row, index) => ({ row, index }))
            .filter(({ row }) => filter === 'all' || (filter === 'accepted') === row.accepted)
        : [],
    [expanded, rows, filter],
  )
  const perPage = 6
  const current = selected === undefined ? undefined : rows[selected]
  // Held landings are in the replay list too. Keep a single label per
  // detection, even when the detector initially excluded the flick.
  const event =
    current &&
    session?.events.find(
      (e) =>
        !e.added &&
        Math.abs(e.time - current.time) < 0.0001 &&
        (current.accepted || (e.confidence === 'low' && e.signature === current.signature)),
    )
  const canLearn = session && !session.reviewOnly && !session.demo && revise
  return (
    <details className="trackAudit" onToggle={(e) => toggle(e.currentTarget.open)}>
      <summary>
        Detection audit · {rows.length.toLocaleString()} {rows.length === 1 ? 'decision' : 'decisions'}
      </summary>
      {expanded && (
        <>
          <p>
            Select a track to see where the detector placed the head. A rejected track may show a real
            enemy without a clear flick. This log shows the original scan, before any corrections.
          </p>
          {!!omitted && (
            <p>
              Log limit reached. {omitted.toLocaleString()} further decisions omitted. All scored flicks
              are saved separately.
            </p>
          )}
          <div className="auditActions">
            <select
              aria-label="Detection decisions"
              value={filter}
              onChange={(e) => {
                e.stopPropagation()
                change(e.target.value)
                go(0)
                pick(undefined)
              }}
            >
              <option value="all">All tracks</option>
              <option value="accepted">Accepted</option>
              <option value="rejected">Rejected</option>
            </select>
            <button
              type="button"
              className="smallBtn"
              onClick={() =>
                download(
                  'Optisense-audit.json',
                  JSON.stringify({
                    detector: session?.detector ?? __DETECTOR__,
                    omitted: omitted ?? 0,
                    rows,
                  }),
                  'application/json',
                )
              }
            >
              Download log
            </button>
          </div>
          {!filtered.length && <p>No decisions match this filter.</p>}
          {filtered.slice(page * perPage, (page + 1) * perPage).map(({ row, index }) => (
            <button
              key={index}
              type="button"
              className="decisionLine"
              aria-pressed={selected === index}
              onClick={() => pick(index === selected ? undefined : index)}
            >
              <time>{preciseClock(row.time)}</time>
              <span>
                <b>{row.accepted ? 'Accepted' : 'Rejected'}</b> · {row.frames}{' '}
                {row.frames === 1 ? 'frame' : 'frames'}
                <br />
                {row.reason}
              </span>
            </button>
          ))}
          {filtered.length > perPage && (
            <div className="auditActions">
              <button
                type="button"
                className="smallBtn"
                disabled={!page}
                onClick={() => {
                  go(page - 1)
                  pick(undefined)
                }}
              >
                Previous tracks
              </button>
              <span>
                {page + 1} / {Math.ceil(filtered.length / perPage)}
              </span>
              <button
                type="button"
                className="smallBtn"
                disabled={(page + 1) * perPage >= filtered.length}
                onClick={() => {
                  go(page + 1)
                  pick(undefined)
                }}
              >
                Next tracks
              </button>
            </div>
          )}
          {current && (
            <div className="auditInspect">
              {file ? (
                <Still key={selected} row={current} file={file} />
              ) : (
                <p>Reattach the recording for the original frame.</p>
              )}
              <p>
                {preciseClock(current.start)} – {preciseClock(current.end)} ·{' '}
                {preciseClock(current.time)} selected
              </p>
              {event && open && (
                <button type="button" className="smallBtn" onClick={() => open(event)}>
                  Review flick · {event.ignored ? 'excluded' : 'included'}
                </button>
              )}
              {canLearn && !event && !current.accepted && current.signature && (
                <>
                  <label>
                    Target in this frame
                    <select
                      aria-label="Audit target"
                      value={current.feedback ?? ''}
                      onChange={(e) => {
                        const feedback = (e.target.value || undefined) as AuditEntry['feedback']
                        revise({
                          ...session,
                          audit: rows.map((item, i) => (i === selected ? { ...item, feedback } : item)),
                        })
                      }}
                    >
                      <option value="">Unlabeled</option>
                      <option value="enemy">Enemy</option>
                      <option value="ability">Ability</option>
                      <option value="map">Map object</option>
                      <option value="teammate">Teammate</option>
                      <option value="corpse">Fallen player</option>
                    </select>
                  </label>
                  <p>
                    This label helps check future scans of the same outline color. It won’t add a flick
                    to this session.
                  </p>
                </>
              )}
            </div>
          )}
        </>
      )}
    </details>
  )
}
