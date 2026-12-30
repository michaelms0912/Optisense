import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
} from 'react'
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowDown,
  Maximize,
  Minimize,
  Pause,
  Play,
  Plus,
  Upload,
  StepBack,
  StepForward,
} from 'lucide-react'
import { clock, colors, fingerprint, labels, preciseClock, recordingTypes } from './data'
import type { AimEvent, HeadSample, Outcome, Session } from './types'
import { CustomCrosshair } from './tools'
import { labelDetection } from './feedback'
import { Picker } from './charts'
import { addFlick, landingHead, markFlick, moveLanding, resetFlick, setOutcome } from './fixes'
import { stepTime } from './trace'
import { detectionEvidence } from './evidence'
import { DetectionAudit } from './audit'
import { FlickTimeline } from './flickTimeline'
import { mistakeReel, replayBookmarks, replayFrame, replayWindow, type Bookmark } from './replayStudio'
import { simulateFlick, simulationLimits } from './replaySimulation'
import { SimulationControl, SimulationPaths } from './simulationControl'
import { ReplayDownload } from './replayDownload'
import {
  beginReview,
  decide,
  needsReview,
  reviewProgress,
  undoDecision,
  type Decision,
} from './reviewQueue'
import { ReviewPanel } from './reviewQueuePanel'
import './replayStudio.css'

const clamp = (n: number) => Math.min(1, Math.max(0, n))

// Browsers draw a focus ring on the last clicked button after any key press, so
// :focus-visible can't tell whether someone moved to it with the keyboard.
let tabbed = false
document.addEventListener('pointerdown', () => (tabbed = false), true)
document.addEventListener('keydown', (e) => e.key === 'Tab' && (tabbed = true), true)

/** Run the latest handlers for keys pressed anywhere on the page, except while typing. */
function useShortcuts(keys: Record<string, () => void>) {
  const latest = useRef(keys)
  latest.current = keys
  useEffect(() => {
    function press(e: KeyboardEvent) {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return
      // Holding X must never restore the rest of a review queue.
      if ((e.repeat || document.querySelector('.studioCinema')) && e.key.toLowerCase() === 'x') return
      const run = latest.current[e.key.length === 1 ? e.key.toLowerCase() : e.key]
      if (!run || document.querySelector('dialog[open]')) return
      const target = e.target as HTMLElement
      if (e.key !== 'Escape' && target.closest('input:not([type=checkbox]), select, textarea')) return
      if (e.key === ' ') {
        // Space still presses a control reached with the keyboard. After a
        // mouse click on one, it should play the replay instead.
        if (tabbed && target.closest('button, summary, input')) return
        target.blur()
      }
      e.preventDefault()
      run()
    }
    document.addEventListener('keydown', press)
    return () => document.removeEventListener('keydown', press)
  }, [])
}

/** Report the media time of the next displayed frame, with a fallback for older browsers. */
function nextFrame(player: HTMLVideoElement, run: (mediaTime: number) => void) {
  if ('requestVideoFrameCallback' in player) {
    const id = player.requestVideoFrameCallback((_, metadata) => run(metadata.mediaTime))
    return () => player.cancelVideoFrameCallback(id)
  }
  const id = requestAnimationFrame(() => run((player as HTMLVideoElement).currentTime))
  return () => cancelAnimationFrame(id)
}

type Mode = 'watch' | 'move' | 'add'

