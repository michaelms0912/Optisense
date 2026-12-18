import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, Pause, Play, Upload, StepBack, StepForward } from 'lucide-react'
import { clock, colors, fingerprint, labels, recordingTypes } from './data'
import type { AimEvent, Session } from './types'
import { Picker } from './charts'
import { estimateHead, stepTime } from './trace'

function Player({ file, event, session }: { file: File; event: AimEvent; session: Session }) {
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
  const start = Math.max(0, t - 0.6)
  const end = Math.min(session.duration, t + 0.45)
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
    player.currentTime = target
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
    if (ready) scrub(t)
  }, [ready, t])
  useEffect(() => {
    const player = video.current!
    player.playbackRate = parseFloat(rate)
  }, [rate, ready])
  useEffect(() => {
    if (!ready || !playing) return
    const player = video.current!
    let id = 0
    // The playback clock can run ahead of the decoded frame on slow machines.
    // Anchor overlays to the frame submitted to the compositor.
    function frame(_: number, metadata: VideoFrameCallbackMetadata) {
      if (player.paused) return
      const relativeTime = metadata.mediaTime - timeOrigin
      if (relativeTime >= end) {
        scrub(t)
        return
      }
      seek(relativeTime)
      id = player.requestVideoFrameCallback(frame)
    }
    id = player.requestVideoFrameCallback(frame)
    return () => player.cancelVideoFrameCallback(id)
  }, [ready, playing, end, t, timeOrigin])
  function play() {
    const player = video.current!
    if (!player.paused) {
      player.pause()
      return
    }
    if (Math.abs(time - t) < 0.002 || time >= end - 0.005) scrub(start)
    player.play().catch((e) => {
      if (e.name !== 'AbortError') fail(true)
    })
  }
  const previous = stepTime(event, time, -1)
  const next = stepTime(event, time, 1)
  const head = ready && !seeking ? estimateHead(event, time) : undefined
  const status = !overlay
    ? 'Markers off'
    : !head
      ? 'No detection'
      : head.interpolated
        ? 'Between samples'
        : 'Head estimate'
  const offset = Math.round((time - t) * 1000)
  // Keep the screen center fixed at 3× so the viewer can judge motion.
  const origin = '50% 50%'
  return (
    <>
      <div className="screen" style={{ aspectRatio: ratio }}>
        <div className="scene" style={{ transform: zoom ? 'scale(3)' : '', transformOrigin: origin }}>
          <video
            muted
            ref={video}
            onLoadedMetadata={(e) => setRatio(e.currentTarget.videoWidth / e.currentTarget.videoHeight)}
            onLoadedData={() => setReady(true)}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onEnded={() => scrub(t)}
            onSeeked={finishSeek}
            onError={() => fail(true)}
          />
          {overlay && head && (
            <span
              className={'marker' + (head.interpolated ? ' estimated' : '')}
              style={{
                left: head.x * 100 + '%',
                top: head.y * 100 + '%',
                width: head.radius * 200 + '%',
              }}
            />
          )}
          {overlay && ready && <span className="reticle" />}
        </div>
        <small className="readout">
          {error ? 'Video unavailable' : !ready ? 'Loading…' : seeking ? 'Seeking…' : status}
        </small>
        <small className="stamp">
          {offset === 0 ? 'Landing' : (offset > 0 ? '+' : '') + offset + ' ms'}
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
              title="Previous detected frame"
              aria-label="Previous detected frame"
              disabled={!ready || previous === undefined}
              onClick={() => previous !== undefined && scrub(previous)}
            >
              <StepBack size={17} />
            </button>
            <button
              className="icon"
              title="Next detected frame"
              aria-label="Next detected frame"
              disabled={!ready || next === undefined}
              onClick={() => next !== undefined && scrub(next)}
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
          <p className="replayHelp">
            {event.trace?.length
              ? 'Check the green ring against the head. A dashed ring marks an estimate between frames. The white cross stays at screen center.'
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
  review,
}: {
  session: Session
  initial: AimEvent
  file?: File
  attach: (file: File) => void
  review: (event: AimEvent) => void
}) {
  const [filter, setFilter] = useState('All flicks')
  const [chosen, pick] = useState(initial)
  const event = session.events.find((e) => e.time === chosen.time) ?? session.events[0]
  const [error, setError] = useState('')
  const list = useRef<HTMLDivElement>(null)
  const filtered = session.events.filter((e) => filter === 'All flicks' || labels[e.outcome] === filter)
  useEffect(() => {
    const selected = list.current?.querySelector<HTMLElement>('.chosen')
    if (selected && list.current)
      list.current.scrollTop = selected.offsetTop - list.current.clientHeight / 2
  }, [event])
  return (
    <div className="pair replays">
      <section className="card notes">
        <div className="cardtitle">
          <h2>Flick replay</h2>
          <b style={{ color: colors[event.outcome] }}>
            {labels[event.outcome]} · {event.time.toFixed(2)}s
          </b>
        </div>
        {file ? (
          <Player file={file} session={session} event={event} />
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
        <div className="review">
          <span>{event.ignored ? 'Excluded from results' : 'Included in results'}</span>
          <button className="smallBtn" onClick={() => review(event)}>
            {event.ignored ? 'Restore flick' : 'Exclude flick'}
          </button>
        </div>
        <div className="metric">
          Flick time<b>{event.flickMs} ms</b>
        </div>
        <div className="metric">
          Landing offset at {session.width} × {session.height}
          <b>
            {Math.round(event.x * session.width)} px horizontal, {Math.round(event.y * session.height)}{' '}
            px vertical
          </b>
        </div>
        <div className="metric">
          Corrections<b>{event.corrections}</b>
        </div>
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
              pick(session.events.find((e) => v === 'All flicks' || labels[e.outcome] === v)!)
              setFilter(v)
            }}
          />
        </div>
        <div className="flicklist" ref={list}>
          {filtered.map((e, k) => (
            <button key={k} onClick={() => pick(e)} className={e === event ? 'chosen' : ''}>
              {e.direction === 'right' ? <ArrowRight size={16} /> : <ArrowLeft size={16} />}
              <span style={{ color: colors[e.outcome] }}>
                {e.ignored ? 'Excluded' : labels[e.outcome]}
              </span>
              {clock(e.time)}
              <Play size={13} />
            </button>
          ))}
        </div>
      </section>
    </div>
  )
}
