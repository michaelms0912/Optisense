import { feedbackModel } from './feedback'
import { useEffect, useMemo, useRef, useState } from 'react'
import { colors, fingerprint, labels, playedAt, recordingTypes, sens, shortDate } from './data'
import { estimateHead } from './trace'
import { CustomCrosshair } from './tools'
import {
  beforeAfter,
  distance,
  mediaLanding,
  overlap,
  replayIndex,
  searchReplays,
  similarFlick,
  timestamp,
  type Replay,
} from './replayPairs'
import type { AimEvent, Session } from './types'
import { themes, descriptions, highlights, type Cut, type Theme } from './highlights'
import {
  canExportReplay,
  exportCompilation,
  exportSpeeds,
  frameCount,
  type ExportSpeed,
} from './replayExport'
import './replayLibrary.css'

interface Props {
  history: Session[]
  open: (session: Session, event: AimEvent) => void
  getFile: (session: Session) => File | undefined
  attach: (session: Session, file: File) => void
}

function Reconnect({ session, attach }: Pick<Props, 'attach'> & { session: Session }) {
  const [error, warn] = useState('')
  const [busy, check] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  return (
    <div className="reconnect">
      <label className="btn">
        {busy ? 'Checking file…' : 'Choose recording'}
        <input
          ref={input}
          className="hidden"
          type="file"
          accept={recordingTypes}
          disabled={busy}
          aria-label={'Choose original ' + session.name}
          onChange={async (e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (!file) return
            check(true)
            warn('')
            try {
              const matches = (await fingerprint(file)) === session.id
              if (!matches) warn('That file does not match this recording.')
              else if (input.current) attach(session, file)
            } catch {
              warn('Could not read the file. Choose the original recording again.')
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

function ReelBuilder({
  history,
  pair,
  getFile,
  attach,
}: Omit<Props, 'open'> & { pair?: [Replay, Replay] }) {
  const [theme, pick] = useState<Theme>('best')
  const [source, setSource] = useState('')
  const [speed, setSpeed] = useState<ExportSpeed>(0.5)
  const [skipped, omit] = useState<string[]>([])
  const [percent, progress] = useState<number>()
  const [error, warn] = useState('')
  const [message, inform] = useState('')
  const job = useRef<AbortController | null>(null)
  const busy = percent !== undefined
  useEffect(() => () => job.current?.abort(), [])
  const rows = useMemo(
    () =>
      highlights(
        source ? history.filter((row) => row.id === source) : history,
        theme,
        source ? undefined : pair,
      ),
    [history, source, theme, pair],
  )
  const key = (row: Cut) => [row.session.id, row.event.time, row.time, row.label].join('/')
  const cuts = rows.filter((row) => !skipped.includes(key(row)))
  const missing = Array.from(new Set(cuts.map((row) => row.session))).filter((row) => !getFile(row))
  const seconds = cuts.reduce((sum, row) => sum + frameCount(row, speed), 0) / 30
  function clear() {
    warn('')
    inform('')
  }
  async function render() {
    if (job.current || missing.length || !cuts.length) return
    const controller = new AbortController()
    job.current = controller
    clear()
    progress(0)
    try {
      const files = cuts.map((cut) => ({ ...cut, file: getFile(cut.session)! }))
      const blob = await exportCompilation(files, speed, controller.signal, progress)
      controller.signal.throwIfAborted()
      const link = document.createElement('a')
      const url = URL.createObjectURL(blob)
      window.setTimeout(() => URL.revokeObjectURL(url), 30000)
      link.href = url
      link.download = 'Optisense-' + theme + '-reel.webm'
      link.click()
      inform('Download started.')
    } catch (e) {
      if (controller.signal.aborted) inform('Export canceled.')
      else
        warn(
          e instanceof Error
            ? e.message
            : 'Could not export the reel. Check that each recording plays in this browser.',
        )
    } finally {
      progress(undefined)
      job.current = null
    }
  }
  if (!canExportReplay()) return <p>Use Chrome or Edge to export a silent WebM with head markers.</p>
  return (
    <div className="reelBuilder">
      <div className="libraryFilters">
        <label>
          Highlights
          <select
            disabled={busy}
            value={theme}
            onChange={(e) => {
              pick(e.target.value as Theme)
              if (e.target.value === 'pair') setSource('')
              omit([])
              clear()
            }}
          >
            {Object.entries(themes).map(([id, name]) => (
              <option value={id} key={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
        {history.length > 1 && theme !== 'pair' && (
          <label>
            Source
            <select
              disabled={busy}
              value={source}
              onChange={(e) => {
                setSource(e.target.value)
                omit([])
                clear()
              }}
            >
              <option value="">All recordings</option>
              {history.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.name} · {shortDate(playedAt(row))}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          Reel speed
          <select
            disabled={busy}
            value={speed}
            onChange={(e) => {
              setSpeed(Number(e.target.value) as ExportSpeed)
              clear()
            }}
          >
            {exportSpeeds.map((value) => (
              <option value={value} key={value}>
                {value}×
              </option>
            ))}
          </select>
        </label>
      </div>
      <p>{descriptions[theme]}</p>
      {rows.length ? (
        <>
          <div className="reelCuts">
            {rows.map((row, i) => (
              <label key={i}>
                {theme === 'pair' ? (
                  <b>{i + 1}</b>
                ) : (
                  <input
                    type="checkbox"
                    checked={!skipped.includes(key(row))}
                    disabled={busy}
                    onChange={(e) => {
                      omit(
                        e.target.checked
                          ? skipped.filter((id) => id !== key(row))
                          : [...skipped, key(row)],
                      )
                      clear()
                    }}
                  />
                )}
                <time>{timestamp(row.time)}</time>
                <span>{row.label}</span>
                <small title={row.session.name}>{row.session.name}</small>
              </label>
            ))}
          </div>
          {missing.length > 0 && (
            <>
              <p>Reattach the originals below to include these moments.</p>
              {missing.map((row) => (
                <div key={row.id} className="browseActions">
                  <span>{row.name}</span>
                  <Reconnect session={row} attach={attach} />
                </div>
              ))}
            </>
          )}
          <div className="browseActions">
            {busy ? (
              <>
                <progress aria-label="Reel export" value={percent} max={100} />
                <span>Rendering {percent}% · Keep this tab open</span>
                <button className="smallBtn" onClick={() => job.current?.abort()}>
                  Cancel export
                </button>
              </>
            ) : (
              <>
                <span>
                  {cuts.length
                    ? cuts.length +
                      (cuts.length === 1 ? ' clip' : ' clips') +
                      ' · ' +
                      seconds.toFixed(1) +
                      ' s · Silent WebM'
                    : 'Choose at least one moment.'}
                </span>
                <button
                  className="btn primary"
                  disabled={!cuts.length || !!missing.length}
                  onClick={render}
                >
                  Download highlight reel
                </button>
              </>
            )}
          </div>
          <small>
            Rendered on this device with head markers where available. Names and chat in the footage stay
            visible.
          </small>
          {message && <small role="status">{message}</small>}
          {error && <p role="alert">{error}</p>}
        </>
      ) : (
        <p>
          {theme === 'pair'
            ? 'No pair yet. Record a comparable flick at a second sensitivity.'
            : theme === 'first' || theme === 'spray'
              ? 'No qualifying shots. Open Duels to mark shot times and visible heads.'
              : 'No matching flicks. Choose another highlight or recording.'}
        </p>
      )}
    </div>
  )
}

function HighlightReel(props: Omit<Props, 'open'> & { pair?: [Replay, Replay] }) {
  // Don't rank history until requested. Collapsing the controls keeps an
  // export running, while navigating away releases the encoder.
  const [loaded, load] = useState(false)
  return (
    <details className="highlightReel" onToggle={() => load(true)}>
      <summary>Build a highlight reel</summary>
      {loaded && <ReelBuilder {...props} />}
    </details>
  )
}

function ClipInfo({ row }: { row: Replay }) {
  const { session: s, event: e } = row
  const start = distance(row)
  return (
    <>
      <p>
        {s.name} · {timestamp(e.time)}
      </p>
      <div className="clipStats">
        <b style={{ color: colors[e.outcome] }}>{labels[e.outcome]}</b>
        {e.ignored && <span>Excluded</span>}
        <span>{s.reviewOnly ? 'Review only' : sens(s.sensitivity) + ' at ' + s.dpi + ' DPI'}</span>
        <span>{e.flickMs} ms</span>
        <span>
          {e.direction}{' '}
          {start === undefined ? '' : '· ' + (start * 100).toFixed(1) + '% of screen width'}
        </span>
      </div>
    </>
  )
}

// Frame callbacks give the timestamp of the actual image, including during a paused seek.
// Keep each ring tied to that recording's media clock even when frame rates differ.
function Film({
  row,
  bind,
  markers,
}: {
  row: Replay
  bind: (el: HTMLVideoElement | null) => void
  markers: boolean
}) {
  const { session: s, event } = row
  const [ratio, setRatio] = useState(s.width / s.height)
  const [time, display] = useState<number>()
  const ref = useRef<HTMLVideoElement | null>(null)
  useEffect(() => {
    const player = ref.current!
    const origin = s.timeOrigin ?? 0
    function reset() {
      display(undefined)
    }
    player.addEventListener('seeking', reset)
    let id = 0
    function frame(_now: number, metadata: VideoFrameCallbackMetadata) {
      display(metadata.mediaTime - origin)
      id = player.requestVideoFrameCallback(frame)
    }
    function fallback() {
      display(player.currentTime - origin)
    }
    const native = typeof player.requestVideoFrameCallback === 'function'
    if (native) id = player.requestVideoFrameCallback(frame)
    else {
      player.addEventListener('timeupdate', fallback)
      player.addEventListener('seeked', fallback)
    }
    return () => {
      if (native) player.cancelVideoFrameCallback(id)
      player.removeEventListener('seeking', reset)
      player.removeEventListener('timeupdate', fallback)
      player.removeEventListener('seeked', fallback)
    }
  }, [s.timeOrigin])
  const head = markers && time !== undefined ? estimateHead(event, time) : undefined
  return (
    <div className="screen" style={{ aspectRatio: ratio }}>
      <div className="scene">
        <video
          muted
          playsInline
          ref={(el) => {
            ref.current = el
            bind(el)
          }}
          onLoadedMetadata={(e) => {
            const video = e.currentTarget
            if (video.videoHeight) setRatio(video.videoWidth / video.videoHeight)
          }}
        />
        {head && !(head.interpolated && event.added) && (
          <span
            className={'marker' + (head.interpolated ? ' estimated' : '')}
            style={{
              top: head.y * 100 + '%',
              left: head.x * 100 + '%',
              width: head.radius * 200 + '%',
            }}
          />
        )}
        {markers && <CustomCrosshair />}
      </div>
      {markers && event.confidence && time !== undefined && (
        <small className={'certainty ' + event.confidence}>{event.confidence} confidence</small>
      )}
      {time !== undefined && (
        <small className="stamp">
          {Math.abs(time - event.time) < 0.001
            ? 'Landing'
            : Math.round((time - event.time) * 1000) + ' ms'}
        </small>
      )}
    </div>
  )
}

type Transport = {
  seek: (offset: number, resume?: boolean) => void
  pause: () => void
  speed: (rate: number) => void
}

function PairPlayer({ a, b, first, second }: { a: Replay; b: Replay; first: File; second: File }) {
  const { start, end } = overlap(a, b)
  const left = mediaLanding(a)
  const right = mediaLanding(b)
  const videos = useRef<(HTMLVideoElement | null)[]>([])
  const transport = useRef<Transport | null>(null)
  const [status, report] = useState<'loading' | 'seeking' | 'playing' | 'paused' | 'failed'>('loading')
  const [position, setPosition] = useState(0)
  const [markers, setMarkers] = useState(true)
  const [rate, setRate] = useState(0.5)
  const [attempt, retry] = useState(0)
  useEffect(() => {
    const players = videos.current.map((v) => v!)
    const urls = [first, second].map((file) => URL.createObjectURL(file))
    const landing = [left, right]
    let generation = 0,
      tick = 0,
      timer = 0
    function stop() {
      generation++
      cancelAnimationFrame(tick)
      clearTimeout(timer)
      players.forEach((v) => v.pause())
    }
    function fail() {
      stop()
      report('failed')
    }
    function pause() {
      stop()
      report('paused')
    }
    // Seek both before either starts. A trimmed MP4 can briefly expose an
    // incomplete seekable range, so retry a clamped seek for up to eight seconds.
    function seek(offset: number, resume = false) {
      stop()
      const id = generation
      const targets = landing.map((t) => t + offset + 0.0002)
      setPosition(offset)
      report('seeking')
      const deadline = performance.now() + 8000
      function settle() {
        if (id !== generation) return
        if (performance.now() > deadline) return fail()
        let ready = true
        try {
          players.forEach((v, i) => {
            if (!v.readyState || v.seeking) ready = false
            else if (Math.abs(v.currentTime - targets[i]) > 0.001) {
              v.currentTime = targets[i]
              ready = false
            } else if (v.readyState < 2) ready = false
          })
        } catch {
          return fail()
        }
        if (!ready) {
          timer = window.setTimeout(settle, 35)
          return
        }
        if (!resume) return pause()
        report('playing')
        Promise.all(players.map((v) => v.play()))
          .then(() => {
            if (id === generation) tick = requestAnimationFrame(follow)
          })
          .catch(() => {
            if (id === generation) fail()
          })
      }
      function follow() {
        if (id !== generation) return
        const elapsed = players.map((v, i) => v.currentTime - landing[i])
        if (Math.max(...elapsed) >= end || players.some((v) => v.ended)) return seek(0)
        // A buffering decoder should not let one side finish the flick alone.
        const slower = Math.min(...elapsed)
        if (Math.abs(elapsed[0] - elapsed[1]) > 0.04) return seek(Math.max(start, slower), true)
        setPosition(slower)
        tick = requestAnimationFrame(follow)
      }
      settle()
    }
    function speed(n: number) {
      players.forEach((v) => (v.playbackRate = n))
    }
    function hide() {
      if (document.hidden && players.some((v) => !v.paused)) pause()
    }
    document.addEventListener('visibilitychange', hide)
    players.forEach((v, i) => {
      v.addEventListener('error', fail)
      v.src = urls[i]
    })
    speed(rate)
    transport.current = { seek, pause, speed }
    seek(0)
    return () => {
      transport.current = null
      stop()
      document.removeEventListener('visibilitychange', hide)
      players.forEach((v, i) => {
        v.removeEventListener('error', fail)
        v.removeAttribute('src')
        v.load()
        URL.revokeObjectURL(urls[i])
      })
    }
  }, [first, second, left, right, start, end, attempt])
  const playing = status === 'playing'
  const waiting = status === 'loading' || status === 'seeking'
  return (
    <>
      <div className="replayDuo">
        {[a, b].map((row, i) => (
          <div key={row.id}>
            <ClipInfo row={row} />
            <Film
              row={row}
              markers={markers}
              bind={(el) => {
                videos.current[i] = el
              }}
            />
          </div>
        ))}
      </div>
      {status === 'failed' ? (
        <div className="browseActions">
          <p role="alert">Could not align the videos. Check that both files play in this browser.</p>
          <button className="smallBtn" onClick={() => retry((n) => n + 1)}>
            Retry playback
          </button>
        </div>
      ) : (
        <div className="dualControls">
          <button
            className="btn primary"
            disabled={waiting}
            onClick={() => {
              if (playing) transport.current?.pause()
              else
                transport.current?.seek(
                  Math.abs(position) < 0.002 || position >= end - 0.005 ? start : position,
                  true,
                )
            }}
          >
            {waiting ? 'Aligning…' : playing ? 'Pause both' : 'Play both'}
          </button>
          <button className="smallBtn" onClick={() => transport.current?.seek(start, true)}>
            Restart
          </button>
          <input
            type="range"
            aria-label="Seek both from landing"
            min={start}
            max={end}
            step={0.001}
            value={position}
            onChange={(e) => transport.current?.seek(e.target.valueAsNumber)}
          />
          <span>{Math.round(position * 1000)} ms</span>
          <button className="smallBtn" onClick={() => transport.current?.seek(0)}>
            Landing
          </button>
          <select
            aria-label="Comparison speed"
            value={rate}
            onChange={(e) => {
              const next = Number(e.target.value)
              setRate(next)
              transport.current?.speed(next)
            }}
          >
            {[0.25, 0.5, 1].map((n) => (
              <option key={n} value={n}>
                {n}×
              </option>
            ))}
          </select>
          <label>
            <input type="checkbox" checked={markers} onChange={(e) => setMarkers(e.target.checked)} />{' '}
            Markers
          </label>
        </div>
      )}
      <p>
        Both timelines meet at the first stop, marked 0 ms. A dashed ring estimates a frame between
        detections.
      </p>
    </>
  )
}

const pageSize = 20
export function ReplayLibrary({ history, open, getFile, attach }: Props) {
  const [query, search] = useState('')
  const [outcome, setOutcome] = useState('')
  const [direction, setDirection] = useState('')
  const [status, setStatus] = useState('')
  const [page, go] = useState(0)
  const [pins, pin] = useState<string[]>([])
  const comparison = useRef<HTMLDivElement>(null)
  const all = useMemo(() => replayIndex(history), [history])
  const pair = useMemo(() => beforeAfter(all), [all])
  const rows = useMemo(
    () => searchReplays(all, query, outcome, direction, status),
    [all, query, outcome, direction, status],
  )
  const learning = useMemo(() => {
    const labels = all.filter(({ event: e }) => e.feedback || e.added || e.detected)
    const counts = (['red', 'purple', 'yellow'] as const).map((color) => ({
      color,
      examples: feedbackModel(history, color).length,
    }))
    return {
      counts,
      labels: labels.length,
      flagged: all.filter(({ event: e }) => e.reviewReason === 'similar' && e.ignored && !e.feedback)
        .length,
    }
  }, [history, all])
  const current = Math.min(page, Math.max(0, Math.ceil(rows.length / pageSize) - 1))
  const start = current * pageSize
  const selected = pins.map((id) => all.find((row) => row.id === id)).filter((row) => row !== undefined)
  const [a, b] = selected
  const match = useMemo(() => (a && !b ? similarFlick(a, all) : undefined), [all, a, b])
  const first = a && getFile(a.session)
  const second = b && getFile(b.session)
  const choose = (id: string) => {
    const next = selected.some((row) => row.id === id)
      ? selected.filter((row) => row.id !== id).map((row) => row.id)
      : [...selected.slice(0, 1).map((row) => row.id), id]
    pin(next)
    if (next.length === 2) comparison.current?.focus()
  }
  const reel = <HighlightReel history={history} pair={pair} getFile={getFile} attach={attach} />
  if (!all.length)
    return (
      <section className="replayLibrary">
        {reel}
        <p>Analyze a recording to browse your flicks here.</p>
      </section>
    )
  return (
    <section className="replayLibrary" aria-label="Replay library">
      <div className="comparisonTop" tabIndex={-1} ref={comparison}>
        <div className="browseActions">
          <h2>Compare flicks</h2>
          {!a && pair && (
            <button className="smallBtn" onClick={() => pin(pair.map((row) => row.id))}>
              Compare before and after
            </button>
          )}
          {a && (
            <button className="smallBtn" onClick={() => pin([])}>
              Clear comparison
            </button>
          )}
        </div>
        {a && b && pair && a.id === pair[0].id && b.id === pair[1].id && (
          <p className="pairSummary">
            Before · {shortDate(playedAt(a.session))} · {sens(a.session.sensitivity)} → After ·{' '}
            {shortDate(playedAt(b.session))} · {sens(b.session.sensitivity)}.{' '}
            {Math.abs(b.event.flickMs - a.event.flickMs)} ms difference in flick time. A single pair
            can’t establish a better setting.
          </p>
        )}
        {!a ? (
          <p>
            Choose two flicks to watch side by side.{' '}
            {pair
              ? 'Before and after pairs two settings by direction and starting distance, regardless of the outcome.'
              : 'To unlock before and after, record similar flicks at a second sensitivity with the same setup.'}
          </p>
        ) : !b ? (
          <>
            <ClipInfo row={a} />
            <div className="browseActions">
              <p>Choose another flick below. Your first selection stays in place when you filter.</p>
              {match && (
                <button className="smallBtn" onClick={() => choose(match.id)}>
                  Find similar at another sensitivity
                </button>
              )}
            </div>
          </>
        ) : first && second ? (
          <PairPlayer key={a.id + '|' + b.id} a={a} b={b} first={first} second={second} />
        ) : (
          <>
            <p>Reselect the original recordings to play these flicks. Only the analysis was saved.</p>
            <div className="replayDuo">
              {[a, b].map((row, i) => (
                <div key={row.id}>
                  <ClipInfo row={row} />
                  {getFile(row.session) ? (
                    <p>Recording attached</p>
                  ) : i > 0 && row.session.id === a.session.id ? (
                    <p>Uses the same recording</p>
                  ) : (
                    <Reconnect session={row.session} attach={attach} />
                  )}
                </div>
              ))}
            </div>
          </>
        )}
      </div>
      {reel}
      <details className="correctionLog">
        <summary>
          Correction history · {learning.labels} reviewed or edited · {learning.flagged} similar to
          review
        </summary>
        <p>
          Open a flick in Replays to change its label or correction. Labels for rejected tracks are in
          the recording’s Detection audit. Clear a label to remove that example from future scans.
        </p>
        <div className="browseActions">
          <button
            className="smallBtn"
            onClick={() => {
              setStatus('labeled')
              search('')
              setDirection('')
              setOutcome('')
              go(0)
            }}
          >
            Show corrections
          </button>
          <button
            className="smallBtn"
            onClick={() => {
              setStatus('similar')
              search('')
              setDirection('')
              setOutcome('')
              go(0)
            }}
          >
            Review similar outlines
          </button>
        </div>
        <h3>Local detector</h3>
        <p>
          Personal examples ·{' '}
          {learning.counts.map(({ color, examples }) => examples + ' ' + color).join(' / ')}
        </p>
        <p>
          Each scan rebuilds a small pattern library from up to 256 labeled shapes per color. A close
          enemy match protects a flick. One exact or two similar rejected shapes put it in review. Sample
          and review-only clips never teach this filter.
        </p>
      </details>
      <div className="libraryFilters" onChangeCapture={() => go(0)}>
        <input
          type="search"
          placeholder="Search clips, maps, agents or sensitivity"
          aria-label="Search replay library"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        <select
          aria-label="Library outcome"
          value={outcome}
          onChange={(e) => setOutcome(e.target.value)}
        >
          <option value="">All outcomes</option>
          {Object.entries(labels).map(([key, value]) => (
            <option key={key} value={key}>
              {value}
            </option>
          ))}
        </select>
        <select
          aria-label="Library direction"
          value={direction}
          onChange={(e) => setDirection(e.target.value)}
        >
          <option value="">All directions</option>
          <option value="left">Left flicks</option>
          <option value="right">Right flicks</option>
          <option value="up">Upward flicks</option>
          <option value="down">Downward flicks</option>
        </select>
        <select aria-label="Review status" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All flicks</option>
          <option value="included">Included</option>
          <option value="excluded">Excluded</option>
          <option value="manual">Manual edits</option>
          <option value="labeled">Corrections and labels</option>
          <option value="similar">Similar to rejected shapes</option>
          <option value="low">Low confidence</option>
        </select>
        <button
          className="link"
          onClick={() => {
            search('')
            setDirection('')
            setStatus('')
            setOutcome('')
            go(0)
          }}
        >
          Reset filters
        </button>
      </div>
      {!rows.length ? (
        <p>No flicks match your search. Try a recording name or reset the filters.</p>
      ) : (
        <>
          <div className="browseActions">
            <p role="status">
              {start + 1}–{Math.min(start + pageSize, rows.length)} of {rows.length}{' '}
              {rows.length === 1 ? 'flick' : 'flicks'}
            </p>
            {rows.length > pageSize && (
              <div className="actions">
                <button className="smallBtn" disabled={current === 0} onClick={() => go(current - 1)}>
                  Previous page
                </button>
                <button
                  className="smallBtn"
                  disabled={start + pageSize >= rows.length}
                  onClick={() => go(current + 1)}
                >
                  Next page
                </button>
              </div>
            )}
          </div>
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  {[
                    'Recording',
                    'Landing',
                    'Compare',
                    'Outcome',
                    'Direction',
                    'Sensitivity',
                    'Flick time',
                    'Detection',
                  ].map((s) => (
                    <th key={s}>{s}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.slice(start, start + pageSize).map((row) => {
                  const { session: s, event: e, id } = row
                  const picked = selected.indexOf(row)
                  return (
                    <tr key={id}>
                      <td title={s.name}>
                        <span className="truncate">{s.name}</span>
                        <small>
                          {[shortDate(playedAt(s)), s.map, s.agent].filter(Boolean).join(' · ')}
                        </small>
                      </td>
                      <td>
                        <button
                          className="link"
                          aria-label={'Open ' + s.name + ' at ' + timestamp(e.time)}
                          onClick={() => open(s, e)}
                        >
                          {timestamp(e.time)}
                        </button>
                      </td>
                      <td>
                        <button
                          className="smallBtn"
                          aria-pressed={picked !== -1}
                          onClick={() => choose(id)}
                        >
                          {picked === 0
                            ? 'First'
                            : picked === 1
                              ? 'Second'
                              : b
                                ? 'Replace second'
                                : 'Compare'}
                        </button>
                      </td>
                      <td style={{ color: colors[e.outcome] }}>
                        {labels[e.outcome]}
                        {e.ignored && <small>Excluded</small>}
                      </td>
                      <td>{e.direction}</td>
                      <td>
                        {s.reviewOnly ? 'Review only' : sens(s.sensitivity)}
                        {!s.reviewOnly && <small>{s.dpi} DPI</small>}
                      </td>
                      <td>{e.flickMs} ms</td>
                      <td>
                        {e.added
                          ? 'By hand'
                          : (e.feedback ??
                            (e.reviewReason === 'similar' && e.ignored
                              ? 'Similar outline'
                              : e.confidence
                                ? e.confidence + ' confidence'
                                : '—'))}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  )
}