function Player({
  file,
  event,
  session,
  mode,
  bookmarks,
  selection,
  evidence,
  reviewing,
  reel,
  highlight,
  position,
  count,
  jump,
  move,
  add,
  leave,
}: {
  file: File
  event: AimEvent
  session: Session
  mode: Mode
  bookmarks: Bookmark[]
  selection: { time: number }
  evidence: number | null
  reviewing: boolean
  reel: number
  highlight: (index: number) => void
  position: number
  count: number
  jump: (index: number) => void
  move: (head: { x: number; y: number }, aspect: number) => void
  add: (event: AimEvent) => void
  leave: () => void
}) {
  const adding = mode === 'add'
  const playerPanel = useRef<HTMLDivElement>(null)
  const [full, setFull] = useState(false)
  const [screenError, screenFail] = useState('')
  const [trail, showTrail] = useState(true)
  const [compare, setCompare] = useState(false)
  const [candidate, change] = useState(() => simulationLimits(session.sensitivity).example)
  const [immersive, setImmersive] = useState(false)
  const browsing = mode === 'watch' && !reviewing
  const cinema = immersive && browsing
  const comparing = compare && browsing
  const simulation = useMemo(
    () => (comparing ? simulateFlick(event, session, candidate) : undefined),
    [event, session, candidate, comparing],
  )
  // Expand the existing player in place. Remounting it in a modal would
  // discard the decoded frame, scroll position and any running playback.
  const cinemaButton = useRef<HTMLButtonElement>(null)
  const exitButton = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    if (!cinema) return
    const inactive: HTMLElement[] = []
    let node: HTMLElement | null = playerPanel.current
    while (node && node !== document.body && node.parentElement) {
      for (const sibling of node.parentElement.children) {
        if (sibling !== node && sibling instanceof HTMLElement && !sibling.inert) {
          sibling.inert = true
          inactive.push(sibling)
        }
      }
      node = node.parentElement
    }
    exitButton.current?.focus({ preventScroll: true })
    return () => {
      for (const item of inactive) item.inert = false
      requestAnimationFrame(() => cinemaButton.current?.focus({ preventScroll: true }))
    }
  }, [cinema])
  useEffect(() => {
    function sync() {
      setFull(document.fullscreenElement === playerPanel.current)
    }
    document.addEventListener('fullscreenchange', sync)
    return () => document.removeEventListener('fullscreenchange', sync)
  }, [])
  async function fullscreen() {
    screenFail('')
    try {
      if (document.fullscreenElement === playerPanel.current) await document.exitFullscreen()
      else await playerPanel.current!.requestFullscreen()
    } catch {
      screenFail('Fullscreen is unavailable in this window. Try opening the site in its own tab.')
    }
  }
  // The ring while it is being placed by hand, and the first frame of a new flick.
  const [ring, setRing] = useState<HeadSample>(landingHead(event))
  const [first, setFirst] = useState<HeadSample>()
  const [problem, setProblem] = useState('')
  const scene = useRef<HTMLDivElement>(null)
  const [frameTime, display] = useState<number>()
  const video = useRef<HTMLVideoElement>(null)
  const [playing, setPlaying] = useState(false)
  const [overlay, toggle] = useState(true)
  const [zoom, magnify] = useState(false)
  const [rate, setRate] = useState('0.5×')
  const [time, seek] = useState(event.time)
  const [error, fail] = useState(false)
  // Session times start at zero. The recording's presentation timestamps may not.
  const timeOrigin = session.timeOrigin ?? 0
  const pendingSeek = useRef<{ target: number; deadline: number; timer?: number } | null>(null)
  const t = event.time
  // Missed flicks can be anywhere, so adding one opens the whole recording.
  // A manually marked flick can last up to one second. Keep its start reachable.
  const markedStart = event.added ? event.trace?.[0]?.time : undefined
  const { start, end } = adding
    ? { start: 0, end: session.duration }
    : replayWindow(event, session.duration)
  const [ratio, setRatio] = useState(session.width / session.height)
  const [ready, setReady] = useState(false)
  const [seeking, setSeeking] = useState(true)
  useEffect(() => {
    const player = video.current!
    const url = URL.createObjectURL(file)
    player.src = url
    const stop = () => player.pause()
    document.addEventListener('visibilitychange', stop)
    return () => {
      window.clearTimeout(pendingSeek.current?.timer)
      pendingSeek.current = null
      document.removeEventListener('visibilitychange', stop)
      player.pause()
      player.removeAttribute('src')
      player.load()
      URL.revokeObjectURL(url)
    }
  }, [file])
  function scrub(next: number) {
    const player = video.current!
    player.pause()
    window.clearTimeout(pendingSeek.current?.timer)
    // Nudge into the intended frame to avoid rounding down to the previous timestamp.
    const target = timeOrigin + Math.min(next + 0.0002, session.duration)
    // An identical seek may complete without presenting another frame.
    if (player.seeking || Math.abs(player.currentTime - target) > 0.000002) player.currentTime = target
    if (player.seeking) display(undefined)
    pendingSeek.current =
      timeOrigin > 0 && player.seeking ? { target, deadline: performance.now() + 8000 } : null
    setSeeking(player.seeking)
    seek(next)
  }
  function finishSeek() {
    const player = video.current!
    if (player.seeking) return
    const pending = pendingSeek.current
    // Chromium can initially report the length of a shifted MP4 as its end
    // time. Give the decoder time to extend the seekable range before
    // retrying, since an immediate seek can interrupt that work.
    if (pending && player.currentTime + 0.001 < pending.target) {
      if (performance.now() < pending.deadline) {
        pending.timer = window.setTimeout(() => {
          if (pendingSeek.current !== pending) return
          player.currentTime = pending.target
          if (player.seeking) display(undefined)
          if (!player.seeking) finishSeek()
        }, 100)
        return
      }
      // Never display the requested landing marker over a different frame.
      seek(player.currentTime - timeOrigin)
    }
    pendingSeek.current = null
    setSeeking(false)
  }
  useEffect(() => {
    setFirst(undefined)
    setProblem('')
    if (mode === 'watch') return
    setRing(landingHead(event))
    // Editing controls can be a screen below the crosshair. Reveal the
    // unscaled video frame so the sticky navigation can't cover the target.
    scene.current?.parentElement?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
  }, [mode, event])
  useEffect(() => {
    const player = video.current!
    player.playbackRate = parseFloat(rate)
  }, [rate, ready])
  function finishPlayback() {
    if (adding) return video.current!.pause()
    if (reel < 0) return scrub(t)
    video.current!.pause()
    highlight(reel + 1 < bookmarks.length ? reel + 1 : -1)
  }
  // Frame callbacks also run on paused seeks. Keep the animation-frame
  // fallback dormant while paused on older browsers.
  const nativeFrames = typeof HTMLVideoElement.prototype.requestVideoFrameCallback === 'function'
  const followFrames = ready && (nativeFrames || playing)
  useEffect(() => {
    if (!followFrames) return
    const player = video.current!
    let cancel = () => {}
    // Keep the slider at the requested time while paused, but anchor the
    // ring, frame steps and manual marks to the frame actually shown.
    function frame(mediaTime: number) {
      cancel = nextFrame(player, frame)
      const relativeTime = mediaTime - timeOrigin
      display(relativeTime)
      if (player.paused || player.seeking) return
      if (relativeTime >= end) return finishPlayback()
      seek(relativeTime)
    }
    cancel = nextFrame(player, frame)
    return () => cancel()
  }, [followFrames, end, t, timeOrigin, adding, reel, bookmarks])
  useEffect(() => {
    if (!ready) return
    if (mode === 'add') video.current!.pause()
    else if (reel >= 0) {
      scrub(start)
      resume()
    } else scrub(t)
  }, [ready, t, mode, reel, selection])
  function play() {
    const player = video.current!
    if (!player.paused) {
      player.pause()
      return
    }
    if ((!adding && Math.abs(time - t) < 0.002) || time >= end - 0.005) scrub(start)
    resume()
  }
  function resume() {
    video.current!.play().catch((e) => {
      if (e.name !== 'AbortError') fail(true)
    })
  }
  const shown = seeking || !nativeFrames ? time : (frameTime ?? time)
  const frameReady = ready && !seeking && (!nativeFrames || frameTime !== undefined)
  const step = (direction: 1 | -1) => {
    if (!adding) {
      const target = stepTime(event, shown, direction)
      if (
        target === undefined &&
        direction === -1 &&
        markedStart !== undefined &&
        shown > markedStart + 0.001
      )
        return markedStart
      return target
    }
    const target = time + direction / (session.sourceFps || 60)
    return target < 0 || target > end ? undefined : target
  }
  const previous = step(-1)
  const next = step(1)
  const go = (target?: number) => {
    if (ready && target !== undefined) scrub(target)
  }
  const { head, path, movement } = replayFrame(event, frameReady ? shown : NaN)
  const comparisonPaths = simulation?.frame(head)
  const canTrace = !event.added && (event.trace?.length ?? 0) > 1
  const tracePoints = path.map((p) => p.x * 100 + ',' + p.y * 100).join(' ')
  const fullLabel = full ? 'Exit fullscreen' : 'Enter fullscreen'
  useShortcuts({
    ' ': () => ready && play(),
    ArrowLeft: () => go(previous),
    ArrowRight: () => go(next),
    l: () => go(t),
    z: () => magnify(!zoom),
    m: () => toggle(!overlay),
    ...(mode === 'watch' && {
      f: fullscreen,
      t: () => showTrail(!trail),
    }),
    ...(browsing && { c: () => setImmersive(!immersive) }),
    ...(cinema && !full && { Escape: () => setImmersive(false) }),
    ...(mode !== 'watch' && { Escape: leave }),
  })

  function placeRing(e: PointerEvent) {
    const box = scene.current!.getBoundingClientRect()
    setProblem('')
    setRing({
      ...ring,
      x: clamp((e.clientX - box.left) / box.width),
      y: clamp((e.clientY - box.top) / box.height),
    })
  }
  function mark() {
    const player = video.current!
    player.pause()
    const here = { ...ring, time: shown }
    if (!first) {
      setFirst(here)
      return
    }
    try {
      add(markFlick(first, here, ratio))
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'Could not add this flick.')
    }
  }
  const status = !overlay
    ? 'Markers off'
    : !head
      ? 'No detection'
      : head.interpolated
        ? 'Between samples'
        : 'Head estimate'
  const offset = Math.round((shown - t) * 1000)
  const awayFromLanding = mode === 'move' && Math.abs(shown - t) > 0.001
  // Keep the screen center fixed at 3× so the viewer can judge motion.
  const origin = '50% 50%'
  const spot = (p: { x: number; y: number; radius: number }): CSSProperties => ({
    left: p.x * 100 + '%',
    top: p.y * 100 + '%',
    width: p.radius * 200 + '%',
  })
  return (
    <>
      <div
        className={'studioPlayer' + (cinema ? ' studioCinema' : '')}
        ref={playerPanel}
        style={{ '--ratio': ratio } as CSSProperties}
        role={cinema ? 'dialog' : undefined}
        aria-modal={cinema || undefined}
        aria-label={cinema ? 'Cinematic replay' : undefined}
      >
        {cinema && (
          <div className="cinemaTitle">
            <button
              className="icon"
              aria-label="Previous flick"
              onClick={() => jump(position - 1)}
              disabled={position <= 0}
            >
              <ArrowLeft size={18} />
            </button>
            <span>
              {position + 1} / {count}
            </span>
            <button
              className="icon"
              aria-label="Next flick"
              onClick={() => jump(position + 1)}
              disabled={position + 1 >= count}
            >
              <ArrowRight size={18} />
            </button>
            <b>
              {event.ignored ? 'Excluded' : labels[event.outcome]} · {event.flickMs} ms
            </b>
            <button ref={exitButton} className="smallBtn" onClick={() => setImmersive(false)}>
              Exit cinematic view
            </button>
          </div>
        )}
        <div className="studioViewport">
          <div
            className={'screen' + (mode === 'watch' ? '' : ' placing')}
            style={{ aspectRatio: ratio }}
            onPointerDown={(e) => {
              if (mode === 'watch' || !ready || e.button !== 0) return
              e.currentTarget.setPointerCapture(e.pointerId)
              placeRing(e)
            }}
            onPointerMove={(e) => {
              if (e.currentTarget.hasPointerCapture(e.pointerId)) placeRing(e)
            }}
          >
            <div
              ref={scene}
              className="scene"
              style={{ transform: zoom ? 'scale(3)' : '', transformOrigin: origin }}
            >
              <video
                muted
                playsInline
                ref={video}
                onLoadedMetadata={(e) =>
                  setRatio(e.currentTarget.videoWidth / e.currentTarget.videoHeight)
                }
                onLoadedData={() => setReady(true)}
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
                onEnded={() => video.current?.ended && finishPlayback()}
                onSeeked={finishSeek}
                onError={() => fail(true)}
              />
              {mode !== 'watch' && ready && (
                <span
                  className="marker hand"
                  tabIndex={0}
                  role="img"
                  aria-label="Head position. Use the arrow keys to move the ring."
                  style={spot(ring)}
                  onKeyDown={(e) => {
                    const dx = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
                    const dy = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0
                    if (!dx && !dy) return
                    e.preventDefault()
                    const size = e.shiftKey ? 0.01 : 0.001
                    setRing({
                      ...ring,
                      x: clamp(ring.x + dx * size),
                      y: clamp(ring.y + dy * size * ratio),
                    })
                  }}
                />
              )}
              {overlay && trail && comparisonPaths && <SimulationPaths paths={comparisonPaths} />}
              {mode === 'watch' && overlay && trail && !simulation && path.length > 1 && (
                <svg
                  aria-hidden="true"
                  className="aimTrail"
                  viewBox="0 0 100 100"
                  preserveAspectRatio="none"
                >
                  <polyline points={tracePoints} stroke="#121612" strokeWidth={4} />
                  <polyline points={tracePoints} stroke="var(--lime)" strokeWidth={2} />
                </svg>
              )}
              {mode === 'watch' && overlay && head && (
                <span
                  className={'marker' + (head.interpolated ? ' estimated' : '')}
                  style={spot(head)}
                />
              )}
              {overlay && ready && <CustomCrosshair />}
            </div>
            {overlay && ready && event.confidence && mode === 'watch' && (
              <small className={'certainty ' + event.confidence}>
                {evidence == null
                  ? event.confidence + ' confidence'
                  : evidence + '% estimated confidence'}
              </small>
            )}
            <small className="readout">
              {error
                ? 'Video unavailable'
                : !ready
                  ? 'Loading…'
                  : seeking
                    ? 'Seeking…'
                    : mode !== 'watch'
                      ? 'Place the ring'
                      : status}
            </small>
            <small className="stamp">
              {adding
                ? clock(shown) + '.' + String(Math.floor((shown % 1) * 100)).padStart(2, '0')
                : offset === 0
                  ? 'Landing'
                  : (offset > 0 ? '+' : '') + offset + ' ms'}
            </small>
          </div>
        </div>
        {error ? (
          <p role="alert">This browser cannot play this recording. Try an H.264 MP4.</p>
        ) : (
          <>
            <div className="controls">
              <button
                className="icon"
                disabled={!ready}
                aria-label={playing ? 'Pause replay' : 'Play replay'}
                onClick={play}
              >
                {playing ? <Pause /> : <Play />}
              </button>
              <button
                className="icon"
                title={adding ? 'Previous frame' : 'Previous detected frame'}
                aria-label={adding ? 'Previous frame' : 'Previous detected frame'}
                disabled={!ready || previous === undefined}
                onClick={() => go(previous)}
              >
                <StepBack size={17} />
              </button>
              <button
                className="icon"
                title={adding ? 'Next frame' : 'Next detected frame'}
                aria-label={adding ? 'Next frame' : 'Next detected frame'}
                disabled={!ready || next === undefined}
                onClick={() => go(next)}
              >
                <StepForward size={17} />
              </button>
              <input
                disabled={!ready}
                aria-label="Seek replay"
                type="range"
                min={start}
                max={end}
                step={0.001}
                value={time}
                onChange={(e) => scrub(e.target.valueAsNumber)}
              />
              <button
                className="smallBtn"
                disabled={!ready}
                aria-label="Jump to landing"
                onClick={() => scrub(t)}
              >
                Landing
              </button>
              <Picker
                label="Replay speed"
                options={['0.25×', '0.5×', '1×']}
                value={rate}
                change={setRate}
              />
              {mode === 'watch' && document.fullscreenEnabled && (
                <button className="icon" onClick={fullscreen} aria-label={fullLabel} title={fullLabel}>
                  {full ? <Minimize size={17} /> : <Maximize size={17} />}
                </button>
              )}
            </div>
            {mode !== 'watch' && (
              <div className="fixing">
                <p role="status">
                  {awayFromLanding
                    ? 'Jump to Landing to correct the head position on that frame.'
                    : mode === 'move'
                      ? 'Click the center of the head, or drag the ring onto it. The flick is scored again when you save.'
                      : !first
                        ? 'Step 1 of 2: find the frame where your aim starts moving. Click the head, then set the start.'
                        : `Step 2 of 2: started at ${clock(first.time)}. Move to the frame where your aim stops, click the head again, then add the flick.`}
                </p>
                {adding && (
                  <label>
                    Ring size
                    <input
                      type="range"
                      min={0.003}
                      max={0.04}
                      step={0.0005}
                      value={ring.radius}
                      onChange={(e) => setRing({ ...ring, radius: e.target.valueAsNumber })}
                    />
                  </label>
                )}
                {problem && <p role="alert">{problem}</p>}
                <div className="actions">
                  <button className="btn" onClick={leave}>
                    Cancel
                  </button>
                  {first && (
                    <button className="btn" onClick={() => (setFirst(undefined), setProblem(''))}>
                      Set start again
                    </button>
                  )}
                  <button
                    className="btn primary"
                    disabled={!frameReady || awayFromLanding}
                    onClick={() => (mode === 'move' ? move(ring, ratio) : mark())}
                  >
                    {mode === 'move' ? 'Save position' : first ? 'Add flick' : 'Set start'}
                  </button>
                </div>
              </div>
            )}
            <div className="checks">
              <label>
                <input type="checkbox" checked={overlay} onChange={(e) => toggle(e.target.checked)} />
                Show markers
              </label>
              {mode === 'watch' && canTrace && (
                <label>
                  <input
                    type="checkbox"
                    disabled={!overlay}
                    checked={overlay && trail}
                    onChange={(e) => showTrail(e.target.checked)}
                  />
                  Aim trail
                </label>
              )}
              <label>
                <input type="checkbox" checked={zoom} onChange={(e) => magnify(e.target.checked)} />
                3× zoom
              </label>
              {browsing && (
                <button
                  className="smallBtn simulationButton"
                  aria-pressed={comparing}
                  disabled={!ready}
                  onClick={() => {
                    setCompare(!compare)
                    if (!compare) {
                      toggle(true)
                      showTrail(true)
                      if (!playing && reel < 0) go(t)
                    }
                  }}
                >
                  Simulate sensitivity
                </button>
              )}
              {browsing && !cinema && (
                <button ref={cinemaButton} className="smallBtn" onClick={() => setImmersive(true)}>
                  Cinematic view
                </button>
              )}
              {mode === 'watch' && !reviewing && bookmarks.length > 0 && (
                <button
                  className="smallBtn reelControl"
                  disabled={!ready}
                  onClick={() => highlight(reel < 0 ? 0 : -1)}
                >
                  {reel < 0 ? 'Play highlights' : 'Stop reel'}
                </button>
              )}
            </div>
            {comparing && (
              <SimulationControl
                session={session}
                simulation={simulation}
                value={candidate}
                change={change}
                trails={overlay && trail}
              />
            )}
            {mode === 'watch' && (
              <div className="frameDetails">
                {reel >= 0 && (
                  <span role="status">
                    {reel + 1} / {bookmarks.length} · {bookmarks[reel]?.label}
                  </span>
                )}
                <time>{preciseClock(shown)}</time>
                {overlay && trail && canTrace && (
                  <span>
                    {movement
                      ? 'Δx ' +
                        Math.round(movement.x * (session.sourceWidth ?? session.width)) +
                        ' px   Δy ' +
                        Math.round(movement.y * (session.sourceHeight ?? session.height)) +
                        ' px'
                      : 'No movement sample'}
                  </span>
                )}
              </div>
            )}
          </>
        )}
        {screenError && <p role="alert">{screenError}</p>}
      </div>
      {!error && !reviewing && mode === 'watch' && (
        <>
          <p className="replayHelp">
            {event.added
              ? 'You marked this flick by hand, so only its start and landing have a ring.'
              : event.trace?.length
                ? 'Check the green ring against the head. Dashes mark frames between detections. The trail shows aim relative to the moving target. Pixel changes compare the current frame to the last detection.'
                : 'This older session only saved the landing. Analyze the clip again for head tracking.'}
          </p>
          {ready && (
            <ReplayDownload
              file={file}
              session={session}
              event={event}
              bookmarks={bookmarks}
              pause={() => {
                video.current?.pause()
                if (reel >= 0) highlight(-1)
              }}
            />
          )}
        </>
      )}
    </>
  )
}

