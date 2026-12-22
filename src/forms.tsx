import licenses from '../THIRD_PARTY_NOTICES.txt?raw'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Check, FileVideo, LockKeyhole, Pause, Play, Upload, X } from 'lucide-react'
import { defaults, fingerprint, playedAt, reach, recordingTypes } from './data'
import sampleClip from './sample.mp4'
import { Head } from './charts'
import { hasAccounts } from './library'
import { Preview } from './preview'
import type { Area, Color, Session, Settings } from './types'
import { analyze, unsupported } from './video'

export function Modal({
  title,
  children,
  close,
}: {
  title: string
  children: ReactNode
  close?: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const box = dialog.current!
    box.showModal()
    return () => box.close()
  }, [])
  return (
    <dialog
      ref={dialog}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        close?.()
      }}
      onClick={(e) => {
        if (e.target === dialog.current) close?.()
      }}
    >
      <div className="dialogContent">
        <div className="cardtitle">
          <h2>{title}</h2>
          {close && (
            <button className="icon" onClick={close} aria-label="Close">
              <X size={21} />
            </button>
          )}
        </div>
        {children}
      </div>
    </dialog>
  )
}

type Props = {
  initial: Settings
  existing: Session[]
  inline?: boolean
  importing: boolean
  editing?: Session
  source?: File
  note?: string
  edit?: (session: Session, file: File) => void
  save: (s: Settings) => void
  /** Save one session and open it. */
  finish: (s: Session, file?: File) => Promise<void>
  /** Save one session of a queue without leaving this screen. */
  keep: (s: Session, file: File) => Promise<void>
  /** Leave a finished queue, opening a session if one was saved. */
  done: (s?: Session) => void
  working: (busy: boolean) => void
  close: () => void
  children?: ReactNode
}

interface Result {
  name: string
  note: string
  session?: Session
}

class Duplicate extends Error {
  constructor(readonly session: Session) {
    super(
      'This recording is in History. Edit the existing session to correct settings or run analysis again.',
    )
  }
}

/** The desktop page carries the sample inside it. The website loads it on request. */
async function loadSample(signal: AbortSignal) {
  const type = 'video/mp4'
  if (sampleClip.startsWith('data:')) {
    const bytes = Uint8Array.from(atob(sampleClip.split(',')[1]), (char) => char.charCodeAt(0))
    return new File([bytes], 'Practice sample.mp4', { type })
  }
  const response = await fetch(sampleClip, { signal }).catch(() => undefined)
  signal.throwIfAborted()
  if (!response?.ok) throw new Error('Could not load the sample. Check your connection and try again.')
  return new File([await response.blob()], 'Practice sample.mp4', { type })
}

// Dates in the form are whole days. Noon avoids shifting a day across time zones.
const toDay = (ms: number) => {
  const date = new Date(ms)
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((n) => String(n).padStart(2, '0'))
    .join('-')
}
// Some tools reset file dates. Nothing from before Valorant's release can be a match.
const RELEASE = Date.UTC(2020, 5, 1)
const fileDate = ({ lastModified }: File) =>
  lastModified > RELEASE && lastModified <= Date.now() ? lastModified : undefined
const fromDay = (day: string) => new Date(day + 'T12:00').getTime()

const sameAreas = (a: Area[] = [], b: Area[] = []) => JSON.stringify(a) === JSON.stringify(b)

