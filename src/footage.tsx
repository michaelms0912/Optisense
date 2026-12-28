import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { preciseClock } from './data'
import { loadSample } from './sample'
import measured from './sample-analysis.json'
import './footage.css'

type Moment = (typeof measured.encounters)[number] | (typeof measured.events)[number]
const moments: Moment[] = [...measured.encounters, ...measured.events].sort((a, b) => a.time - b.time)
const cues = moments.map(({ trace, time }) =>
  trace.reduce((a, b) => (Math.abs(time - a.time) < Math.abs(time - b.time) ? a : b)),
)
type Frame = (typeof cues)[number]
const motion = '(prefers-reduced-motion: no-preference) and (min-height: 650px) and (min-width: 760px)'

// Seek only to measured frames. Keep the previous canvas and matching marker
// visible during a seek. Rapid scrolling replaces the pending seek, never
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

export function Footage({ sample }: { sample: () => void }) {
  const section = useRef<HTMLElement>(null)
  const [near, load] = useState(false)
  const [index, choose] = useState(0)
  const [frame, seek] = useState(cues[0])
  const [manual, pin] = useState(false)
  useEffect(() => {
    const node = section.current!
    if (!window.IntersectionObserver) return load(true)
    const observer = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting) {
          load(true)
          observer.disconnect()
        }
      },
      { rootMargin: '240px 0px' },
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    if (!near || manual) return
    const media = matchMedia(motion)
    const node = section.current!
    let id = 0
    const update = () => {
      id = 0
      if (!media.matches) return
      const rect = node.getBoundingClientRect()
      if (rect.top > innerHeight || rect.bottom < 0) return
      const fraction = Math.max(
        0,
        Math.min(0.99999, (84 - rect.top) / Math.max(1, rect.height - innerHeight + 84)),
      )
      const step = fraction * moments.length
      const n = Math.floor(step)
      const { trace } = moments[n]
      choose(n)
      const p = step - n
      // Hold the landing for the final third of each chapter.
      const cue = trace.indexOf(cues[n])
      seek(trace[Math.round(Math.min(1, p * 1.55) * cue)])
    }
    const scroll = () => {
      if (!id && media.matches) id = requestAnimationFrame(update)
    }
    update()
    window.addEventListener('scroll', scroll, { passive: true })
    window.addEventListener('resize', scroll)
    return () => {
      cancelAnimationFrame(id)
      window.removeEventListener('scroll', scroll)
      window.removeEventListener('resize', scroll)
    }
  }, [near, manual])
  const moment = moments[index]
  return (
    <section ref={section} className="footage" aria-labelledby="clipTitle">
      <div className="footageSticky siteWidth">
        <div className="footageIntro">
          <h2 id="clipTitle">Check the ring.</h2>
          <p>
            Drag the divider to see where Optisense placed the head in this recording. If the ring
            misses, you can move it in Replays.
          </p>
          <div className="cueList" role="group" aria-label="Sample moments">
            {moments.map((m, i) => (
              <button
                key={m.time}
                aria-pressed={i === index}
                onClick={() => {
                  load(true)
                  pin(true)
                  choose(i)
                  seek(cues[i])
                }}
              >
                <span>{preciseClock(m.time).slice(3)}</span>
                <span>{'flickMs' in m ? 'Flick · ' + m.flickMs + ' ms' : 'Encounter ' + (i + 1)}</span>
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
          {near ? <Comparison frame={frame} /> : <div className="footageFrame" />}
          <figcaption>
            <span>
              {'flickMs' in moment
                ? 'Scored flick · ' + moment.direction
                : 'Near the crosshair · No scored flick'}
            </span>
            <span className="scrollPrompt">
              {manual ? <button onClick={() => pin(false)}>Follow scroll</button> : 'Scroll to scrub ↓'}
            </span>
          </figcaption>
        </figure>
      </div>
    </section>
  )
}
