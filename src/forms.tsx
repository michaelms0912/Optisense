import licenses from '../THIRD_PARTY_NOTICES.txt?raw'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { FileVideo, LockKeyhole, Pause, Play, Upload, X } from 'lucide-react'
import { defaults, fingerprint, recordingTypes } from './data'
import sampleClip from './sample.mp4?inline'
import { Head } from './charts'
import type { Session, Settings } from './types'
import { analyze } from './video'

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
  edit?: (session: Session, file: File) => void
  save: (s: Settings) => void
  finish: (s: Session, file?: File) => Promise<void>
  close: () => void
}

export function Setup({
  initial: settings,
  inline,
  existing,
  importing,
  editing,
  source,
  edit,
  save,
  finish,
  close,
}: Props) {
  const initial = editing ?? settings
  const [file, choose] = useState<File | undefined>(source)
  const [duplicate, setDuplicate] = useState<Session>()
  const [rerun, setRerun] = useState(false)
  const [changedDetector, setChangedDetector] = useState(false)
  const rescan = changedDetector || rerun
  const [saving, setSaving] = useState(false)
  const [filename, setFilename] = useState('')
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState(0)
  const [error, warn] = useState('')
  const [paused, pause] = useState(false)
  const task = useRef<ReturnType<typeof analyze> | null>(null)
  useEffect(() => () => task.current?.cancel(), [])
  function selectFile(next?: File) {
    if (!next) return
    choose(next)
    setDuplicate(undefined)
    warn('')
  }
  function needsScan(values: FormData) {
    return (
      !!editing && (values.get('color') !== editing.color || values.get('quality') !== editing.quality)
    )
  }
  async function submit(form: HTMLFormElement, demo = false) {
    const values = new FormData(form)
    const s: Settings = {
      dpi: Number(values.get('dpi')),
      sensitivity: Number(values.get('sensitivity')),
      width: Number(values.get('width')),
      height: Number(values.get('height')),
      polling: Number(values.get('polling')),
      color: values.get('color') as Settings['color'],
      mode: values.get('mode') as Settings['mode'],
      quality: values.get('quality') as Settings['quality'],
    }
    warn('')
    if (!demo && s.width < s.height) return warn('Use a landscape resolution.')
    if (!importing) {
      save(s)
      close()
      return
    }
    const reviewOnly = !demo && values.has('reviewOnly')
    if (editing && !rerun && !needsScan(values)) {
      setSaving(true)
      try {
        await finish({ ...editing, ...s, reviewOnly })
        close()
      } catch (e) {
        warn(e instanceof Error ? e.message : 'Could not save changes.')
      } finally {
        setSaving(false)
      }
      return
    }
    let recording = file
    if (demo) {
      const bytes = Uint8Array.from(atob(sampleClip.split(',')[1]), (char) => char.charCodeAt(0))
      recording = new File([bytes], 'Practice sample.mp4', { type: 'video/mp4' })
      Object.assign(s, defaults, {
        quality: 'balanced',
        mode: 'Practice range',
        width: 960,
        height: 540,
      })
    }
    if (!recording)
      return warn(
        editing
          ? 'Choose the original recording to run analysis again.'
          : 'Choose a finished recording first.',
      )
    setFilename(recording.name)
    setBusy(true)
    setProgress(0)
    pause(false)
    try {
      const id = await fingerprint(recording)
      if (editing && id !== editing.id) return warn('That file does not match this session.')
      const match = existing.find((r) => r.id === id)
      if (match && !editing) {
        setDuplicate(match)
        return warn(
          'This recording is in History. Edit the existing session to correct settings or run analysis again.',
        )
      }
      const job = (task.current = analyze(recording, s, setProgress))
      const analysis = await job.result
      task.current = null
      if (!analysis.events.length)
        return warn(
          editing
            ? 'No flicks found. Check the enemy outline color. Your previous analysis is unchanged.'
            : 'No flicks found. Check the enemy outline color, try Balanced mode or use an uncut range clip with clearly visible targets. No session saved.',
        )
      await finish(
        {
          ...s,
          ...analysis,
          id,
          date: editing?.date ?? Date.now(),
          name: editing?.name ?? recording.name,
          demo,
          reviewOnly,
        },
        recording,
      )
      if (!demo && !reviewOnly && !editing) save(s)
      close()
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return
      warn(e instanceof Error ? e.message : 'This recording could not be analyzed.')
    } finally {
      setBusy(false)
      task.current = null
    }
  }
  const title = editing ? 'Edit session' : importing ? 'Analyze recording' : 'Settings'
  const submitLabel = editing
    ? rescan
      ? 'Reanalyze recording'
      : 'Save changes'
    : importing
      ? 'Start analysis'
      : 'Save settings'
  const form = (
    <form
      onChange={(e) => {
        if (!editing) return
        setChangedDetector(needsScan(new FormData(e.currentTarget)))
        warn('')
      }}
      onSubmit={(e) => {
        e.preventDefault()
        void submit(e.currentTarget)
      }}
    >
      <div hidden={busy}>
        {editing && <p className="editing">{editing.name} · Changes apply to this session only.</p>}
        {importing && (!editing || rescan) && (
          <label
            className="drop"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault()
              selectFile(e.dataTransfer.files[0])
            }}
          >
            {file ? <FileVideo /> : <Upload />}
            <b>
              {file?.name ??
                (editing ? 'Choose the original recording' : 'Choose a video or drop it here')}
            </b>
            {!editing && (
              <small>
                {file ? 'Choose a different recording' : 'MP4, WebM, MOV or MKV · H.264 MP4 recommended'}
              </small>
            )}
            <input
              aria-label="Recording"
              className="hidden"
              type="file"
              accept={recordingTypes}
              onChange={(e) => {
                selectFile(e.target.files?.[0])
                e.target.value = ''
              }}
            />
          </label>
        )}
        {!importing && (
          <p>Set defaults for future recordings. Existing sessions keep their original settings.</p>
        )}
        {/* Refresh defaults after Settings saves without losing the selected video. */}
        <div className="fields" key={editing?.id ?? JSON.stringify(settings)}>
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
            <select name="color" defaultValue={initial.color}>
              <option value="red">Red</option>
              <option value="purple">Purple</option>
              <option value="yellow">Yellow</option>
            </select>
          </label>
          <label className="wide">
            Analysis quality
            <select name="quality" defaultValue={initial.quality}>
              <option value="eco">Eco · Up to 20 fps, lower CPU use</option>
              <option value="balanced">Balanced · Up to 30 fps</option>
              <option value="full">Full · Every frame, higher CPU use</option>
            </select>
          </label>
        </div>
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
                disabled={changedDetector}
                onChange={(e) => setRerun(e.target.checked)}
              />
              Run analysis again
            </label>
            <p className="editing">
              {rescan
                ? 'A successful scan replaces flicks and clears exclusions. If you cancel or the scan fails, the saved results stay unchanged.'
                : 'Your flicks and exclusions stay saved. Changing the outline color or analysis quality requires another scan.'}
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
          <button className="btn primary wide" type="submit" disabled={saving}>
            {saving ? 'Saving…' : submitLabel}
          </button>
        )}
      </div>
      {busy && (
        <div className="busy">
          <p>{filename}</p>
          <div className="cardtitle">
            {paused ? 'Paused' : 'Scanning for flicks…'}
            <b>{Math.floor(progress * 100)}%</b>
          </div>
          <progress max={1} value={progress} />
          <p>Pause before you start another match. Eco pauses when you minimize the window.</p>
          <div className="actions">
            <button type="button" className="btn" onClick={() => task.current?.cancel()}>
              Cancel
            </button>
            <button
              type="button"
              className="btn primary"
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
          onClick={(e) => submit(e.currentTarget.form!, true)}
        >
          <Play size={14} />
          Try a sample recording
        </button>
      )}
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
          <h2>{busy ? 'Analyzing recording' : 'New session'}</h2>
          {form}
        </section>
      </div>
    )
  return (
    <Modal title={busy ? 'Analyzing recording' : title} close={busy || saving ? undefined : close}>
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
          Motion, scenery, cuts or missing outlines can fool the detector. It cannot see clicks, confirm
          hits or separate enemy motion from mouse input. A late decline in score and control can suggest
          fatigue.
        </p>
        <h3>Comparing settings</h3>
        <p>
          Use Edit in History to correct a session without reimporting it. Changing the outline color or
          analysis quality requires the original video. A new scan replaces the previous detections and
          clears exclusions. You can exclude and restore saved flicks in Replays even without the video.
        </p>
        <p>
          The optimizer groups sessions with matching setups. Scores weight accuracy at 50%, control at
          20%, speed at 15% and timing consistency at 15%. Compare repeated drills and take breaks.
          Suggestions never change your game settings.
        </p>
        <h3>Privacy and compatibility</h3>
        <p>
          The app stores settings, filenames and derived metrics locally. Reselect the source file to
          replay after restarting. History lets you delete individual sessions. Optisense does not
          connect to your game or provide live assistance. Riot approval and Vanguard compatibility are
          unverified.
        </p>
        <details className="licenses">
          <summary>Third-party notices</summary>
          <pre>{licenses}</pre>
        </details>
      </div>
    </Modal>
  )
}
