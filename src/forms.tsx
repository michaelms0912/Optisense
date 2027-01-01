import { Modal } from './modal'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Check, LockKeyhole, Pause, Play, Upload, X } from 'lucide-react'
import { DetectionAudit } from './audit'
import { DetectorVersion } from './detectorVersion'
import { applyFeedback } from './feedback'
import { identify } from './context'
import { clock, fingerprint, playedAt, reach, recordingTypes } from './data'
import { loadSample } from './sample'
import { Landing, jumpTo } from './landing'
import { Warmup, QueueWarmup } from './warmup'
import { Preview } from './preview'
import type { Area, Color, Session, Settings } from './types'
import { scanTimer, timeLeft, type Workload } from './workload'
import { analyze, unsupported, type ScanProgress } from './video'

type ClipInfo = Pick<Session, 'map' | 'agent' | 'warmupMinutes' | 'playedMinutes'>

function ClipFields({ info, change }: { info: ClipInfo; change: (info: ClipInfo) => void }) {
  return (
    <div className="fields">
      {(['map', 'agent'] as const).map((key) => (
        <label key={key}>
          {key === 'map' ? 'Map' : 'Agent'}
          <input
            type="text"
            value={info[key] ?? ''}
            maxLength={40}
            placeholder="Optional"
            onChange={(e) => change({ ...info, [key]: e.target.value })}
          />
        </label>
      ))}
      {(['warmupMinutes', 'playedMinutes'] as const).map((key) => (
        <label key={key}>
          {key === 'warmupMinutes' ? 'Warm-up minutes' : 'Minutes played before clip'}
          <input
            type="number"
            min={0}
            max={1440}
            value={info[key] ?? ''}
            placeholder="Optional"
            onChange={(e) =>
              change({ ...info, [key]: e.target.value === '' ? undefined : Number(e.target.value) })
            }
          />
        </label>
      ))}
    </div>
  )
}

function DeviceFields({ initial, collapse }: { initial: Settings; collapse: boolean }) {
  const [resolution, setResolution] = useState({
    width: String(initial.width),
    height: String(initial.height),
    polling: String(initial.polling),
  })
  const fields = (
    <div
      className="fields"
      onChange={(event) => {
        if (event.target instanceof HTMLInputElement)
          setResolution({ ...resolution, [event.target.name]: event.target.value })
      }}
    >
      <div className="deviceResolution" role="group" aria-label="Game resolution">
        Game resolution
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
      </div>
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
    </div>
  )
  if (!collapse) return fields
  return (
    <details className="deviceFields">
      <summary>
        Resolution &amp; polling
        <span>
          {resolution.width || '–'} × {resolution.height || '–'} · {resolution.polling || '–'} Hz
        </span>
      </summary>
      {fields}
    </details>
  )
}

type Props = {
  initial: Settings
  existing: Session[]
  inline?: boolean
  resume?: () => void
  showSettings?: () => void
  showGuide?: () => void
  importing: boolean
  editing?: Session
  source?: File
  note?: string
  edit: (session: Session, file: File) => void
  save: (s: Settings) => void
  /** Save one session and open it. */
  finish: (s: Session, file?: File) => Promise<void>
  /** Save one session of a queue without leaving this screen. */
  keep: (s: Session, file: File) => Promise<void>
  /** Leave a finished queue, opening a session if one was saved. */
  done: (s?: Session, file?: File) => void
  working: (busy: boolean) => void
  close: () => void
  children?: ReactNode
}

