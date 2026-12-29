import { useEffect, useRef } from 'react'
import type { AimEvent } from './types'
import { preciseClock } from './data'
import { decisionNames, type Decision, type ReviewQueue, type reviewProgress } from './reviewQueue'
import './reviewQueue.css'

interface Props {
  event: AimEvent
  progress: ReturnType<typeof reviewProgress>
  last: ReviewQueue['last']
  attached: boolean
  personal: boolean
  decide: (decision: Decision | 'skip') => void
  undo: (event: AimEvent) => void
  revisit: () => void
  close: () => void
}

export function ReviewPanel({
  event,
  progress,
  last,
  attached,
  personal,
  decide,
  undo,
  revisit,
  close,
}: Props) {
  const { total, pending, included, dismissed, skipped, reviewed, undo: previous } = progress
  const active = pending.length > 0
  const heading = useRef<HTMLHeadingElement>(null)
  const started = useRef(active)
  // Keep keyboard navigation in the panel when the final answer removes
  // the label buttons, or when Undo brings them back.
  useEffect(() => {
    if (started.current !== active) heading.current?.focus({ preventScroll: true })
    started.current = active
  }, [active])
  const reason =
    event.reviewReason === 'similar'
      ? 'This outline resembles one you rejected.'
      : 'The detector was unsure about this target.'
  return (
    <section className="card notes guidedReview" aria-label="Detection review">
      <div className="queueHeader">
        <span>Detection review</span>
        <button className="link" onClick={close}>
          Back to all flicks
        </button>
      </div>
      <div className="queueProgress">
        <div>
          <b>
            {reviewed} of {total} reviewed
          </b>
          {skipped > 0 && <span>{skipped} skipped</span>}
        </div>
        <progress aria-label="Flicks reviewed" max={Math.max(1, total)} value={reviewed} />
      </div>
      <div aria-live="polite" aria-atomic="true">
        <h2 ref={heading} tabIndex={-1}>
          {active ? 'What was the target?' : skipped ? 'Skipped flicks remain' : 'Review complete'}
        </h2>
        {active ? (
          <p>
            <time>{preciseClock(event.time)}</time> · {reason}{' '}
            {attached
              ? 'Check the ring at landing.'
              : 'Choose the recording to see the frame, or skip if you’re unsure.'}
          </p>
        ) : (
          <p>
            {included} included · {dismissed} excluded
            {skipped > 0 && '. Skipped flicks stay excluded until you review them.'}
          </p>
        )}
      </div>
      {active && (
        <div
          className="queueOptions"
          onKeyDown={(e) => {
            if (e.repeat && (e.key === 'Enter' || e.key === ' ')) e.preventDefault()
          }}
        >
          <button className="btn primary" onClick={(e) => e.detail <= 1 && decide('enemy')}>
            Confirm enemy
          </button>
          {(['ability', 'map', 'teammate', 'corpse'] as const).map((value) => (
            <button className="smallBtn" key={value} onClick={(e) => e.detail <= 1 && decide(value)}>
              {decisionNames[value]}
            </button>
          ))}
          <button className="link" onClick={(e) => e.detail <= 1 && decide('skip')}>
            Skip for now
          </button>
        </div>
      )}
      {!active && skipped > 0 && (
        <button className="btn" onClick={revisit}>
          Revisit skipped
        </button>
      )}
      {previous && last && (
        <div className="queueUndo">
          <span>
            <time>{preciseClock(last.time)}</time> · {decisionNames[last.decision]}
          </span>
          <button className="link" onClick={() => undo(previous)}>
            Undo last decision
          </button>
        </div>
      )}
      {active && (
        <p className="queueHelp">
          Confirm an enemy to count this flick. Other targets stay excluded.{' '}
          {personal && 'Labels help check future scans with the same outline color.'}
        </p>
      )}
    </section>
  )
}
