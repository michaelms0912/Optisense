import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowDown,
  Pause,
  Play,
  Plus,
  Upload,
  StepBack,
  StepForward,
} from 'lucide-react'
import { clock, colors, fingerprint, labels, recordingTypes } from './data'
import type { AimEvent, HeadSample, Outcome, Session } from './types'
import { CustomCrosshair } from './tools'
import { labelDetection } from './feedback'
import { Picker } from './charts'
import { addFlick, landingHead, markFlick, moveLanding, resetFlick, setOutcome } from './fixes'
import { estimateHead, stepTime } from './trace'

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
      const run = latest.current[e.key.length === 1 ? e.key.toLowerCase() : e.key]
      if (!run || document.querySelector('dialog[open]')) return
      const target = e.target as HTMLElement
      if (target.closest('input:not([type=checkbox]), select, textarea')) return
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
  move,
  add,
  leave,
}: {
  file: File
  event: AimEvent
  session: Session
  mode: Mode
  move: (head: { x: number; y: number }, aspect: number) => void
  add: (event: AimEvent) => void
  leave: () => void
}) {
  const adding = mode === 'add'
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
  const start = adding ? 0 : Math.max(0, Math.min(t - 0.6, markedStart ?? t))
  const end = adding ? session.duration : Math.min(session.duration, t + 0.45)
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
      if (relativeTime >= end) {
        if (adding) player.pause()
        else scrub(t)
        return
      }
      seek(relativeTime)
    }
    cancel = nextFrame(player, frame)
    return () => cancel()
  }, [followFrames, end, t, timeOrigin, adding])
  useEffect(() => {
    if (!ready) return
    if (mode === 'add') video.current!.pause()
    else scrub(t)
  }, [ready, t, mode])
  function play() {
    const player = video.current!
    if (!player.paused) {
      player.pause()
      return
    }
    if ((!adding && Math.abs(time - t) < 0.002) || time >= end - 0.005) scrub(start)
    player.play().catch((e) => {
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
    const target = time + direction / 60
    return target < 0 || target > end ? undefined : target
  }
  const previous = step(-1)
  const next = step(1)
  const go = (target?: number) => {
    if (ready && target !== undefined) scrub(target)
  }
  const estimate = frameReady ? estimateHead(event, shown) : undefined
  const head = event.added && estimate?.interpolated ? undefined : estimate
  useShortcuts({
    ' ': () => ready && play(),
    ArrowLeft: () => go(previous),
    ArrowRight: () => go(next),
    l: () => go(t),
    z: () => magnify(!zoom),
    m: () => toggle(!overlay),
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
            ref={video}
            onLoadedMetadata={(e) => setRatio(e.currentTarget.videoWidth / e.currentTarget.videoHeight)}
            onLoadedData={() => setReady(true)}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onEnded={() => !adding && scrub(t)}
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
          {mode === 'watch' && overlay && head && (
            <span className={'marker' + (head.interpolated ? ' estimated' : '')} style={spot(head)} />
          )}
          {overlay && ready && <CustomCrosshair />}
        </div>
        {overlay && ready && event.confidence && mode === 'watch' && (
          <small className={'certainty ' + event.confidence}>{event.confidence} confidence</small>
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
            <label>
              <input type="checkbox" checked={zoom} onChange={(e) => magnify(e.target.checked)} />
              3× zoom
            </label>
          </div>
          <p className="replayHelp" hidden={mode !== 'watch'}>
            {event.added
              ? 'You marked this flick by hand, so only its start and landing have a ring.'
              : event.trace?.length
                ? 'Check the green ring against the head. A dashed ring marks an estimate between frames. The crosshair stays at screen center.'
                : 'This older session only saved the landing. Analyze the clip again for head tracking.'}
          </p>
        </>
      )}
    </>
  )
}

export function Replays({
  session,
  initial,
  file,
  attach,
  revise,
}: {
  session: Session
  initial: AimEvent
  file?: File
  attach: (file: File) => void
  revise: (session: Session) => void
}) {
  const [filter, setFilter] = useState('All flicks')
  const [chosen, pick] = useState(initial)
  const event = session.events.find((e) => e.time === chosen.time) ?? session.events[0]
  const [error, setError] = useState('')
  const [mode, setMode] = useState<Mode>('watch')
  const list = useRef<HTMLDivElement>(null)
  const replace = (next: AimEvent) => {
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
    setMode('watch')
    pick(next)
  }
  const filtered = session.events.filter((e) => filter === 'All flicks' || labels[e.outcome] === filter)
  useEffect(() => {
    const selected = list.current?.querySelector<HTMLElement>('.chosen')
    if (selected && list.current)
      list.current.scrollTop = selected.offsetTop - list.current.clientHeight / 2
  }, [event])
  const position = filtered.indexOf(event)
  const arrows = { left: ArrowLeft, right: ArrowRight, up: ArrowUp, down: ArrowDown }
  useShortcuts({
    n: () => select(filtered[position + 1]),
    p: () => select(filtered[position - 1]),
    ...(mode !== 'add' && { x: exclude }),
  })
  return (
    <div className="pair replays">
      <section className="card notes">
        <div className="cardtitle">
          <h2>Flick replay</h2>
          {mode === 'add' ? (
            <b>New flick</b>
          ) : (
            <b style={{ color: colors[event.outcome] }}>
              {labels[event.outcome]} · {event.time.toFixed(2)}s
            </b>
          )}
        </div>
        {file ? (
          <Player
            file={file}
            session={session}
            event={event}
            mode={mode}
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
        {mode !== 'add' && (
          <>
            <div className="review">
              <span>{event.ignored ? 'Excluded from results' : 'Included in results'}</span>
              <div className="actions">
                {file && mode === 'watch' && !event.added && (
                  <button className="smallBtn" onClick={() => setMode('move')}>
                    Move ring
                  </button>
                )}
                {event.added && session.events.length > 1 && (
                  <button
                    className="smallBtn"
                    onClick={() => {
                      setFilter('All flicks')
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
                    <option value="teammate">Teammate</option>
                    <option value="map">Map object</option>
                  </select>
                </label>
                <small>
                  {event.confidence === 'low' && !event.feedback && event.ignored
                    ? 'Low confidence. Confirm an enemy to include this flick. '
                    : ''}
                  {event.signature && !session.demo
                    ? 'Other targets are excluded. Your labels help flag similar shapes in future scans.'
                    : 'Only enemies count toward your results.'}
                </small>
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
              ['N P', 'Next or previous flick'],
              ['X', 'Exclude or restore the flick'],
              ['M', 'Show or hide markers'],
              ['Z', '3× zoom'],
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
      <section className="card notes">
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
          <button className="smallBtn addFlick" onClick={() => setMode('add')}>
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
    </div>
  )
}