interface Result {
  miss?: NoFlicks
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

class NoFlicks extends Error {
  constructor(
    message: string,
    readonly firstOutlineTime?: number,
    readonly audit?: Session['audit'],
    readonly omitted?: number,
  ) {
    super(message)
  }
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
  resume,
  showSettings,
  showGuide,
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
  const [dragging, setDragging] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  // Parallel to the queue. Replacing the queue must never carry ratings to new clips.
  const [warmups, setWarmups] = useState<(number | undefined)[]>([editing?.warmup])
  const [details, setDetails] = useState<ClipInfo[]>(
    editing
      ? [
          {
            agent: editing.agent,
            map: editing.map,
            warmupMinutes: editing.warmupMinutes,
            playedMinutes: editing.playedMinutes,
          },
        ]
      : [],
  )
  const [skip, setSkip] = useState(true)
  const [gpu, useGpu] = useState(false)
  const [pauseAway, setPauseAway] = useState(false)
  const [away, setAway] = useState(false)
  const [stats, setStats] = useState<ScanProgress>()
  const [resources, setResources] = useState<Workload>()
  const [personal, personalize] = useState(true)
  const [remaining, estimate] = useState<number>()
  const file = files[0] as File | undefined
  // Preview suggestions belong to one file only. A choice in the form (even
  // before the preview finishes) always takes precedence.
  const [chosenColor, setColor] = useState<Color>()
  const [outline, setOutline] = useState<{ file: File; color?: Color }>()
  const checkOutline = importing && !editing && !note && files.length === 1 && !chosenColor
  const pendingOutline = checkOutline && outline?.file !== file
  const suggested = checkOutline && outline?.file === file ? outline?.color : undefined
  const color = chosenColor ?? suggested ?? initial.color
  const [areas, setAreas] = useState(initial.ignore ?? [])
  const [checked, setChecked] = useState<{ file: File; id?: string }>()
  const [fileError, setFileError] = useState('')
  // A size match is cheap. Only read file slices for a possible duplicate.
  const possibleDuplicate =
    !editing && files.length === 1 && file && existing.some((s) => s.id.startsWith(file.size + '-'))
  const lookingUp = possibleDuplicate && checked?.file !== file
  const duplicate =
    possibleDuplicate && checked?.file === file ? existing.find((s) => s.id === checked?.id) : undefined
  useEffect(() => {
    if (!possibleDuplicate || !file || checked?.file === file) return
    let current = true
    // The cancellable check at submission still handles a read failure here.
    fingerprint(file).then(
      (id) => current && setChecked({ file, id }),
      () => current && setChecked({ file }),
    )
    return () => {
      current = false
    }
  }, [file, possibleDuplicate, checked])
  const [rerun, setRerun] = useState(false)
  const [quality, setQuality] = useState(initial.quality)
  // These change what the detector would find, so saved flicks no longer apply.
  const outdated =
    !!editing &&
    (quality !== editing.quality || color !== editing.color || !sameAreas(areas, editing.ignore))
  const rescan = outdated || rerun
  const [saving, setSaving] = useState(false)
  const [place, setPlace] = useState({ index: 0, total: 1, name: '' })
  const [stage, setStage] = useState<'sample' | 'checking' | 'scanning' | 'saving'>()
  const busy = stage !== undefined
  const [progress, setProgress] = useState(0)
  const [error, warn] = useState('')
  const [miss, setMiss] = useState<NoFlicks>()
  const previewAnchor = useRef<HTMLDivElement>(null)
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
  const shown = useRef({ key: settingsKey, initial })
  useEffect(() => {
    if (shown.current.key === settingsKey) return
    const previous = shown.current.initial
    shown.current = { key: settingsKey, initial }
    // A saved default is not an explicit choice for this clip. A DPI edit
    // must leave both the detected color and any manual override intact.
    const newMask = !sameAreas(previous.ignore, initial.ignore)
    if (previous.color !== initial.color) setColor(undefined)
    if (previous.color !== initial.color || newMask) setOutline(undefined)
    if (previous.quality !== initial.quality) setQuality(initial.quality)
    if (newMask) setAreas(initial.ignore ?? [])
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
    if (!chosen.length || active || saving) return
    if (inline) jumpTo('session')
    // Mixed queues keep valid recordings and report skipped files individually.
    const invalid =
      chosen.length === 1 &&
      chosen.find(
        (item) =>
          !item.size ||
          (item.type &&
            !item.type.startsWith('video/') &&
            item.type !== 'application/octet-stream' &&
            !/\.(mp4|mkv|mov|webm)$/i.test(item.name)),
      )
    if (invalid || (editing && chosen.length > 1)) {
      warn('')
      setMiss(undefined)
      setFileError(
        !invalid
          ? 'Choose only the original recording for this session.'
          : !invalid.size
            ? invalid.name + ' is empty. Wait for the recording to finish.'
            : invalid.name + ' is not a video. Choose an MP4, MOV, WebM or MKV file.',
      )
      return
    }
    setFileError('')
    if (!editing && (file || chosen.length > 1)) {
      setWarmups([])
      setDetails([])
    }
    setFiles(chosen)
    setOutline(undefined)
    setChecked(undefined)
    setMiss(undefined)
    warn('')
  }

  async function openSample() {
    const controller = (check.current = new AbortController())
    warn('')
    setStage('sample')
    try {
      const { session, file } = await loadSample(controller.signal)
      if (!controller.signal.aborted) await finish(session, file)
    } catch {
      if (!controller.signal.aborted)
        warn('Could not load the sample. Check your connection and try again.')
    } finally {
      check.current = null
      setStage(undefined)
    }
  }

  /** Analyze one recording. Every failure has a message fit for the screen. */
  async function scan(
    recording: File,
    s: Settings,
    reviewOnly: boolean,
    seen: Session[],
    warmup?: number,
    index = 0,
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
    setResources(undefined)
    setStats(undefined)
    setAway(false)
    estimate(undefined)
    const timer = scanTimer()
    const job = (task.current = analyze(
      recording,
      s,
      (value, stats) => {
        setStats(stats)
        setProgress(value)
        estimate(timer.update(stats.time, stats.duration))
      },
      skip,
      {
        gpu,
        pauseAway,
        resources: setResources,
        away: (away) => {
          timer.interrupt()
          setAway(away)
        },
      },
    ))
    const { outlineFrames, firstOutlineTime, ...analysis } = await job.result.finally(
      () => (task.current = null),
    )
    if (!analysis.events.length && !analysis.encounters?.length) {
      const result = outlineFrames
        ? `Possible ${s.color} heads appeared in ${outlineFrames} ${outlineFrames === 1 ? 'frame' : 'frames'}, but no movement passed the tracking checks.`
        : `No ${s.color} heads detected in the scanned frames.`
      const advice = analysis.skippedSeconds
        ? 'Turn off Skip downtime in Scan options and try again.'
        : !outlineFrames
          ? 'Check the enemy outline color' + (s.ignore?.length ? ' and ignored areas.' : '.')
          : s.quality === 'full'
            ? 'Try a continuous clip showing a full flick.'
            : 'Try Full quality to check every frame.'
      const saved = editing ? 'Your previous analysis is unchanged.' : 'No session saved.'
      throw new NoFlicks(
        `No flicks found. ${result} ${advice} ${saved}`,
        firstOutlineTime,
        analysis.audit,
        analysis.omittedTracks,
      )
    }
    setStage('saving')
    const auto = identify(recording.name, analysis, seen)
    const info = details[index] ?? {}
    return {
      ...s,
      ...analysis,
      detector: __DETECTOR__,
      ...info,
      map: info.map?.trim() || (editing ? undefined : auto.map),
      agent: info.agent?.trim() || (editing ? undefined : auto.agent),
      events: personal && !reviewOnly ? applyFeedback(analysis.events, seen, s.color) : analysis.events,
      id,
      date: editing?.date ?? Date.now(),
      recorded: editing ? editing.recorded : fileDate(recording),
      name: editing?.name ?? recording.name,
      reviewOnly,
      ...(warmup && { warmup }),
    } satisfies Session
  }

  async function submit(form: HTMLFormElement) {
    if (active || saving || problem || duplicate || pendingOutline) return
    if (fileError && (!editing || rescan)) {
      picker.current?.focus()
      return
    }
    const values = new FormData(form)
    const s: Settings = {
      dpi: Number(values.get('dpi')),
      sensitivity: Number(values.get('sensitivity')),
      width: Number(values.get('width')),
      height: Number(values.get('height')),
      polling: Number(values.get('polling')),
      color,
      mode: values.get('mode') as Settings['mode'],
      quality,
      ...(areas.length > 0 && { ignore: areas }),
    }
    warn('')
    setMiss(undefined)
    if (s.width < s.height) {
      const width = form.querySelector<HTMLInputElement>('[name=width]')!
      const group = width.closest('details')
      if (group) group.open = true
      width.focus()
      return warn('Use a landscape resolution. Width must be at least as large as height.')
    }
    if (!importing) {
      save(s)
      close()
      return
    }
    const reviewOnly = values.has('reviewOnly')
    const day = values.get('recorded')
    const recorded =
      editing && typeof day === 'string' && day && day !== toDay(playedAt(editing))
        ? { recorded: fromDay(day) }
        : {}
    if (editing && !rescan) {
      setSaving(true)
      try {
        await finish({
          ...editing,
          ...s,
          ...recorded,
          ...details[0],
          map: details[0]?.map?.trim() || undefined,
          agent: details[0]?.agent?.trim() || undefined,
          reviewOnly,
          warmup: warmups[0],
        })
        close()
      } catch (e) {
        warn(e instanceof Error ? e.message : 'Could not save changes.')
      } finally {
        setSaving(false)
      }
      return
    }
    if (!file) {
      if (editing) {
        picker.current?.focus()
        return setFileError('Choose the original recording to run analysis again.')
      }
      picker.current?.click()
      return
    }
    stopped.current = false
    const total = files.length
    setPlace({ index: 0, total, name: file.name })
    setStage('checking')
    setProgress(0)
    pause(false)
    // A sleeping computer would stop a long queue. Not every browser allows this.
    const awake = navigator.wakeLock?.request('screen').catch(() => undefined)
    try {
      if (total === 1) {
        const session = await scan(file, s, reviewOnly, existing, warmups[0])
        await finish({ ...session, ...recorded }, file)
        if (!reviewOnly && !editing) save(s)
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
          const session = await scan(recording, s, reviewOnly, seen, warmups[index], index)
          await keep(session, recording)
          seen.push(session)
          results.push({
            name: recording.name,
            note: session.events.length
              ? session.events.length + ' flicks'
              : session.encounters?.length + ' encounters',
            session,
          })
        } catch (e) {
          if (stopped.current) break
          results.push({
            name: recording.name,
            miss: e instanceof NoFlicks ? e : undefined,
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
      if (e instanceof Duplicate) return setChecked({ file, id: e.session.id })
      if (e instanceof NoFlicks) return setMiss(e)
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
    setAim(next.dpi > 0 && next.sensitivity > 0 ? reach(next) : '')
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
              {!!r.miss?.audit?.length && (
                <DetectionAudit rows={r.miss.audit} omitted={r.miss.omitted} file={files[i]} />
              )}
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
      onInvalid={(e) => {
        const group = e.target instanceof Element && e.target.closest('details')
        if (group) group.open = true
      }}
      onChange={(e) => {
        if (!(e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement)) return
        const { name } = e.target
        if (name === 'dpi' || name === 'sensitivity') updateAim(e.currentTarget)
        if (name === 'quality' || name === 'color' || name === 'skip') setMiss(undefined)
        if (!duplicate) warn('')
      }}
      onSubmit={(e) => {
        e.preventDefault()
        void submit(e.currentTarget)
      }}
    >
      <div hidden={busy} inert={saving} className={inline ? 'sessionSetup' : undefined}>
        <div className="recordingSetup">
          {editing && <p className="editing">{editing.name} · Changes apply to this session only.</p>}
          {note && <p className="runNote">{note}</p>}
          {problem && <p role="alert">{problem}</p>}
          {importing && (!editing || rescan) && (
            <label
              data-dragging={dragging || undefined}
              className={file ? 'drop selectedFile' : 'drop'}
              onDragOver={(e) => {
                if (!e.dataTransfer.types.includes('Files')) return
                e.preventDefault()
                e.dataTransfer.dropEffect = 'copy'
                setDragging(true)
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault()
                e.stopPropagation()
                setDragging(false)
                selectFiles(e.dataTransfer.files)
              }}
            >
              {!file && <Upload />}
              <b>
                {dragging
                  ? file
                    ? 'Drop to replace selection'
                    : 'Drop to select recordings'
                  : files.length > 1
                    ? `${files.length} recordings`
                    : (file?.name ??
                      (editing ? 'Choose the original recording' : 'Choose a video or drop it here'))}
              </b>
              {file ? (
                <small>{files.length > 1 ? 'Replace all' : 'Change'}</small>
              ) : (
                !editing && <small>MP4, WebM, MOV or MKV · Select one or more clips</small>
              )}
              <input
                ref={picker}
                aria-label="Recording"
                aria-invalid={!!fileError}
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
          {fileError && (!editing || rescan) && (
            <p role="alert" className="fileError">
              {fileError}
              {file && (
                <>
                  {' '}
                  <button type="button" className="link" onClick={() => setFileError('')}>
                    Keep previous selection
                  </button>
                </>
              )}
            </p>
          )}
          {files.length > 1 && (
            <>
              <p className="queueIntro">Warm-up per clip · 1 cold, 10 fully warmed up</p>
              <ul className="queue">
                {files.map((f, i) => (
                  <li key={i}>
                    <span title={f.name}>{f.name}</span>
                    <QueueWarmup
                      file={f.name}
                      value={warmups[i]}
                      change={(rating) =>
                        setWarmups(files.map((_, k) => (k === i ? rating : warmups[k])))
                      }
                    />
                    <button
                      type="button"
                      className="icon"
                      aria-label={'Remove ' + f.name}
                      onClick={() => {
                        setDetails(files.map((_, k) => details[k] ?? {}).filter((_, k) => k !== i))
                        setWarmups(warmups.filter((_, k) => k !== i))
                        setFiles(files.filter((_, k) => k !== i))
                      }}
                    >
                      <X size={15} />
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
          {lookingUp && !active && <p role="status">Checking History…</p>}
          {importing &&
            file &&
            !active &&
            !problem &&
            !lookingUp &&
            !duplicate &&
            (!editing || rescan) && (
              <div className="previewAnchor" ref={previewAnchor} tabIndex={-1}>
                {files.length > 1 && (
                  <p className="queueIntro">
                    Previewing {file.name}. Settings and ignored areas apply to all {files.length} clips.
                  </p>
                )}
                <Preview
                  level={quality}
                  gpu={gpu}
                  file={file}
                  initialTime={miss?.firstOutlineTime}
                  color={color}
                  checkOutline={pendingOutline ? setOutline : undefined}
                  previousColor={suggested ? initial.color : undefined}
                  setColor={(value) => {
                    setMiss(undefined)
                    setColor(value)
                  }}
                  areas={areas}
                  setAreas={(value) => {
                    setMiss(undefined)
                    setAreas(value)
                  }}
                />
              </div>
            )}
          {!importing && <p>These defaults apply to future recordings.</p>}
          {inline && !file && (
            <p className="sessionTipText">
              Use a full-screen clip from your perspective at 30 fps or higher.
            </p>
          )}
          {inline && children}
        </div>
        {duplicate && file && (
          <div className="existingClip">
            <p role="status">This recording is in History.</p>
            <p>
              {duplicate.name} · {duplicate.dpi} DPI · {duplicate.sensitivity.toFixed(3)} sensitivity
            </p>
            <p>
              {duplicate.detector !== __DETECTOR__
                ? 'This analysis used a different detector version. '
                : ''}
              Edit the session to correct settings or run analysis again.
            </p>
            <div className="actions">
              <button className="btn primary" type="button" onClick={() => done(duplicate, file)}>
                Open saved results
              </button>
              <button className="btn" type="button" onClick={() => edit(duplicate, file)}>
                Edit session
              </button>
            </div>
          </div>
        )}
        <div className="clipSetup" hidden={!!duplicate}>
          {inline && <h3>Recording settings</h3>}
          {importing && !editing && !note && (
            <p className="defaultsNote">
              Match your in-game settings. Optisense remembers them after a successful scan unless you
              choose review only.
            </p>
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
              <select
                name="quality"
                value={quality}
                onChange={(e) => setQuality(e.target.value as Settings['quality'])}
              >
                <option value="eco">Eco · Up to 20 fps, lower CPU use</option>
                <option value="balanced">Balanced · Up to 30 fps</option>
                <option value="full">Full · Every frame, higher CPU use</option>
              </select>
            </label>
          </div>
          <p className="reach">{aim}</p>
          <DeviceFields
            key={'device-' + settingsKey}
            initial={initial}
            collapse={importing && !editing}
          />
          {importing && files.length <= 1 && (
            <Warmup value={warmups[0]} change={(rating) => setWarmups([rating])} />
          )}
          {importing && (
            <details className="clipDetails">
              <summary>
                Clip details <span>Optional</span>
              </summary>
              {!editing && <p>Leave map and agent blank to estimate them from the filename or HUD.</p>}
              {Array.from({ length: Math.max(files.length, 1) }, (_, index) => (
                <div key={index}>
                  {files.length > 1 && <b className="truncate">{files[index].name}</b>}
                  <ClipFields
                    info={details[index] ?? {}}
                    change={(value) =>
                      setDetails((old) => {
                        const next = old.slice()
                        next[index] = value
                        return next
                      })
                    }
                  />
                </div>
              ))}
            </details>
          )}
          {importing && (!editing || rescan) && (
            <details className="scanOptions">
              <summary>Scan options</summary>
              <label className="skip">
                <input
                  name="skip"
                  type="checkbox"
                  checked={skip}
                  onChange={(e) => setSkip(e.target.checked)}
                />
                Skip downtime during analysis
              </label>
              <label className="skip">
                <input
                  type="checkbox"
                  checked={pauseAway}
                  onChange={(e) => setPauseAway(e.target.checked)}
                />
                Pause when I switch to a game or another window
              </label>
              <label className="skip">
                <input type="checkbox" checked={gpu} onChange={(e) => useGpu(e.target.checked)} />
                Use WebGL for outline filtering
              </label>
              <p>WebGL can be slower on some devices. The CPU takes over if unavailable.</p>
              <label className="skip">
                <input
                  type="checkbox"
                  checked={personal}
                  onChange={(e) => personalize(e.target.checked)}
                />
                Check for shapes I rejected in earlier clips
              </label>
              <p>Similar outlines go to review. Review-only clips stay separate.</p>
              <DetectorVersion />
            </details>
          )}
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
              <input type="checkbox" name="reviewOnly" defaultChecked={editing?.reviewOnly} /> Review
              only · Keep {files.length > 1 ? 'these clips' : 'this clip'} out of my optimizer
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
                  ? 'A successful scan replaces flicks and clears duel marks, exclusions and manual fixes. Cancelling keeps your results.'
                  : 'You only need to rescan if you change outline color, ignored areas or analysis quality.'}
              </p>
            </>
          )}
          {importing && !editing && (
            <p className="info">
              <LockKeyhole size={16} /> Your recordings stay on this device.
            </p>
          )}
          {error && <p role="alert">{error}</p>}
          {miss && (
            <p role="alert">
              {miss.message}{' '}
              <button
                type="button"
                className="link"
                onClick={() => {
                  previewAnchor.current?.focus({ preventScroll: true })
                  previewAnchor.current?.scrollIntoView({ block: 'center' })
                }}
              >
                Check detection preview
              </button>
            </p>
          )}
          {!!miss?.audit?.length && (
            <DetectionAudit rows={miss.audit} omitted={miss.omitted} file={file} />
          )}
          <button
            className="btn primary wide"
            type="submit"
            aria-busy={pendingOutline || saving}
            disabled={saving || pendingOutline || !!problem || (!!fileError && (!editing || rescan))}
          >
            {saving ? 'Saving…' : submitLabel}
          </button>
        </div>
      </div>
      {stage === 'sample' && (
        <div className="busy">
          <progress aria-label="Loading sample clip" />
          <button type="button" className="btn" onClick={() => cancel(true)}>
            Cancel
          </button>
        </div>
      )}
      {busy && stage !== 'sample' && (
        <div className="busy">
          <p>
            {place.total > 1 && `${place.index + 1} of ${place.total} · `}
            {place.name}
          </p>
          <div className="cardtitle">
            <span role="status">
              {stage === 'checking'
                ? 'Checking recording…'
                : stage === 'saving'
                  ? 'Saving…'
                  : paused
                    ? 'Paused'
                    : away
                      ? 'Paused while away'
                      : 'Scanning for flicks…'}
            </span>
            {stage === 'scanning' && <b>{Math.floor(progress * 100)}%</b>}
          </div>
          <progress
            aria-label="Recording analysis"
            max={1}
            value={stage === 'scanning' ? progress : undefined}
          />
          {stage === 'scanning' && !paused && !away && (
            <p>
              {remaining === undefined
                ? 'Estimating time left…'
                : timeLeft(remaining) + ' left in this clip'}
            </p>
          )}
          {stage === 'scanning' && stats && (
            <div className="liveScan" aria-live="off">
              <div>
                <b>
                  {clock(stats.time)} / {clock(stats.duration)}
                </b>{' '}
                · {color} outlines
              </div>
              <div>
                <span>{stats.decoded.toLocaleString()} decoded</span>
                <span>{stats.analyzed.toLocaleString()} checked</span>
                <span>{stats.outlineFrames.toLocaleString()} with possible heads</span>
              </div>
            </div>
          )}
          {stage === 'scanning' && resources && (
            <p className="scanWorkload">
              {resources.hardware ? 'Hardware decoding requested' : 'Browser decoding'} ·{' '}
              {resources.gpu ? 'WebGL filter' : gpu ? 'CPU filter (WebGL unavailable)' : 'CPU filter'} ·
              Estimated frame buffers {resources.frameMiB} MiB
            </p>
          )}
          {stage === 'scanning' && (
            <p>
              {pauseAway
                ? 'Analysis pauses when you switch windows and resumes when you return.'
                : quality === 'eco'
                  ? __WEB__
                    ? 'Keep this tab visible. Eco pauses in the background.'
                    : 'Eco pauses when you minimize the window.'
                  : 'Pause the scan before you start another match.'}
            </p>
          )}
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
    </form>
  )
  if (inline)
    return (
      <Landing
        latest={existing[0]}
        resume={resume}
        settings={settings}
        showSettings={showSettings!}
        showGuide={showGuide!}
        problem={problem}
        active={active}
        choose={() => picker.current?.click()}
        drop={selectFiles}
        sample={openSample}
      >
        <h2>
          {stage === 'sample'
            ? 'Loading sample clip'
            : busy
              ? 'Analyzing recording'
              : report
                ? 'Recordings analyzed'
                : 'New session'}
        </h2>
        {results}
        {form}
      </Landing>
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
