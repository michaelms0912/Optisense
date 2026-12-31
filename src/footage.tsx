import { useImperativeHandle, type Ref, useEffect, useRef, useState, type CSSProperties } from 'react'
import { preciseClock } from './data'
import { loadSample } from './sample'
import measured from './sample-analysis.json'
import poster from './comparison.webp'
import './footage.css'

type Moment = (typeof measured.encounters)[number] | (typeof measured.events)[number]
const moments: Moment[] = [...measured.encounters, ...measured.events].sort((a, b) => a.time - b.time)
const cueSteps = moments.map(({ trace, time }) =>
  trace.reduce(
    (best, frame, i) => (Math.abs(time - frame.time) < Math.abs(time - trace[best].time) ? i : best),
    0,
  ),
)
type Frame = Moment['trace'][number]

// Seek only to measured frames. Keep the previous canvas and matching marker
// visible during a seek. Rapid frame changes replace the pending seek, never
// growing a queue of decodes or displaying one frame with another's ring.
function Comparison({ frame }: { frame: Frame }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const inset = useRef<HTMLCanvasElement>(null)
  const desired = useRef(frame)
  const request = useRef<() => void>(undefined)
  const [painted, paint] = useState<Frame>()
  const [error, fail] = useState(false)
  const [attempt, retry] = useState(0)
  const [split, slide] = useState(29)
  useEffect(() => {
    desired.current = frame
    request.current?.()
  }, [frame])
  useEffect(() => {
    const controller = new AbortController()
    const player = document.createElement('video')
    player.muted = true
    player.playsInline = true
    let url = ''
    let current: Frame | undefined
    let deadline: number | undefined
    const failed = () => {
      if (!controller.signal.aborted) fail(true)
    }
    const timeout = () => {
      clearTimeout(deadline)
      deadline = window.setTimeout(failed, 15000)
    }
    const seek = () => {
      if (player.seeking || current === desired.current || controller.signal.aborted) return
      current = desired.current
      timeout()
      player.currentTime = current.time + (measured.timeOrigin ?? 0) + 0.25 / measured.sourceFps
    }
    player.onloadedmetadata = () => {
      request.current = seek
      seek()
    }
    player.onerror = failed
    player.onseeked = () => {
      if (!current || controller.signal.aborted) return
      if (current !== desired.current) return seek()
      const scene = canvas.current?.getContext('2d')
      const detail = inset.current?.getContext('2d')
      if (!scene || !detail || !player.videoWidth) return failed()
      try {
        const { videoWidth: w, videoHeight: h } = player
        scene.drawImage(player, 0, 0, 1440, 810)
        // A 20%-wide window with four times the original magnification.
        detail.drawImage(
          player,
          (current.x - 0.025) * w,
          current.y * h - 0.025 * w,
          0.05 * w,
          0.05 * w,
          0,
          0,
          320,
          320,
        )
        clearTimeout(deadline)
        paint(current)
      } catch {
        failed()
      }
    }
    timeout()
    loadSample(controller.signal).then(({ file }) => {
      if (controller.signal.aborted) return
      url = URL.createObjectURL(file)
      player.src = url
    }, failed)
    return () => {
      clearTimeout(deadline)
      controller.abort()
      request.current = undefined
      player.onseeked = player.onerror = player.onloadedmetadata = null
      player.removeAttribute('src')
      player.load()
      if (url) URL.revokeObjectURL(url)
    }
  }, [attempt])
  const head = painted ?? frame
  const x = head.x * 1440,
    y = head.y * 810
  return (
    <div className="footageFrame" style={{ '--split': split + '%' } as CSSProperties}>
      <canvas ref={canvas} width="1440" height="810" aria-label="Original recording" />
      <div className="footageOverlay" hidden={!painted || error}>
        <svg viewBox="0 0 1440 810" aria-hidden="true">
          <path d={`M${x + 18} ${y - 18}l70 -70H1050`} />
          <circle cx={x} cy={y} r={Math.max(5, head.radius * 1440)} />
          <path d={`M${x - 19} ${y}h8m22 0h8M${x} ${y - 19}v8m0 22v8`} />
        </svg>
        <div className="headDetail">
          <canvas ref={inset} width={320} height={320} />
          <svg viewBox="0 0 320 320" aria-hidden="true">
            <circle cx={160} cy={160} r={head.radius * 6400} />
          </svg>
          <span>Head estimate · 4×</span>
        </div>
      </div>
      {error ? (
        <div className="frameWait" role="alert">
          Sample unavailable.{' '}
          <button
            onClick={() => {
              fail(false)
              paint(undefined)
              retry((a) => a + 1)
            }}
          >
            Try again
          </button>
        </div>
      ) : !painted ? (
        <div className="frameWait" role="status">
          Loading footage…
        </div>
      ) : (
        <>
          <div className="footageLabels" aria-hidden="true">
            <span>{split > 21 ? 'Original' : ''}</span>
            <span>{split < 73 ? 'Optisense' : ''}</span>
          </div>
          <span className="footageTime">{preciseClock(head.time)}</span>
          <div className="splitBar" aria-hidden="true">
            <span>‹ ›</span>
          </div>
          <input
            className="compareSlider"
            type="range"
            aria-label="Compare recording with head estimate"
            min={0}
            max={100}
            value={split}
            aria-valuetext={split + '% original'}
            onChange={(e) => slide(Number(e.target.value))}
          />
        </>
      )}
    </div>
  )
}

