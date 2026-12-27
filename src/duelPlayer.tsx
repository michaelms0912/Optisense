import { useEffect, useRef, useState } from 'react'
import { Pause, Play, StepBack, StepForward } from 'lucide-react'
import { Picker } from './charts'
import { preciseClock, fingerprint, recordingTypes } from './data'
import { landingHead } from './fixes'
import { CustomCrosshair } from './tools'
import { shotHead } from './duelLogic'
import type { ReviewTarget, HeadSample, Session } from './types'
import './duelPlayer.css'

interface Props {
  session: Session
  file?: File
  attach: (file: File) => void
  seek: { time: number }
  event: ReviewTarget
  onTime: (time: number) => void
  onReady?: (ready: boolean) => void
  followTrack?: (time: number) => void
  onMark: (head?: HeadSample) => void
  mark?: HeadSample
}

export function DuelPlayer(props: Props) {
  const { file, attach, session, onReady } = props
  const [error, setError] = useState('')
  const [checking, check] = useState(false)
  useEffect(() => {
    if (!file) onReady?.(false)
  }, [file, onReady])
  if (file) return <Player {...props} file={file} />
  return (
    <div className="duelRelink">
      <p>Choose {session.name} to view the footage. Your saved analysis is still here.</p>
      <label className="btn">
        {checking ? 'Checking file…' : 'Choose recording'}
        <input
          className="hidden"
          type="file"
          disabled={checking}
          accept={recordingTypes}
          onChange={async (e) => {
            const source = e.target.files?.[0]
            e.target.value = ''
            if (!source) return
            setError('')
            check(true)
            try {
              if ((await fingerprint(source)) === session.id) attach(source)
              else setError('That file does not match this session.')
            } catch {
              setError('Could not read this recording.')
            } finally {
              check(false)
            }
          }}
        />
      </label>
      {error && <p role="alert">{error}</p>}
    </div>
  )
}