export function Setup({
  initial: settings,
  inline,
  existing,
  importing,
  editing,
  source,
  note,
  edit,
  save,
  finish,
  keep,
  done,
  working,
  close,
  children,
}: Props) {
  const initial = editing ?? settings
  const [files, setFiles] = useState<File[]>(source ? [source] : [])
  const file = files[0] as File | undefined
  const [color, setColor] = useState(initial.color)
  const [areas, setAreas] = useState(initial.ignore ?? [])
  const [duplicate, setDuplicate] = useState<Session>()
  const [rerun, setRerun] = useState(false)
  const [quality, setQuality] = useState(initial.quality)
  // These change what the detector would find, so saved flicks no longer apply.
  const outdated =
    !!editing &&
    (quality !== editing.quality || color !== editing.color || !sameAreas(areas, editing.ignore))
  const rescan = outdated || rerun
  const [saving, setSaving] = useState(false)
  const [place, setPlace] = useState({ index: 0, total: 1, name: '' })
  const [stage, setStage] = useState<'checking' | 'scanning' | 'saving'>()
  const busy = stage !== undefined
  const [progress, setProgress] = useState(0)
  const [error, warn] = useState('')
  const [paused, pause] = useState(false)
  const [aim, setAim] = useState(reach(initial))
  const [report, setReport] = useState<Result[]>()
  const task = useRef<ReturnType<typeof analyze> | null>(null)
  const check = useRef<AbortController | null>(null)
  const stopped = useRef(false)
  const problem = importing && (!editing || rescan) ? unsupported() : undefined
  const settingsKey = editing?.id ?? JSON.stringify(settings)
  function cancel(stopQueue: boolean) {
    stopped.current = stopQueue
    check.current?.abort()
    task.current?.cancel()
  }
  useEffect(() => () => cancel(true), [])
  // Follow defaults saved in Settings while this form is open.
  const shownKey = useRef(settingsKey)
  useEffect(() => {
    if (shownKey.current === settingsKey) return
    shownKey.current = settingsKey
    setColor(initial.color)
    setQuality(initial.quality)
    setAreas(initial.ignore ?? [])
    setAim(reach(initial))
  }, [settingsKey])
  // Keep the initial import visible through its queue report, even once the
  // first successful save gives the dashboard a session to display.
  const active = busy || !!report
  useEffect(() => {
    if (!active) return
    working(true)
    return () => working(false)
  }, [active])
  useEffect(() => {
    if (!busy) return
    const warnBeforeLeaving = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', warnBeforeLeaving)
    return () => {
      window.removeEventListener('beforeunload', warnBeforeLeaving)
    }
  }, [busy])

  function selectFiles(next: Iterable<File> | null | undefined) {
    const chosen = [...(next ?? [])]
    if (!chosen.length) return
    setFiles(editing ? chosen.slice(0, 1) : chosen)
    setDuplicate(undefined)
    warn('')
  }

  /** Analyze one recording. Every failure has a message fit for the screen. */
  async function scan(
    recording: File,
    s: Settings,
    demo: boolean,
    reviewOnly: boolean,
    seen: Session[],
  ) {
    // File reads and Web Crypto don't support AbortSignal. Let the user leave
    // immediately, even if the underlying device takes a long time to respond.
    const controller = (check.current = new AbortController())
    setStage('checking')
    const aborted = new Promise<never>((_, reject) => {
      const { signal } = controller
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    })
    const id = await Promise.race([fingerprint(recording), aborted]).finally(() => {
      check.current = null
    })
    if (editing && id !== editing.id) throw new Error('That file does not match this session.')
    const match = seen.find((r) => r.id === id)
    if (match && !editing) throw new Duplicate(match)
    controller.signal.throwIfAborted()
    setStage('scanning')
    const job = (task.current = analyze(recording, s, setProgress))
    const analysis = await job.result.finally(() => (task.current = null))
    if (!analysis.events.length)
      throw new Error(
        editing
          ? 'No flicks found. Check the enemy outline color. Your previous analysis is unchanged.'
          : 'No flicks found. Check the enemy outline color, try Balanced mode or use an uncut range clip with clearly visible targets. No session saved.',
      )
    setStage('saving')
    return {
      ...s,
      ...analysis,
      id,
      date: editing?.date ?? Date.now(),
      recorded: editing ? editing.recorded : demo ? undefined : fileDate(recording),
      name: editing?.name ?? recording.name,
      demo,
      reviewOnly,
    } satisfies Session
  }

  async function submit(form: HTMLFormElement, demo = false) {
    const values = new FormData(form)
    let s: Settings = {
      dpi: Number(values.get('dpi')),
      sensitivity: Number(values.get('sensitivity')),
      width: Number(values.get('width')),
      height: Number(values.get('height')),
      polling: Number(values.get('polling')),
      color,
      mode: values.get('mode') as Settings['mode'],
      quality: values.get('quality') as Settings['quality'],
      ...(areas.length > 0 && { ignore: areas }),
    }
    warn('')
    if (!demo && s.width < s.height) return warn('Use a landscape resolution.')
    if (!importing) {
      save(s)
      close()
      return
    }
    const reviewOnly = !demo && values.has('reviewOnly')
    const day = values.get('recorded')
    const recorded =
      editing && typeof day === 'string' && day && day !== toDay(playedAt(editing))
        ? { recorded: fromDay(day) }
        : {}
    if (editing && !rescan) {
      setSaving(true)
      try {
        await finish({ ...editing, ...s, ...recorded, reviewOnly })
        close()
      } catch (e) {
        warn(e instanceof Error ? e.message : 'Could not save changes.')
      } finally {
        setSaving(false)
      }
      return
    }
    if (demo) s = { ...defaults, quality: 'balanced', mode: 'Practice range', width: 960, height: 540 }
    else if (!file)
      return warn(
        editing
          ? 'Choose the original recording to run analysis again.'
          : 'Choose a finished recording first.',
      )
    stopped.current = false
    const total = demo ? 1 : files.length
    setPlace({ index: 0, total, name: demo ? 'Practice sample.mp4' : files[0].name })
    setStage('checking')
    setProgress(0)
    pause(false)
    // A sleeping computer would stop a long queue. Not every browser allows this.
    const awake = navigator.wakeLock?.request('screen').catch(() => undefined)
    try {
      if (total === 1) {
        const recording = demo
          ? await loadSample((check.current = new AbortController()).signal)
          : files[0]
        if (stopped.current) return
        const session = await scan(recording, s, demo, reviewOnly, existing)
        await finish({ ...session, ...recorded }, recording)
        if (!demo && !reviewOnly && !editing) save(s)
        close()
        return
      }
      const results: Result[] = []
      const seen = [...existing]
      for (const [index, recording] of files.entries()) {
        if (stopped.current) break
        setPlace({ index, total, name: recording.name })
        setProgress(0)
        pause(false)
        try {
          const session = await scan(recording, s, false, reviewOnly, seen)
          await keep(session, recording)
          seen.push(session)
          results.push({ name: recording.name, note: session.events.length + ' flicks', session })
        } catch (e) {
          if (stopped.current) break
          results.push({
            name: recording.name,
            note:
              e instanceof Duplicate
                ? 'Already in History'
                : e instanceof DOMException && e.name === 'AbortError'
                  ? 'Skipped'
                  : e instanceof Error
                    ? e.message
                    : 'This recording could not be analyzed.',
          })
        }
      }
      for (const { name } of files.slice(results.length)) results.push({ name, note: 'Not analyzed' })
      if (!reviewOnly && results.some((r) => r.session)) save(s)
      setReport(results)
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return
      if (e instanceof Duplicate) setDuplicate(e.session)
      warn(e instanceof Error ? e.message : 'This recording could not be analyzed.')
    } finally {
      check.current = null
      setStage(undefined)
      void awake?.then((lock) => lock?.release()).catch(() => {})
    }
  }
  const title = editing ? 'Edit session' : importing ? 'Analyze recording' : 'Settings'
  const submitLabel = editing
    ? rescan
      ? 'Reanalyze recording'
      : 'Save changes'
    : !importing
      ? 'Save settings'
      : files.length > 1
        ? `Analyze ${files.length} recordings`
        : 'Start analysis'
  const updateAim = (form: HTMLFormElement) => {
    const values = new FormData(form)
    const next = { dpi: Number(values.get('dpi')), sensitivity: Number(values.get('sensitivity')) }
    if (next.dpi > 0 && next.sensitivity > 0) setAim(reach(next))
  }
  const saved = report?.filter((r) => r.session) ?? []
  const closeReport = () => {
    // With zero saved sessions the inline form stays mounted.
    setReport(undefined)
    done(saved[0]?.session)
  }
  const results = report && (
    <div className="report">
      <p>
        {saved.length} of {report.length} recordings saved.
      </p>
      <ul>
        {report.map((r, i) => (
          <li key={i}>
            {r.session ? <Check className="lime" size={16} /> : <X size={16} />}
            <div>
              <b>{r.name}</b>
              <small>{r.note}</small>
            </div>
          </li>
        ))}
      </ul>
      <button className="btn primary wide" type="button" onClick={closeReport}>
        {saved.length ? 'View results' : 'Close'}
      </button>
    </div>
  )
  const form = (
    <form
      hidden={!!report}
      onChange={(e) => {
        updateAim(e.currentTarget)
        if (!editing) return
        setQuality(new FormData(e.currentTarget).get('quality') as Settings['quality'])
        warn('')
      }}
      onSubmit={(e) => {
        e.preventDefault()
        void submit(e.currentTarget)
      }}
    >
      <div hidden={busy}>
        {editing && <p className="editing">{editing.name} · Changes apply to this session only.</p>}
        {note && <p className="runNote">{note}</p>}
        {problem && <p role="alert">{problem}</p>}
        {importing && (!editing || rescan) && (
          <label
            className="drop"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault()
              selectFiles(e.dataTransfer.files)
            }}
          >
            {file ? <FileVideo /> : <Upload />}
            <b>
              {files.length > 1
                ? `${files.length} recordings`
                : (file?.name ??
                  (editing ? 'Choose the original recording' : 'Choose a video or drop it here'))}
            </b>
            {!editing && (
              <small>
                {file
                  ? 'Choose something else'
                  : 'MP4, WebM, MOV or MKV · Select several to analyze them in a row'}
              </small>
            )}
            <input
              aria-label="Recording"
              className="hidden"
              type="file"
              accept={recordingTypes}
              multiple={!editing}
              onChange={(e) => {
                selectFiles(e.target.files)
                e.target.value = ''
              }}
            />
          </label>
        )}
        {files.length > 1 && (
          <ul className="queue">
            {files.map((f, i) => (
              <li key={i}>
                <span>{f.name}</span>
                <button
                  type="button"
                  className="icon"
                  aria-label={'Remove ' + f.name}
                  onClick={() => setFiles(files.filter((_, k) => k !== i))}
                >
                  <X size={15} />
                </button>
              </li>
            ))}
          </ul>
        )}
        {importing && file && !active && !problem && (!editing || rescan) && (
          <Preview file={file} color={color} setColor={setColor} areas={areas} setAreas={setAreas} />
        )}
        {!importing && (
          <p>Set defaults for future recordings. Existing sessions keep their original settings.</p>
        )}
        {/* Refresh defaults after Settings saves without losing the selected video. */}
        <div className="fields" key={settingsKey}>
          <label>
            Mouse DPI
            <input required name="dpi" type="number" min={1} max={100000} defaultValue={initial.dpi} />
          </label>
          <label>
            In-game sensitivity
            <input
              required
              name="sensitivity"
              type="number"
              step=".001"
              min=".001"
              max="10"
              defaultValue={initial.sensitivity.toFixed(3)}
            />
          </label>
          <label>
            Resolution
            <div className="resolution">
              <input
                required
                aria-label="Width"
                type="number"
                name="width"
                min={320}
                max={16384}
                defaultValue={initial.width}
              />
              ×
              <input
                required
                aria-label="Height"
                type="number"
                name="height"
                min={180}
                max={16384}
                defaultValue={initial.height}
              />
            </div>
          </label>
          <label>
            Polling rate (Hz)
            <input
              required
              name="polling"
              type="number"
              min={1}
              max={16000}
              defaultValue={initial.polling}
            />
          </label>
          <label>
            Mode
            <select name="mode" defaultValue={initial.mode}>
              <option>Deathmatch</option>
              <option>Competitive</option>
              <option>Practice range</option>
            </select>
          </label>
          <label>
            Enemy outline
            <select name="color" value={color} onChange={(e) => setColor(e.target.value as Color)}>
              <option value="red">Red</option>
              <option value="purple">Purple</option>
              <option value="yellow">Yellow</option>
            </select>
          </label>
          {editing && (
            <label>
              Recorded on
              <input name="recorded" type="date" defaultValue={toDay(playedAt(editing))} />
            </label>
          )}
          <label className={editing ? undefined : 'wide'}>
            Analysis quality
            <select name="quality" defaultValue={initial.quality}>
              <option value="eco">Eco · Up to 20 fps, lower CPU use</option>
              <option value="balanced">Balanced · Up to 30 fps</option>
              <option value="full">Full · Every frame, higher CPU use</option>
            </select>
          </label>
        </div>
        <p className="reach">{aim}</p>
        {areas.length > 0 && (!importing || !file) && (
          <p className="editing">
            {areas.length === 1 ? '1 area' : areas.length + ' areas'} of the screen ignored.{' '}
            <button type="button" className="link" onClick={() => setAreas([])}>
              Stop ignoring
            </button>
          </p>
        )}
        {importing && (
          <label className="skip">
            <input type="checkbox" name="reviewOnly" defaultChecked={editing?.reviewOnly} /> Review only
            · Keep this clip out of my optimizer
          </label>
        )}
        {editing && (
          <>
            <label className="skip">
              <input
                type="checkbox"
                checked={rescan}
                disabled={outdated}
                onChange={(e) => setRerun(e.target.checked)}
              />
              Run analysis again
            </label>
            <p className="editing">
              {rescan
                ? 'A successful scan replaces flicks and clears exclusions and manual fixes. If you cancel or the scan fails, the saved results stay unchanged.'
                : 'Your flicks, exclusions and manual fixes stay saved. Changing the outline color, ignored areas or analysis quality requires another scan.'}
            </p>
          </>
        )}
        <p className="info">
          <LockKeyhole size={16} /> Your recording stays on this device.
        </p>
        {error && <p role="alert">{error}</p>}
        {duplicate && edit && file ? (
          <button className="btn primary wide" type="button" onClick={() => edit(duplicate, file)}>
            Edit session
          </button>
        ) : (
          <button className="btn primary wide" type="submit" disabled={saving || !!problem}>
            {saving ? 'Saving…' : submitLabel}
          </button>
        )}
      </div>
      {busy && (
        <div className="busy">
          <p>
            {place.total > 1 && `${place.index + 1} of ${place.total} · `}
            {place.name}
          </p>
          <div className="cardtitle">
            {stage === 'checking'
              ? 'Checking recording…'
              : stage === 'saving'
                ? 'Saving…'
                : paused
                  ? 'Paused'
                  : 'Scanning for flicks…'}
            <b>{Math.floor(progress * 100)}%</b>
          </div>
          <progress max={1} value={progress} />
          <p>
            {__WEB__
              ? 'Keep this tab open. Eco pauses while the tab is hidden. Pause before you start another match.'
              : 'Pause before you start another match. Eco pauses when you minimize the window.'}
          </p>
          <div className="actions">
            <button
              type="button"
              className="btn"
              disabled={stage === 'saving' && place.total === 1}
              onClick={() => cancel(true)}
            >
              {place.total > 1 ? 'Stop' : 'Cancel'}
            </button>
            {place.total > 1 && (
              <button
                type="button"
                className="btn"
                disabled={stage === 'saving'}
                onClick={() => cancel(false)}
              >
                Skip this one
              </button>
            )}
            <button
              type="button"
              className="btn primary"
              disabled={stage !== 'scanning'}
              onClick={() => {
                if (!task.current) return
                paused ? task.current.resume() : task.current.pause()
                pause(!paused)
              }}
            >
              {paused ? (
                <>
                  <Play size={16} />
                  Resume
                </>
              ) : (
                <>
                  <Pause size={16} />
                  Pause
                </>
              )}
            </button>
          </div>
        </div>
      )}
      {inline && !busy && (
        <button
          className="sampleLink"
          type="button"
          disabled={!!problem}
          onClick={(e) => submit(e.currentTarget.form!, true)}
        >
          <Play size={14} />
          Try a sample recording
        </button>
      )}
      {inline && !busy && children}
    </form>
  )
  if (inline)
    return (
      <div className="firstRun">
        <section className="intro">
          <h1>Review your aim</h1>
          <p>Open a finished recording to check your flicks against the detected head position.</p>
          <div className="scopeArt">
            <svg viewBox="-240 -180 480 360" aria-hidden>
              <g stroke="#435054" strokeWidth=".8" fill="none">
                <circle r="159" />
                <circle r="133" strokeDasharray="2 7" />
                <path d="M-240 0H240 M0 -180V180" strokeDasharray="3 6" />
                {Array.from({ length: 72 }, (_, i) => (
                  <path
                    key={i}
                    transform={'rotate(' + 5 * i + ')'}
                    d={i % 9 ? 'M0 -159v6' : 'M0 -159v15'}
                  />
                ))}
              </g>
              <g transform="translate(0 12)">
                <Head />
              </g>
              <path
                stroke="var(--lime)"
                fill="none"
                strokeWidth="2"
                d="M-92 -64V-108H-52M92 -64V-108H52M-92 44V88H-52M92 44V88H52"
              />
              <g stroke="var(--lime)" strokeWidth="1.5" fill="none">
                <path d="M-35 0H-7M35 0H7M0 -35V-7M0 35V7" />
                <circle r="20" />
              </g>
            </svg>
          </div>
        </section>
        <section className="entry">
          <h2>{busy ? 'Analyzing recording' : report ? 'Recordings analyzed' : 'New session'}</h2>
          {results}
          {form}
        </section>
      </div>
    )
  return (
    <Modal
      title={busy ? 'Analyzing recording' : report ? 'Recordings analyzed' : title}
      close={busy || saving ? undefined : report ? closeReport : close}
    >
      {results}
      {form}
    </Modal>
  )
}

