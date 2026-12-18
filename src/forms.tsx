import licenses from '../THIRD_PARTY_NOTICES.txt?raw'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { FileVideo, LockKeyhole, Pause, Play, Upload, X } from 'lucide-react'
import { fingerprint } from './data'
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
  importing: boolean
  save: (s: Settings) => void
  finish: (s: Session, file: File) => Promise<void>
  close: () => void
}

export function Setup({ initial, existing, importing, save, finish, close }: Props) {
  const [file, choose] = useState<File>()
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState(0)
  const [error, warn] = useState('')
  const [paused, pause] = useState(false)
  const task = useRef<ReturnType<typeof analyze> | null>(null)
  useEffect(() => () => task.current?.cancel(), [])
  async function submit(form: HTMLFormElement) {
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
    if (s.width < s.height) return warn('Use a landscape resolution.')
    if (!importing) {
      save(s)
      close()
      return
    }
    if (!file) return warn('Choose a finished recording first.')
    setBusy(true)
    setProgress(0)
    pause(false)
    try {
      const id = await fingerprint(file)
      if (existing.some((r) => r.id === id))
        return warn(
          'Recording already analyzed. Open it from History or delete that analysis before trying again.',
        )
      const job = (task.current = analyze(file, s, setProgress))
      const analysis = await job.result
      task.current = null
      if (!analysis.events.length)
        return warn(
          'No flicks found. Check the enemy outline color, try Balanced mode or use an uncut range clip with clearly visible targets. No session saved.',
        )
      await finish({ ...s, ...analysis, id, date: Date.now(), name: file.name }, file)
      save(s)
      close()
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return
      warn(e instanceof Error ? e.message : 'This recording could not be analyzed.')
    } finally {
      setBusy(false)
      task.current = null
    }
  }
  return (
    <Modal
      title={busy ? 'Analyzing recording' : importing ? 'Analyze recording' : 'Settings'}
      close={busy ? undefined : close}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void submit(e.currentTarget)
        }}
      >
        <div hidden={busy}>
          {importing ? (
            <label
              className="drop"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault()
                choose(e.dataTransfer.files[0])
                warn('')
              }}
            >
              {file ? <FileVideo /> : <Upload />}
              <b>{file?.name ?? 'Choose a video or drop it here'}</b>
              <small>
                {file ? 'Choose a different recording' : 'MP4, WebM, MOV or MKV · H.264 MP4 recommended'}
              </small>
              <input
                aria-label="Recording"
                className="hidden"
                type="file"
                accept="video/*,.mp4,.mkv,.webm,.mov"
                onChange={(e) => {
                  choose(e.target.files?.[0])
                  warn('')
                }}
              />
            </label>
          ) : (
            <p>Set defaults for future recordings. Existing sessions keep their original settings.</p>
          )}
          <div className="fields">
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
                <option value="eco">Eco • Lower CPU usage, up to 20 fps</option>
                <option value="balanced">Balanced • Up to 30 fps</option>
                <option value="full">Full • Every frame, higher CPU usage</option>
              </select>
            </label>
          </div>
          <p className="info">
            <LockKeyhole size={16} /> Analyze after playing. All video processing stays on this device.
          </p>
          {error && <p role="alert">{error}</p>}
          <button className="btn primary wide" type="submit">
            {importing ? 'Start analysis' : 'Save settings'}
          </button>
        </div>
        {busy && (
          <div className="busy">
            <p>{file?.name}</p>
            <div className="cardtitle">
              {paused ? 'Paused' : 'Scanning for flicks…'}
              <b>{Math.floor(progress * 100)}%</b>
            </div>
            <progress max={1} value={progress} />
            <p>Eco pauses when minimized. Pause or cancel before playing again.</p>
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
      </form>
    </Modal>
  )
}

export function Guide({ close }: { close: () => void }) {
  return (
    <Modal close={close} title="How to use Optisense">
      <div className="guide">
        <h3>1. Record a session</h3>
        <p>
          Use a screen recorder of your choice. Capture the full game window in landscape with a centered
          crosshair, clear enemy outlines and no added borders. Start with a practice range drill against
          stationary targets.
        </p>
        <h3>2. Analyze after playing</h3>
        <p>
          Choose Analyze recording and enter your actual settings. Eco pauses when minimized and samples
          up to 20 frames per second. Try Full for fast flicks. Video decoding can still use CPU and GPU
          resources.
        </p>
        <h3>3. Check the estimates</h3>
        <p>
          A flick ends at the first stop or reversal near an outlined target. Accurate means landing near
          its estimated head center. Overflicks go past it and underflicks fall short. Review detected
          events before following any suggestion.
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
        <h3>4. Test one change</h3>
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
