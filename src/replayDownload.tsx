import { useEffect, useRef, useState } from 'react'
import { canExportReplay, exportReplay } from './replayExport'
import type { Bookmark } from './replayStudio'
import type { AimEvent, Session } from './types'

export function ReplayDownload({
  file,
  session,
  event,
  bookmarks,
  pause,
}: {
  file: File
  session: Session
  event: AimEvent
  bookmarks: Bookmark[]
  pause: () => void
}) {
  const [percent, progress] = useState<number>()
  const [error, fail] = useState('')
  const [message, inform] = useState('')
  const active = useRef<AbortController | null>(null)
  useEffect(() => () => active.current?.abort(), [file])

  async function save(reel: boolean) {
    if (active.current) return
    pause()
    const job = new AbortController()
    active.current = job
    inform('')
    fail('')
    progress(0)
    try {
      const cuts = reel ? bookmarks.map((pick) => pick.event) : [event]
      const blob = await exportReplay(file, session, cuts, job.signal, progress)
      job.signal.throwIfAborted()
      const link = document.createElement('a')
      const url = URL.createObjectURL(blob)
      window.setTimeout(() => URL.revokeObjectURL(url), 30000)
      link.download = 'Optisense-' + (reel ? 'highlights' : 'flick-' + event.time.toFixed(3)) + '.webm'
      link.href = url
      link.click()
      inform('Download started.')
    } catch (e) {
      if (job.signal.aborted) inform('Export canceled.')
      else fail(e instanceof Error ? e.message : 'Could not export this video.')
    } finally {
      active.current = null
      progress(undefined)
    }
  }

  if (!canExportReplay())
    return <p className="replayHelp">Use Chrome or Edge to export annotated WebM clips.</p>
  return (
    <div className="replayDownload">
      {percent === undefined ? (
        <>
          <button className="smallBtn" onClick={() => save(false)}>
            Download clip
          </button>
          {bookmarks.length > 1 && (
            <button className="smallBtn" onClick={() => save(true)}>
              Download reel
            </button>
          )}
          <small>Silent WebM · 0.5× · with markers and aim trail</small>
        </>
      ) : (
        <>
          <progress aria-label="Video export" max={100} value={percent} />
          <small>Rendering {percent}% · keep this tab open</small>
          <button className="smallBtn" onClick={() => active.current?.abort()}>
            Cancel export
          </button>
        </>
      )}
      {message && <small role="status">{message}</small>}
      {error && <p role="alert">{error}</p>}
    </div>
  )
}
