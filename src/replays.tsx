import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, Film, Pause, Play, RotateCcw, Upload } from 'lucide-react'
import { clock, colors, fingerprint, labels } from './data'
import type { AimEvent, Session } from './types'
import { Head, Picker } from './charts'

function Player({ file, event, session }: { file?: File; event: AimEvent; session: Session }) {
  const video = useRef<HTMLVideoElement>(null)
  const [playing, setPlaying] = useState(false)
  useEffect(() => {
    function stop() {
      setPlaying(false)
    }
    document.addEventListener('visibilitychange', stop)
    return () => document.removeEventListener('visibilitychange', stop)
  }, [])
  const [rate, setRate] = useState('0.5×')
  const [time, seek] = useState(event.time)
  const [error, fail] = useState(false)
  const t = event.time
  const start = Math.max(0, t - 0.6)
  const end = Math.min(session.duration, t + 0.45)
  const [ratio, setRatio] = useState(session.width / session.height)
  const [ready, setReady] = useState(!file)
  useEffect(() => {
    if (!file || !video.current) return
    const url = URL.createObjectURL(file)
    const player = video.current
    player.src = url
    return () => {
      player.pause()
      player.removeAttribute('src')
      player.load()
      URL.revokeObjectURL(url)
    }
  }, [file])
  useEffect(() => {
    const player = video.current
    if (player) {
      player.pause()
      if (ready) player.currentTime = t
    }
    seek(t)
    setPlaying(false)
  }, [event, ready, t])
  useEffect(() => {
    if (!playing) return
    let id = 0
    const began = performance.now()
    const player = video.current
    const speed = parseFloat(rate)
    const initial = player?.currentTime ?? time
    if (player) {
      player.playbackRate = speed
      player.play().catch(() => {
        if (!player.paused) fail(true)
        setPlaying(false)
      })
    }
    function tick(now: number) {
      const position = player?.currentTime ?? initial + ((now - began) * speed) / 1000
      if (position >= end || player?.ended) {
        if (player) {
          player.pause()
          player.currentTime = t
        }
        seek(t)
        setPlaying(false)
      } else {
        seek(position)
        id = requestAnimationFrame(tick)
      }
    }
    id = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(id)
      player?.pause()
    }
  }, [playing, rate, end, t])

  function scrub(next: number) {
    setPlaying(false)
    if (video.current) video.current.currentTime = next
    seek(next)
  }
  function play() {
    if (!playing && (Math.abs(time - t) < 0.002 || time >= end - 0.005)) scrub(start)
    setPlaying(!playing)
  }
  const near = Math.abs(time - t) < 0.065
  const approach = Math.max(0, Math.min(1, ((t - time) * 1000) / event.flickMs))
  const x = event.x * (1 - approach) + approach * (event.direction === 'left' ? 0.2 : -0.2)
  const y = event.y * (1 - approach)
  return (
    <>
      <div className="screen" style={{ aspectRatio: ratio }}>
        {file ? (
          <video
            muted
            ref={video}
            onLoadedMetadata={(e) => {
              setRatio(e.currentTarget.videoWidth / e.currentTarget.videoHeight)
              setReady(true)
            }}
            onError={() => fail(true)}
          />
        ) : (
          <svg viewBox="-320 -180 640 360">
            <g transform={`translate(${-640 * x} ${-360 * y}) scale(.22)`}>
              <Head />
            </g>
          </svg>
        )}
        {!file && <small>Illustrative replay</small>}
        {near && ready && (
          <div
            className="marker"
            style={{
              left: (0.5 - event.x) * 100 + '%',
              top: (0.5 - event.y) * 100 + '%',
              borderColor: colors[event.outcome],
            }}
          />
        )}
        <span className="reticle">+</span>
      </div>
      {error ? (
        <p role="alert">This browser cannot play this file. Try an H.264 MP4 recording.</p>
      ) : (
        <div className="controls">
          <button
            className="icon"
            disabled={!ready}
            aria-label={playing ? 'Pause replay' : 'Play replay'}
            onClick={play}
          >
            {playing ? <Pause /> : <Play />}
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
            className="icon"
            title="Jump to landing"
            disabled={!ready}
            aria-label="Jump to landing"
            onClick={() => scrub(t)}
          >
            <RotateCcw size={18} />
          </button>
          <Picker label="Replay speed" options={['0.25×', '0.5×', '1×']} value={rate} change={setRate} />
        </div>
      )}
      <p>At landing the ring marks the estimated head center. The white cross marks your crosshair.</p>
    </>
  )
}

export function Replays({
  session,
  initial,
  file,
  attach,
}: {
  session: Session
  initial: AimEvent
  file?: File
  attach: (file: File) => void
}) {
  const [filter, setFilter] = useState('All flicks')
  const [event, pick] = useState(initial)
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
          <h2>
            <Film size={20} /> Flick replay
          </h2>
          <b style={{ color: colors[event.outcome] }}>
            {labels[event.outcome]} · {event.time.toFixed(2)}s
          </b>
        </div>
        {session.demo || file ? (
          <Player file={file} session={session} event={event} />
        ) : (
          <>
            <p>Reselect {session.name} for playback. Optisense only saved the analysis.</p>
            <label className="btn">
              <Upload size={16} /> Choose recording
              <input
                type="file"
                className="hidden"
                onChange={async (e) => {
                  const video = e.target.files?.[0]
                  if (!video) return
                  try {
                    if ((await fingerprint(video)) === session.id) {
                      setError('')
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
              <span style={{ color: colors[e.outcome] }}>{labels[e.outcome]}</span>
              {clock(e.time)}
              <Play size={13} />
            </button>
          ))}
        </div>
      </section>
    </div>
  )
}