export function Footage({ sample, example }: { sample: () => void; example?: Ref<() => void> }) {
  const [selection, select] = useState<{ index: number; step: number } | null>(null)
  const choose = (index: number) => select({ index, step: cueSteps[index] })
  useImperativeHandle(
    example,
    () => () =>
      choose(
        Math.max(
          0,
          moments.findIndex((m) => 'flickMs' in m),
        ),
      ),
  )
  const moment = selection && moments[selection.index]
  return (
    <section id="why" tabIndex={-1} className="footage" aria-labelledby="clipTitle">
      <div className="footageLayout siteWidth">
        <div className="footageIntro">
          <h2 id="clipTitle">Where did you stop?</h2>
          <p>
            A drill tells you how well you hit a practice target. Your match shows where your crosshair
            landed as you came around a corner or stopped a strafe.
          </p>
          <p>
            Compare the original frame with the estimated head position. If the ring is off, you can move
            it in Replays or exclude the flick.
          </p>
          <div className="cueList" role="group" aria-label="Sample moments">
            {moments.map((m, i) => (
              <button
                key={m.time}
                disabled={!selection}
                aria-pressed={i === selection?.index}
                onClick={() => choose(i)}
              >
                <span>{preciseClock(m.time).slice(3)}</span>
                <span>
                  {'flickMs' in m
                    ? 'Flick ' + m.direction + ' · ' + m.flickMs + ' ms'
                    : 'Encounter ' + (i + 1) + ' · Unscored'}
                </span>
              </button>
            ))}
          </div>
          <button className="reviewSample" onClick={sample}>
            Review the full clip{' '}
            <svg aria-hidden="true" width="17" height="17" fill="none" viewBox="0 0 17 17">
              <path d="M2 15 15 2M4 2h11v11" stroke="currentColor" strokeWidth="1.6" />
            </svg>
          </button>
        </div>
        <figure>
          {selection && moment ? (
            <Comparison frame={moment.trace[selection.step]} />
          ) : (
            <img
              className="footageFrame"
              src={poster}
              width="1152"
              height="648"
              loading="lazy"
              alt="Original frame from the sample match"
            />
          )}
          {selection && moment && (
            <input
              className="exampleSeek"
              type="range"
              aria-label="Sample replay frame"
              aria-valuetext={preciseClock(moment.trace[selection.step].time)}
              min={0}
              max={moment.trace.length - 1}
              value={selection.step}
              onChange={(e) => select({ ...selection, step: e.target.valueAsNumber })}
            />
          )}
          <figcaption>
            {selection && moment ? (
              <div className="frameSteps" role="group" aria-label="Step through measured frames">
                <button
                  aria-label="Previous sample frame"
                  disabled={selection.step === 0}
                  onClick={() => select({ ...selection, step: selection.step - 1 })}
                >
                  ‹
                </button>
                <span aria-live="polite">
                  Frame {selection.step + 1} / {moment.trace.length}
                </span>
                <button
                  aria-label="Next sample frame"
                  disabled={selection.step === moment.trace.length - 1}
                  onClick={() => select({ ...selection, step: selection.step + 1 })}
                >
                  ›
                </button>
              </div>
            ) : (
              <span>Original recording · {measured.sourceFps} fps</span>
            )}
            <button
              className={selection ? 'comparisonEnd' : 'comparisonStart'}
              onClick={() => (selection ? select(null) : choose(0))}
            >
              {selection ? 'End comparison' : 'Start comparison'}
            </button>
          </figcaption>
        </figure>
      </div>
    </section>
  )
}
