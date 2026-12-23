import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { SquareDashed, X } from 'lucide-react'
import { MAX_AREAS } from './backup'
import { clock } from './data'
import { thumbnails } from './thumbnails'
import type { Area, Color } from './types'
import { sampleFrames, type PreviewFrame } from './video'
import { Outlines } from './vision'
import { qualityCheck } from './context'

const palette: Color[] = ['red', 'purple', 'yellow']
const clamp = (n: number) => Math.min(1, Math.max(0, n))

function Frame({ frame }: { frame: PreviewFrame }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const image = new ImageData(frame.pixels, frame.width, frame.height)
    canvas.current!.getContext('2d')!.putImageData(image, 0, 0)
  }, [frame])
  return <canvas ref={canvas} width={frame.width} height={frame.height} />
}

/** Show what the detector sees before a full scan, and let the player mask overlays. */
export function Preview({
  file,
  color,
  setColor,
  areas,
  setAreas,
}: {
  file: File
  color: Color
  setColor: (color: Color) => void
  areas: Area[]
  setAreas: (areas: Area[]) => void
}) {
  const [frames, setFrames] = useState<PreviewFrame[]>()
  const [error, setError] = useState('')
  const [picked, pick] = useState<PreviewFrame>()
  const [draft, setDraft] = useState<Area>()
  const origin = useRef<{ x: number; y: number } | null>(null)
  useEffect(() => {
    setFrames(undefined)
    setError('')
    pick(undefined)
    const job = sampleFrames(file)
    let current = true
    job.result.then(
      (next) => current && setFrames(next),
      (e) => current && setError(e instanceof Error ? e.message : 'Could not read a preview.'),
    )
    return () => {
      current = false
      job.cancel()
    }
  }, [file])
  // Detection is cheap compared with decoding, so color and mask changes update at once.
  const found = useMemo(() => {
    const result = new Map(
      palette.map((c) => {
        const outlines = new Outlines(areas)
        return [
          c,
          (frames ?? []).map((f) => outlines.detect(0, f.pixels, f.width, f.height, c)),
        ] as const
      }),
    )
    return result
  }, [frames, areas])
  const quality = useMemo(() => qualityCheck(frames ?? []), [frames])

  if (error)
    return (
      <p className="previewNote" role="status">
        No preview available. {error}
      </p>
    )
  if (!frames)
    return (
      <p className="previewNote" role="status">
        Checking a few frames…
      </p>
    )

  const heads = found.get(color)!
  const count = (c: Color) => found.get(c)!.filter((list) => list.length).length
  const hits = count(color)
  const better = palette.find((c) => c !== color && hits === 0 && count(c) >= 2)
  const ranked = thumbnails(frames.map((frame, i) => ({ frame, heads: heads[i] })))
  const shown = ranked.find((r) => r.frame === picked) ?? ranked.find((r) => r.heads.length) ?? ranked[0]

  const point = (e: PointerEvent<HTMLElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    return { x: clamp((e.clientX - box.left) / box.width), y: clamp((e.clientY - box.top) / box.height) }
  }
  const between = (a: { x: number; y: number }, b: { x: number; y: number }): Area => ({
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y),
  })
  const replace = (index: number, change: Partial<Area>) =>
    setAreas(
      areas.map((area, i) => {
        if (i !== index) return area
        const next = { ...area, ...change }
        const width = Math.min(1, Math.max(0.02, next.width))
        const height = Math.min(1, Math.max(0.02, next.height))
        return {
          x: Math.min(1 - width, Math.max(0, next.x)),
          y: Math.min(1 - height, Math.max(0, next.y)),
          width,
          height,
        }
      }),
    )
  const style = (area: Area) => ({
    left: area.x * 100 + '%',
    top: area.y * 100 + '%',
    width: area.width * 100 + '%',
    height: area.height * 100 + '%',
  })
  return (
    <section className="preview" aria-label="Detection preview">
      {quality && (
        <p className={'previewNote' + (quality.warning ? ' warn' : '')}>
          Source · {quality.source}
          {quality.warning ? ' · ' + quality.warning : ''}
        </p>
      )}
      <p className={'previewNote' + (hits ? '' : ' warn')} role="status">
        {hits
          ? `Found ${color} outlines in ${hits} of ${frames.length} frames. Check that the rings sit on heads.`
          : `No ${color} outlines in ${frames.length} frames across this recording.`}
        {better ? (
          <>
            {' '}
            There are {better} ones in {count(better)}.{' '}
            <button type="button" className="link" onClick={() => setColor(better)}>
              Use {better}
            </button>
          </>
        ) : (
          !hits && ' Check the outline color, or continue if enemies rarely appear.'
        )}
      </p>
      <div
        className="previewFrame"
        style={{ aspectRatio: shown.frame.width / shown.frame.height }}
        onPointerDown={(e) => {
          if (e.button !== 0 || areas.length >= MAX_AREAS || (e.target as Element).closest('.area'))
            return
          e.currentTarget.setPointerCapture(e.pointerId)
          origin.current = point(e)
        }}
        onPointerMove={(e) => {
          if (origin.current) setDraft(between(origin.current, point(e)))
        }}
        onPointerUp={(e) => {
          if (!origin.current) return
          const area = between(origin.current, point(e))
          origin.current = null
          setDraft(undefined)
          if (area.width > 0.015 && area.height > 0.015) setAreas([...areas, area])
        }}
        onPointerCancel={() => {
          origin.current = null
          setDraft(undefined)
        }}
      >
        <Frame frame={shown.frame} />
        {shown.heads.map((head, i) => (
          <span
            key={i}
            className="found"
            style={{
              left: (0.5 + head.x / 640) * 100 + '%',
              top: (0.5 + (head.y * shown.frame.width) / 640 / shown.frame.height) * 100 + '%',
              width: (head.radius / 320) * 100 + '%',
            }}
          />
        ))}
        {areas.map((area, i) => (
          <div
            key={i}
            className="area"
            style={style(area)}
            tabIndex={0}
            role="group"
            aria-label={`Ignored area ${i + 1}. Arrow keys move it, Shift and arrow keys resize it, Delete removes it.`}
            onKeyDown={(e) => {
              const dx = e.key === 'ArrowLeft' ? -0.01 : e.key === 'ArrowRight' ? 0.01 : 0
              const dy = e.key === 'ArrowUp' ? -0.01 : e.key === 'ArrowDown' ? 0.01 : 0
              if (dx || dy) {
                e.preventDefault()
                replace(
                  i,
                  e.shiftKey
                    ? { width: area.width + dx, height: area.height + dy }
                    : { x: area.x + dx, y: area.y + dy },
                )
              } else if (e.key === 'Delete' || e.key === 'Backspace') {
                e.preventDefault()
                setAreas(areas.filter((_, k) => k !== i))
              }
            }}
          >
            <button
              type="button"
              aria-label={`Remove ignored area ${i + 1}`}
              onClick={() => setAreas(areas.filter((_, k) => k !== i))}
            >
              <X size={13} />
            </button>
          </div>
        ))}
        {draft && <div className="area draft" style={style(draft)} />}
      </div>
      <div className="thumbs">
        {ranked.map(({ frame, heads }) => (
          <button
            type="button"
            key={frame.time}
            aria-pressed={frame === shown.frame}
            aria-label={`Frame at ${clock(frame.time)}, ${heads.length} detected`}
            onClick={() => pick(frame)}
          >
            <Frame frame={frame} />
            {heads.length > 0 && <i />}
          </button>
        ))}
      </div>
      <div className="previewHelp">
        <span>
          {areas.length >= MAX_AREAS
            ? `You can ignore up to ${MAX_AREAS} areas.`
            : 'Drag over a facecam, weapon or overlay to ignore it.'}
        </span>
        <button
          type="button"
          className="link"
          disabled={areas.length >= MAX_AREAS}
          onClick={() => setAreas([...areas, { x: 0.02, y: 0.65, width: 0.2, height: 0.3 }])}
        >
          <SquareDashed size={14} /> Add area
        </button>
      </div>
    </section>
  )
}