function Player({
  session,
  file,
  seek,
  event,
  onTime,
  onReady,
  onMark,
  mark,
  followTrack,
}: Props & { file: File }) {
  const video = useRef<HTMLVideoElement>(null)
  const [loaded, load] = useState(false)
  const [error, fail] = useState(false)
  const [playing, play] = useState(false)
  const [zoom, magnify] = useState(false)
  const [markers, showMarkers] = useState(true)
  const [rate, setRate] = useState('0.5×')
  const [frame, display] = useState<number>()
  const [target, setTarget] = useState(seek.time)
  const [seeking, wait] = useState(true)
  const [entry, edit] = useState<string>()
  const [ratio, setRatio] = useState(session.width / session.height)
  const { duration, timeOrigin: origin = 0 } = session
  // Step inside the next/previous frame, away from container rounding edges.
  const step = 1 / (session.sourceFps || 30)
  const pending = useRef<{ time: number; deadline: number; retry?: number } | undefined>(undefined)
  const clamp = (s: number) => Math.min(duration, Math.max(0, s))

  useEffect(() => {
    const player = video.current!
    const url = URL.createObjectURL(file)
    player.src = url
    const stop = () => player.pause()
    document.addEventListener('visibilitychange', stop)
    // Keep the ring on the displayed frame, even when a seek lands between timestamps.
    let id: number | undefined
    if (typeof player.requestVideoFrameCallback === 'function') {
      const follow: VideoFrameRequestCallback = (_, { mediaTime }) => {
        if (!player.paused && !player.seeking) display(clamp(mediaTime - origin))
        id = player.requestVideoFrameCallback(follow)
      }
      id = player.requestVideoFrameCallback(follow)
    }
    return () => {
      window.clearTimeout(pending.current?.retry)
      if (id !== undefined) player.cancelVideoFrameCallback(id)
      document.removeEventListener('visibilitychange', stop)
      player.pause()
      player.removeAttribute('src')
      player.load()
      URL.revokeObjectURL(url)
    }
  }, [file, origin, duration])

  // A paused seek within one frame may produce no new callback. Read the
  // presented frame's timestamp directly without copying any pixels.
  function capture(player: HTMLVideoElement) {
    if (player.seeking) return
    try {
      const sample = new VideoFrame(player)
      display(clamp(sample.timestamp / 1e6 - origin))
      sample.close()
    } catch {
      display(clamp(player.currentTime - origin))
    }
  }

  function settled() {
    const player = video.current!
    if (player.seeking) return
    const request = pending.current
    // Shifted MP4s can initially report a duration that omits the offset.
    // Allow the seekable range to grow before retrying a late jump.
    if (request && player.currentTime + 0.001 < request.time && performance.now() < request.deadline) {
      request.retry = window.setTimeout(() => {
        if (request !== pending.current) return
        display(undefined)
        player.currentTime = request.time
        if (!player.seeking) settled()
      }, 100)
      return
    }
    pending.current = undefined
    capture(player)
    wait(false)
  }

  function scrub(time: number) {
    const player = video.current!
    player.pause()
    window.clearTimeout(pending.current?.retry)
    edit(undefined)
    setTarget(clamp(time))
    // Display rounds timestamps to milliseconds. Seek half a millisecond
    // inside so re-entering a rounded-down timestamp selects the same frame.
    const t = origin + clamp(time + 0.0005)
    if (!player.seeking && Math.abs(t - player.currentTime) < 0.000002) {
      pending.current = undefined
      return settled()
    }
    pending.current = { time: t, deadline: performance.now() + (origin ? 8000 : 0) }
    display(undefined)
    player.currentTime = t
    if (player.seeking) wait(true)
    else settled()
  }

  useEffect(() => {
    if (loaded) scrub(seek.time)
  }, [seek, loaded])
  useEffect(() => {
    if (loaded) video.current!.playbackRate = parseFloat(rate)
  }, [loaded, rate])

  const ready = loaded && !error && !seeking && !playing && frame !== undefined
  const time = seeking ? target : (frame ?? target)
  const pausedAt = ready ? time : undefined
  useEffect(() => {
    if (pausedAt !== undefined) onTime(pausedAt)
    onReady?.(pausedAt !== undefined)
  }, [pausedAt, onTime, onReady])

  useEffect(() => {
    if (frame !== undefined && !seeking) followTrack?.(frame)
  }, [followTrack, frame, seeking])

  const manual = ready && mark && Math.abs(mark.time - time) < 0.001 ? mark : undefined
  const estimate = !seeking && frame !== undefined ? shotHead(event, frame) : undefined
  const head = manual ?? estimate
  const here = {
    time,
    x: head?.x ?? 0.5,
    y: head?.y ?? 0.5,
    radius: head?.radius ?? landingHead(event).radius,
  }
  const scale = zoom ? 3 : 1
  const end = time + step >= duration - 0.0005 || !!video.current?.ended

  function toggle() {
    const player = video.current!
    if (!player.paused) return player.pause()
    if (end) scrub(0)
    player.play().catch((e) => {
      if (e.name !== 'AbortError') fail(true)
    })
  }

  return (
    <div className="duelPlayer">
      <div
        className="screen"
        style={{ aspectRatio: ratio }}
        tabIndex={ready ? 0 : -1}
        role="group"
        aria-label="Head marker. Click the head or use arrow keys to move the ring. Escape clears it."
        onKeyDown={(e) => {
          if (!ready) return
          if (e.key === 'Escape') return onMark(undefined)
          const dx = Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft')
          const dy = Number(e.key === 'ArrowDown') - Number(e.key === 'ArrowUp')
          if (!dx && !dy) return
          e.preventDefault()
          const scale = e.shiftKey ? 0.01 : 0.001
          const bound = (n: number) => Math.min(1, Math.max(0, n))
          showMarkers(true)
          onMark({ ...here, x: bound(here.x + dx * scale), y: bound(here.y + dy * scale * ratio) })
        }}
        onClick={(e) => {
          if (playing) return video.current!.pause()
          if (!ready) return
          const box = video.current!.getBoundingClientRect()
          showMarkers(true)
          onMark({
            ...here,
            x: (e.clientX - box.left) / box.width,
            y: (e.clientY - box.top) / box.height,
          })
        }}
      >
        <div className="scene" style={{ transform: 'scale(' + scale + ')' }}>
          <video
            muted
            playsInline
            ref={video}
            onLoadedMetadata={({ currentTarget: player }) =>
              setRatio(player.videoWidth / player.videoHeight)
            }
            onLoadedData={() => load(true)}
            onError={() => fail(true)}
            onPlay={() => play(true)}
            onPause={({ currentTarget: player }) => {
              play(false)
              capture(player)
            }}
            onSeeked={settled}
            onTimeUpdate={({ currentTarget: player }) => {
              if (!player.requestVideoFrameCallback && !player.seeking && !player.paused)
                display(clamp(player.currentTime - origin))
            }}
          />
        </div>
        {head && markers && (
          <span
            className={'marker' + (manual ? ' hand' : estimate?.interpolated ? ' estimated' : '')}
            style={{
              left: (0.5 + (head.x - 0.5) * scale) * 100 + '%',
              top: (0.5 + (head.y - 0.5) * scale) * 100 + '%',
              width: head.radius * 200 * scale + '%',
            }}
          />
        )}
        {loaded && !error && markers && <CustomCrosshair />}
        <small className="readout">
          {error
            ? 'Video unavailable'
            : !loaded
              ? 'Loading…'
              : seeking || frame === undefined
                ? 'Seeking…'
                : manual
                  ? 'Manual ring'
                  : !head
                    ? 'No head tracked'
                    : estimate?.interpolated
                      ? 'Between samples'
                      : 'Head estimate'}
        </small>
        <small className="stamp">{preciseClock(time)}</small>
      </div>
      {error ? (
        <p role="alert">This browser could not play the clip. Try an H.264 MP4.</p>
      ) : (
        <>
          <input
            className="duelTimeline"
            aria-label="Seek recording"
            type="range"
            min={0}
            max={duration}
            step="0.001"
            value={time}
            aria-valuetext={preciseClock(time)}
            disabled={!loaded}
            onChange={(e) => scrub(e.target.valueAsNumber)}
          />
          <div className="duelTransport">
            <button
              className="icon"
              disabled={!loaded || seeking}
              onClick={toggle}
              aria-label={playing ? 'Pause recording' : 'Play recording'}
            >
              {playing ? <Pause size={18} /> : <Play size={18} />}
            </button>
            <button
              className="icon"
              title="Previous frame"
              aria-label="Previous frame"
              disabled={!ready || time < 0.001}
              onClick={() => scrub(time - step * 0.75)}
            >
              <StepBack size={17} />
            </button>
            <button
              className="icon"
              title="Next frame"
              aria-label="Next frame"
              disabled={!ready || end}
              onClick={() => scrub(time + step * 1.25)}
            >
              <StepForward size={17} />
            </button>
            <Picker
              label="Recording speed"
              options={['0.25×', '0.5×', '1×']}
              change={setRate}
              value={rate}
            />
            <form
              onSubmit={(e) => {
                e.preventDefault()
                const field = e.currentTarget.querySelector('input')!
                const parts = field.value.trim().split(':')
                const seconds = Number(parts.at(-1)) + (parts.length === 2 ? Number(parts[0]) * 60 : 0)
                if (seconds > duration + 0.001) {
                  field.setCustomValidity('Enter a time up to ' + preciseClock(duration))
                  field.reportValidity()
                  return
                }
                scrub(seconds)
                field.blur()
              }}
            >
              <input
                aria-label="Jump to time"
                title="Type minutes:seconds or seconds, then press Enter"
                value={entry ?? preciseClock(time)}
                pattern="([0-9]+:[0-5]?[0-9]|[0-9]+)([.][0-9]+)?"
                disabled={!loaded}
                required
                onFocus={(e) => {
                  video.current!.pause()
                  e.target.select()
                }}
                onChange={(e) => {
                  e.target.setCustomValidity('')
                  edit(e.target.value)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') e.currentTarget.blur()
                }}
                onBlur={(e) => {
                  e.target.setCustomValidity('')
                  edit(undefined)
                }}
              />
              <span>/ {preciseClock(duration)}</span>
            </form>
          </div>
          <div className="duelDisplay">
            <label>
              <input type="checkbox" checked={zoom} onChange={(e) => magnify(e.target.checked)} />
              3× zoom
            </label>
            <label>
              <input type="checkbox" checked={markers} onChange={(e) => showMarkers(e.target.checked)} />
              Show markers
            </label>
          </div>
          <div className="duelMarkerHelp">
            {manual ? (
              <>
                <label>
                  Ring size
                  <input
                    aria-label="Ring size"
                    type="range"
                    min={0.0015}
                    max={0.04}
                    step={0.0005}
                    value={manual.radius}
                    onChange={(e) => onMark({ ...manual, radius: e.currentTarget.valueAsNumber })}
                  />
                </label>
                <button className="smallBtn" onClick={() => onMark(undefined)}>
                  Clear ring
                </button>
              </>
            ) : playing ? (
              'Pause to mark a shot.'
            ) : (
              'Click the head to place or correct the ring on this frame.'
            )}
          </div>
        </>
      )}
    </div>
  )
}
