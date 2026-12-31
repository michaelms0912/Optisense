import { useEffect, useMemo, useRef, useState } from 'react'
import { useDashboard } from './dashboardLayout'
import { fingerprint as identify, labels, preciseClock, recordingTypes, sens } from './data'
import { recommend, summarize } from './optimizer'
import { fingerprint, profileRuns } from './playerProfile'
import { shotHead } from './duelLogic'
import type { Session } from './types'
import type { PreviewFrame, sampleFrames } from './video'

export type ReportVideo = {
  getFile: (s: Session) => File | undefined
  attach: (s: Session, f: File) => void
  sample: typeof sampleFrames
}
const fields = {
  profile: 'Aim fingerprint',
  progress: 'Session scores',
  settings: 'Settings and advice',
  frame: 'Replay frame',
}
const defaults = { profile: true, progress: true, settings: false, frame: false }
type Field = keyof typeof defaults

export function PlayerReport({
  session,
  history,
  video,
  uid,
}: {
  session: Session
  history: Session[]
  video?: ReportVideo
  uid?: string
}) {
  const [open, show] = useState(false)
  const [options, set] = useState(defaults)
  const [alias, name] = useState('')
  const [index, pick] = useState(0)
  const [error, fail] = useState('')
  const [checking, check] = useState(false)
  const [decoded, read] = useState<{ frame: PreviewFrame; file: File; time: number }>()
  const [problem, warn] = useState('')
  const [ready, enable] = useState(false)
  const {
    prefs: { priority, lock },
  } = useDashboard(uid)
  const canvas = useRef<HTMLCanvasElement>(null)
  const file = video?.getFile(session)
  const sample = video?.sample
  const event = session.events[index] ?? session.events[0]
  const withFrame = options.frame && open
  const hasContent = Object.values(options).some(Boolean)
  const frame =
    decoded && decoded.file === file && decoded.time === event?.time ? decoded.frame : undefined
  const stats = useMemo(() => {
    if (!open) return
    const clips = profileRuns(session, history, true)
    const scores = clips.map((s) => summarize(s.events).score)
    const data = fingerprint(clips)
    const report = lock ? undefined : recommend(session, history, priority)
    return { data, scores, report }
  }, [open, session, history, priority, lock])

  useEffect(() => {
    read(undefined)
    fail('')
    if (!withFrame || !file || !sample || !event) return
    let active = true
    const job = sample(file, event.time + 0.000001)
    job.result.then(
      (result) => {
        if (!active) return
        const image = result.frames[0]
        if (!image) return fail('No frame at this time. Choose a different flick or turn the frame off.')
        read({ frame: image, file, time: event.time })
      },
      () => {
        if (active) fail('Could not decode this frame. Try a different flick or turn the frame off.')
      },
    )
    return () => {
      active = false
      job.cancel()
    }
  }, [file, event, withFrame, sample])

  useEffect(() => {
    const out = canvas.current
    if (!open || !stats || !out) return
    let active = true
    enable(false)
    warn('')
    const { data, scores, report } = stats
    const image = withFrame ? frame : undefined
    const metrics = data.metrics.filter((m) => m.value !== null)
    const frameHeight = image ? Math.round((944 * image.height) / image.width) : 0
    const draw = () => {
      if (!active) return
      const accent = getComputedStyle(out).getPropertyValue('--lime').trim()
      out.width = 1080
      out.height =
        302 +
        (options.profile ? 102 + metrics.length * 53 : 0) +
        (options.progress ? 198 : 0) +
        (options.settings ? 200 : 0) +
        (image ? frameHeight + 88 : 0)
      const c = out.getContext('2d')
      if (!c) throw Error()
      const box = (x: number, y: number, w: number, h: number, color: string) => {
        c.fillStyle = color
        c.fillRect(x, y, w, h)
      }
      const text = (s: string, x: number, y: number, size: number, color = '#f6f6f7', max = 944) => {
        c.fillStyle = color
        c.font = '540 ' + size + 'px Public, sans-serif'
        c.fillText(s, x, y, max)
      }
      const muted = '#babdc5'
      box(0, 0, out.width, out.height, '#101113')
      text('Optisense', 68, 76, 36, accent)
      text('VALORANT  /  ' + session.mode, 592, 75, 24, muted, 420)
      text(alias.trim() || 'Player report', 68, 166, 66)
      text(
        data.clips +
          (data.clips === 1 ? ' matching recording' : ' matching recordings') +
          '   ·   ' +
          data.count +
          (data.count === 1 ? ' flick' : ' flicks') +
          ' at one sensitivity',
        68,
        220,
        27,
        muted,
      )
      let y = 254
      if (options.profile) {
        text('Aim fingerprint   /   100', 68, y + 38, 29, accent)
        y += 64
        for (const m of metrics) {
          text(
            m.name + (m.name === 'Spray alignment' ? ' (' + data.spraySource + ')' : ''),
            68,
            y + 29,
            24,
            '#f6f6f7',
            330,
          )
          box(420, y + 14, 470, 7, '#35373a')
          box(420, y + 14, (470 * m.value!) / 100, 7, accent)
          text(String(m.value), 940, y + 29, 25)
          y += 53
        }
        y += 38
      }
      if (options.progress) {
        const recent = scores.slice(-16)
        text('Balanced scores   /   last ' + recent.length, 68, y + 32, 29, accent)
        const width = Math.min(125, 944 / recent.length)
        recent.forEach((score, i) => {
          box(
            68 + i * width,
            y + 153 - score * 0.72,
            width * 0.72,
            Math.max(1, score * 0.72),
            i === recent.length - 1 ? accent : '#8f939b',
          )
          text(String(score), 68 + i * width, y + 143 - score * 0.72, 21)
        })
        y += 198
      }
      if (options.settings) {
        text('Sensitivity   /   ' + priority, 68, y + 34, 29, accent)
        text(sens(session.sensitivity) + ' at ' + session.dpi + ' DPI', 68, y + 91, 42, '#f6f6f7', 425)
        text(
          lock
            ? 'Advice paused'
            : report?.range
              ? 'Supported   ' + [...new Set(report.range)].map(sens).join(' – ')
              : report?.adjustment
                ? 'Test   ' + sens(report.sensitivity)
                : 'Keep current',
          515,
          y + 91,
          34,
          accent,
          497,
        )
        // The explanation can include a comparison with another setting.
        const lines: string[] = []
        c.font = '540 21px Public, sans-serif'
        for (const word of (report?.reason ?? 'Sensitivity lock is on.').split(' ')) {
          const last = lines.length - 1
          if (!lines.length || c.measureText(lines[last] + ' ' + word).width > 922) lines.push(word)
          else lines[last] += ' ' + word
        }
        lines.slice(0, 3).forEach((s, i) => text(s, 68, y + 126 + i * 26, 21, muted))
        y += 200
      }
      if (image) {
        const source = document.createElement('canvas')
        source.width = image.width
        source.height = image.height
        source
          .getContext('2d')!
          .putImageData(new ImageData(image.pixels, image.width, image.height), 0, 0)
        const head = event.trace?.length ? shotHead(event, image.time) : undefined
        text(
          labels[event.outcome] +
            '   /   ' +
            preciseClock(image.time) +
            (head ? '   /   Estimated head' : ''),
          68,
          y + 34,
          27,
          accent,
        )
        c.drawImage(source, 68, y + 56, 944, frameHeight)
        if (head) {
          c.beginPath()
          c.arc(
            68 + 944 * head.x,
            y + 56 + frameHeight * head.y,
            Math.max(4, 944 * head.radius),
            0,
            2 * Math.PI,
          )
          c.lineWidth = 3
          c.strokeStyle = accent
          c.stroke()
        }
      }
      text('Estimates from recorded gameplay', 68, out.height - 28, 21, muted)
      enable(true)
    }
    function refresh() {
      document.fonts.ready.then(draw).catch(() => {
        if (active) warn('Preview unavailable. Try again in a current browser.')
      })
    }
    refresh()
    const observer = new MutationObserver(refresh)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] })
    return () => {
      observer.disconnect()
      active = false
    }
  }, [open, stats, alias, options, session, frame, withFrame, event, priority, lock])

  function save() {
    const out = canvas.current
    if (!out || !ready || !hasContent || (withFrame && !frame)) return
    out.toBlob((blob) => {
      if (!blob) return warn('Could not save the image. Try again without a frame.')
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = 'optisense-player.png'
      a.click()
      window.setTimeout(() => URL.revokeObjectURL(a.href), 30000)
    }, 'image/png')
  }
  return (
    <section className="playerView">
      <div className="cardtitle">
        <h2>Player report</h2>
        <button className="smallBtn" aria-expanded={open} onClick={() => show(!open)}>
          {open ? 'Close report' : 'Create report'}
        </button>
      </div>
      <p>
        Save a PNG of all matching runs at {sens(session.sensitivity)}, regardless of the chart window.
        Names and video are private by default.
      </p>
      {open && (
        <div className="playerSplit reportEditor">
          <div>
            <label>
              Display name (optional)
              <input
                type="text"
                value={alias}
                maxLength={30}
                autoComplete="off"
                onChange={(e) => name(e.target.value)}
              />
            </label>
            {(Object.keys(fields) as Field[]).map((key) => (
              <label key={key}>
                <input
                  type="checkbox"
                  checked={options[key]}
                  onChange={(e) => set({ ...options, [key]: e.target.checked })}
                />
                {fields[key]}
              </label>
            ))}
            {options.frame && (
              <>
                <p>Check for player names, chat and facecams in the preview before sharing.</p>
                {file ? (
                  <label>
                    Replay moment
                    <select
                      aria-label="Replay moment"
                      value={session.events.indexOf(event)}
                      onChange={(e) => pick(e.target.selectedIndex)}
                    >
                      {session.events.map((e, i) => (
                        <option key={i} value={i}>
                          {preciseClock(e.time)} · {labels[e.outcome]}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <label className="smallBtn">
                    Choose {session.name}
                    <input
                      type="file"
                      className="hidden"
                      disabled={checking}
                      accept={recordingTypes}
                      onChange={async (e) => {
                        const input = e.currentTarget,
                          source = input.files?.[0]
                        input.value = ''
                        if (!source || !video) return
                        check(true)
                        fail('')
                        try {
                          if ((await identify(source)) !== session.id)
                            return fail('That file does not match this recording.')
                          if (input.isConnected) video.attach(session, source)
                        } catch {
                          fail('Could not check this file.')
                        } finally {
                          check(false)
                        }
                      }}
                    />
                  </label>
                )}
                <p role="status">
                  {error || (checking ? 'Checking recording…' : !frame && file ? 'Reading frame…' : '')}
                </p>
              </>
            )}
            {!hasContent && <p role="status">Select at least one item to include in the report.</p>}
            <button
              className="btn primary"
              onClick={save}
              disabled={!hasContent || !ready || (withFrame && !frame)}
            >
              Download PNG
            </button>
            {problem && <p role="alert">{problem}</p>}
          </div>
          <canvas ref={canvas} aria-label="Player report preview" />
        </div>
      )}
    </section>
  )
}