export function Guide({ close }: { close: () => void }) {
  return (
    <Modal close={close} title="How to use Optisense">
      <div className="guide">
        <h3>Recording a session</h3>
        <p>
          Record your own view while you play. Use the full game window in landscape with a centered
          crosshair and clear enemy outlines. Start with stationary targets in the practice range.
          Spectator and replay modes can show players behind walls and skew the results.
        </p>
        <h3>Analysis quality</h3>
        <p>
          Enter the settings used in the clip. Choose Review only for streamer footage or edited
          highlights. Eco pauses when minimized and samples up to 20 frames per second. Try Full for fast
          flicks. Video decoding can still use CPU and GPU resources.
        </p>
        <p>
          The preview checks frames across the recording before the full scan. If no rings appear, try
          another outline color. Drag over a facecam, weapon or overlay to ignore that part of the
          screen. You can select several recordings to analyze them in a row.
        </p>
        <h3>Reading a replay</h3>
        <p>
          A flick ends at the first stop or reversal near an outlined target. Accurate means landing near
          its estimated head center. Overflicks go past it and underflicks fall short. Open Replays and
          compare the marked head with the video. Step through detected frames with the arrows. A dashed
          ring estimates motion between samples. During a gap the ring disappears. You can hide both
          markers or zoom in. Older sessions only have the landing position. Analyze the recording again
          to track the full flick.
        </p>
        <p>
          Reaction time estimates the delay between a visible target and movement. Smoothness measures
          path efficiency. Tracking, shakiness and corrections summarize up to 350 ms after landing. Head
          height error measures the initial vertical gap as a percentage of the screen.
        </p>
        <p>
          The detector checks the body shape around each outline. It can miss a player behind cover or
          mistake a decoy, an ability or part of the map for a target. Press X in Replays to exclude a
          false detection. Video alone can’t confirm hits or separate enemy motion from mouse input. A
          late decline in score and control can suggest fatigue.
        </p>
        <h3>Fixing mistakes</h3>
        <p>
          In Replays, use Move ring to put a landing on the head, or choose another outcome. Add a missed
          flick by marking the head at its start and its landing. Flicks added by hand have no smoothness
          or shakiness. Exclude anything that isn’t a flick. You can undo each of these.
        </p>
        <p>
          Use Edit in History to correct a session without reimporting it. Changing the outline color,
          ignored areas or analysis quality requires the original video. A new scan replaces the previous
          detections and clears exclusions and manual fixes.
        </p>
        <h3>Comparing settings</h3>
        <p>
          The guided test in Optimizer alternates two sensitivities over four recordings and tells you
          what to play next. Use the same drill each time and rest between runs.
        </p>
        <p>
          The optimizer groups sessions with matching setups. Scores weight accuracy at 50%, control at
          20%, speed at 15% and timing consistency at 15%. Suggestions never change your game settings.
          eDPI is DPI × sensitivity. The cm/360 value is how far the mouse moves for a full turn in
          Valorant.
        </p>
        <h3>Privacy and compatibility</h3>
        <p>
          Videos are analyzed on this computer and never uploaded. Settings, filenames and results are
          saved {__WEB__ ? 'in this browser' : 'on this device'}. Reselect the source file to replay
          after restarting. History lets you delete sessions and save a backup.
          {hasAccounts &&
            ' If you sign in, your settings, filenames and results are also stored in your account with Google Firebase. Signing out removes them from this browser, and deleting your account removes them everywhere.'}
        </p>
        <p>
          Optisense does not connect to your game or provide live assistance. Riot approval and Vanguard
          compatibility are unverified.
        </p>
        <details className="licenses">
          <summary>Third-party notices</summary>
          <pre>{licenses}</pre>
        </details>
      </div>
    </Modal>
  )
}