export function Replays({
  session,
  initial,
  startReview = false,
  file,
  attach,
  revise,
}: {
  session: Session
  initial: AimEvent
  startReview?: boolean
  file?: File
  attach: (file: File) => void
  revise: (session: Session) => void
}) {
  const replayTitle = useRef<HTMLDivElement>(null)
  const [filter, setFilter] = useState('All flicks')
  const [queue, setQueue] = useState(() => (startReview ? beginReview(session.events) : undefined))
  const progress = useMemo(() => queue && reviewProgress(queue, session.events), [queue, session.events])
  const held = useMemo(() => session.events.filter(needsReview), [session.events])
  const reviewing = !!queue
  useEffect(() => {
    if (!reviewing) return
    // Keep the target visible beside the labels, including after reattaching
    // the video. Never move the page between consecutive decisions.
    replayTitle.current?.focus({ preventScroll: true })
    replayTitle.current?.scrollIntoView({ block: 'start', behavior: 'instant' })
  }, [reviewing, file])
  // Clicking the current bookmark again should also return to the landing.
  const [selection, pick] = useState({ time: initial.time })
  const [reel, setReel] = useState(-1)
  const [mistakesOnly, setMistakesOnly] = useState(false)
  const mistakes = useMemo(() => mistakeReel(session), [session])
  const showMistakes = mistakesOnly && !!mistakes.length
  const bookmarks = useMemo(
    () => (showMistakes ? mistakes : replayBookmarks(session)),
    [session, showMistakes, mistakes],
  )
  function highlight(index: number) {
    setReel(index)
    if (index >= 0) {
      setFilter('All flicks')
      pick({ time: bookmarks[index].event.time })
    }
  }
  const target = progress?.pending.find((e) => e.time === selection.time) ?? progress?.pending[0]
  const event = target ?? session.events.find((e) => e.time === selection.time) ?? session.events[0]
  const evidence = detectionEvidence(event)
  const [error, setError] = useState('')
  const [mode, setMode] = useState<Mode>('watch')
  const list = useRef<HTMLDivElement>(null)
  const replace = (next: AimEvent) => {
    setReel(-1)
    if (filter !== 'All flicks' && filter !== labels[next.outcome]) setFilter('All flicks')
    revise({ ...session, events: session.events.map((e) => (e.time === event.time ? next : e)) })
  }
  const exclude = () => {
    const { ignored, ...rest } = event
    replace(
      ignored
        ? { ...rest, feedback: event.feedback === 'enemy' ? 'enemy' : undefined }
        : { ...rest, ignored: true },
    )
  }
  const select = (next?: AimEvent) => {
    if (!next) return
    setReel(-1)
    setMode('watch')
    pick({ time: next.time })
  }
  const filtered =
    progress?.pending ??
    session.events.filter((e) => filter === 'All flicks' || labels[e.outcome] === filter)
  function begin() {
    setFilter('All flicks')
    setQueue(beginReview(session.events))
    select(needsReview(event) ? event : held[0])
  }
  function review(decision: Decision | 'skip') {
    if (!queue || !target) return
    if (decision === 'skip') {
      setQueue({ ...queue, skipped: new Set(queue.skipped).add(target.time) })
    } else {
      setQueue({ ...queue, last: { time: target.time, decision } })
      replace(decide(target, decision))
    }
    // Keep the most recently reviewed frame selected when the pass ends.
    select(filtered[position + 1] ?? filtered[0])
  }
  function undo(previous: AimEvent) {
    if (!queue) return
    const restored = undoDecision(previous)
    setQueue({ ...queue, last: undefined })
    revise({ ...session, events: session.events.map((e) => (e === previous ? restored : e)) })
    select(restored)
  }
  function closeReview() {
    setQueue(undefined)
    select(event)
    replayTitle.current?.focus({ preventScroll: true })
    replayTitle.current?.scrollIntoView({ block: 'nearest' })
  }
  useEffect(() => {
    const selected = list.current?.querySelector<HTMLElement>('.chosen')
    if (selected && list.current)
      list.current.scrollTop = selected.offsetTop - list.current.clientHeight / 2
  }, [event, queue])
  const position = filtered.indexOf(event)
  const arrows = { left: ArrowLeft, right: ArrowRight, up: ArrowUp, down: ArrowDown }
  useShortcuts({
    n: () => select(filtered[position + 1]),
    p: () => select(filtered[position - 1]),
    ...(mode !== 'add' && { x: queue ? () => review('restore') : exclude }),
  })
  const player = (
    <div className="pair replays">
      <section className="card notes">
        <div ref={replayTitle} className="cardtitle queueTitle" tabIndex={-1}>
          <h2>Flick replay</h2>
          {mode === 'add' ? (
            <b>New flick</b>
          ) : (
            <b style={{ color: colors[event.outcome] }}>
              {labels[event.outcome]} · {event.time.toFixed(3)}s
            </b>
          )}
        </div>
        {!queue && mode === 'watch' && !!held.length && (
          <div className="queueStart">
            <span>
              {held.length} {held.length === 1 ? 'flick is' : 'flicks are'} waiting for a target check.
            </span>
            <button className="link" onClick={begin}>
              Review flagged flicks <ArrowRight size={15} />
            </button>
          </div>
        )}
        {file ? (
          <Player
            file={file}
            session={session}
            event={event}
            mode={mode}
            selection={selection}
            evidence={evidence}
            reviewing={reviewing}
            bookmarks={bookmarks}
            reel={reel}
            highlight={highlight}
            position={position}
            count={filtered.length}
            jump={(index) => select(filtered[index])}
            leave={() => setMode('watch')}
            move={(head, aspect) => {
              replace(moveLanding(event, head, aspect))
              setMode('watch')
            }}
            add={(next) => {
              revise(addFlick(session, next))
              setFilter('All flicks')
              select(next)
            }}
          />
        ) : (
          <>
            <p>Reselect {session.name} for playback. Optisense only saved the analysis.</p>
            <label className="btn">
              <Upload size={16} /> Choose recording
              <input
                type="file"
                className="hidden"
                accept={recordingTypes}
                onChange={async (e) => {
                  const video = e.target.files?.[0]
                  e.target.value = ''
                  if (!video) return
                  setError('')
                  try {
                    if ((await fingerprint(video)) === session.id) {
                      attach(video)
                    } else setError('That file does not match this session.')
                  } catch {
                    setError('Unable to read this file.')
                  }
                }}
              />
            </label>
            {error && <p role="alert">{error}</p>}
          </>
        )}
        {!queue && mode !== 'add' && (
          <>
            <div className="review">
              <span>{event.ignored ? 'Excluded from results' : 'Included in results'}</span>
              <div className="actions">
                {file && mode === 'watch' && !event.added && (
                  <button
                    className="smallBtn"
                    onClick={() => {
                      setReel(-1)
                      setMode('move')
                    }}
                  >
                    Move ring
                  </button>
                )}
                {event.added && session.events.length > 1 && (
                  <button
                    className="smallBtn"
                    onClick={() => {
                      setFilter('All flicks')
                      setReel(-1)
                      revise({ ...session, events: session.events.filter((e) => e !== event) })
                    }}
                  >
                    Remove flick
                  </button>
                )}
                <button className="smallBtn" onClick={exclude}>
                  {event.ignored ? 'Restore flick' : 'Exclude flick'}
                </button>
              </div>
            </div>
            {!event.added && mode === 'watch' && (
              <div className="detectionReview">
                <label>
                  Detected target
                  <select
                    aria-label="Detection feedback"
                    value={event.feedback ?? ''}
                    onChange={(e) =>
                      replace(
                        labelDetection(event, (e.target.value || undefined) as AimEvent['feedback']),
                      )
                    }
                  >
                    <option value="">Unreviewed</option>
                    <option value="enemy">Enemy</option>
                    <option value="ability">Ability</option>
                    <option value="corpse">Fallen agent</option>
                    <option value="teammate">Teammate</option>
                    <option value="map">Map object</option>
                  </select>
                </label>
                <small>
                  {!event.feedback &&
                    event.ignored &&
                    (event.reviewReason === 'similar'
                      ? 'Similar to an outline you rejected. Confirm the enemy to include this flick. '
                      : event.confidence === 'low' &&
                        'Low confidence. Confirm an enemy to include this flick. ')}
                  {event.signature && !session.demo && !session.reviewOnly
                    ? 'Other targets are excluded. Your labels help flag similar shapes in future scans.'
                    : 'Only enemies count toward your results.'}
                </small>
              </div>
            )}
            {evidence !== null && (
              <div className="metric">
                <span>
                  Estimated detection confidence
                  <br />
                  <small>
                    Based on track continuity and head size. This score does not measure hit probability.
                  </small>
                </span>
                <b>{evidence}%</b>
              </div>
            )}
            <div className="metric">
              Outcome
              {event.detected ? (
                <button className="smallBtn" onClick={() => replace(resetFlick(event))}>
                  Undo manual fix
                </button>
              ) : (
                event.added && <small>Added by hand</small>
              )}
              <Picker
                label="Flick outcome"
                options={Object.values(labels)}
                value={labels[event.outcome]}
                change={(label) =>
                  replace(
                    setOutcome(
                      event,
                      (Object.keys(labels) as Outcome[]).find((key) => labels[key] === label)!,
                    ),
                  )
                }
              />
            </div>
            <div className="metric">
              Flick time<b>{event.flickMs} ms</b>
            </div>
            <div className="metric">
              Landing offset at {session.width} × {session.height}
              <b>
                {Math.round(event.x * session.width)} px horizontal,{' '}
                {Math.round(event.y * session.height)} px vertical
              </b>
            </div>
            <div className="metric">
              Corrections<b>{event.corrections ?? '—'}</b>
            </div>
          </>
        )}
        <details className="keys">
          <summary>Keyboard shortcuts</summary>
          <dl>
            {[
              ['Space', 'Play or pause'],
              ['← →', 'Previous or next detected frame'],
              ['L', 'Jump to landing'],
              ['N P', queue ? 'Next or previous flagged flick' : 'Next or previous flick'],
              ['X', queue ? 'Restore without a label' : 'Exclude or restore the flick'],
              ['M', 'Show or hide markers'],
              ['Z', '3× zoom'],
              ['F', 'Toggle fullscreen'],
              ...(!queue ? [['C', 'Toggle cinematic view']] : []),
              ['T', 'Show or hide the aim trail'],
            ].map(([keys, action]) => (
              <div key={keys}>
                <dt>
                  {keys.split(' ').map((key) => (
                    <kbd key={key}>{key}</kbd>
                  ))}
                </dt>
                <dd>{action}</dd>
              </div>
            ))}
          </dl>
        </details>
      </section>
      {queue && progress ? (
        <ReviewPanel
          event={event}
          progress={progress}
          last={queue.last}
          attached={!!file}
          personal={!session.demo && !session.reviewOnly && !!event.signature}
          decide={review}
          undo={undo}
          revisit={() => setQueue({ ...queue, skipped: new Set() })}
          close={closeReview}
        />
      ) : (
        <section className="card notes">
          {mode === 'watch' && (
            <FlickTimeline
              session={session}
              event={event}
              select={(item) => {
                setFilter('All flicks')
                select(item)
              }}
            />
          )}
          {mode === 'watch' && bookmarks.length > 0 && (
            <div className="autoBookmarks">
              <h2>{showMistakes ? 'Recurring mistakes' : 'Auto bookmarks'}</h2>
              {mistakes.length > 0 && (
                <label className="mistakeChoice">
                  <input
                    type="checkbox"
                    checked={showMistakes}
                    onChange={(e) => {
                      setReel(-1)
                      setMistakesOnly(e.target.checked)
                      setFilter('All flicks')
                      if (e.target.checked) select(mistakes[0].event)
                    }}
                  />{' '}
                  Use recurring mistakes for the reel
                </label>
              )}
              {showMistakes && (
                <p>
                  Up to six examples of the most frequent directional miss or repeated correction. Play
                  or download the reel from the player.
                </p>
              )}
              {bookmarks.map(({ label, event: item }) => (
                <button
                  key={item.time}
                  aria-current={item === event}
                  onClick={() => {
                    setFilter('All flicks')
                    select(item)
                    replayTitle.current?.scrollIntoView({ block: 'nearest' })
                  }}
                >
                  <time>{preciseClock(item.time)}</time>
                  {label}
                </button>
              ))}
            </div>
          )}
          <div className="cardtitle">
            <h2>Flicks</h2>
            <Picker
              label="Outcome"
              options={[
                'All flicks',
                ...Object.values(labels).filter((label) =>
                  session.events.some((e) => labels[e.outcome] === label),
                ),
              ]}
              value={filter}
              change={(v) => {
                select(session.events.find((e) => v === 'All flicks' || labels[e.outcome] === v))
                setFilter(v)
              }}
            />
          </div>
          {file && mode !== 'add' && (
            <button
              className="smallBtn addFlick"
              onClick={() => {
                setReel(-1)
                setMode('add')
              }}
            >
              <Plus size={14} /> Add a missed flick
            </button>
          )}
          <div className="flicklist" ref={list}>
            {filtered.map((e, k) => {
              const Arrow = arrows[e.direction]
              return (
                <button key={k} onClick={() => select(e)} className={e === event ? 'chosen' : ''}>
                  <Arrow size={16} aria-label={e.direction} />
                  <span style={{ color: colors[e.outcome] }}>
                    {e.ignored ? 'Excluded' : labels[e.outcome]}
                  </span>
                  {(e.added || e.detected || e.confidence === 'low') && (
                    <small>{e.added ? 'Added' : e.detected ? 'Fixed' : 'Low'}</small>
                  )}
                  {clock(e.time)}
                  <Play size={13} />
                </button>
              )
            })}
          </div>
        </section>
      )}
    </div>
  )
  return (
    <>
      {player}
      {!queue && mode === 'watch' && !!session.audit?.length && (
        <DetectionAudit
          rows={session.audit}
          omitted={session.omittedTracks}
          file={file}
          session={session}
          revise={revise}
          open={(item) => {
            setFilter('All flicks')
            select(item)
            replayTitle.current?.scrollIntoView({ block: 'start' })
          }}
        />
      )}
    </>
  )
}
