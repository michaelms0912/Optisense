import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { ChevronLeft, ChevronRight, SquareDashed, X } from 'lucide-react'
import { MAX_AREAS } from './backup'
import { bufferEstimate } from './workload'
import { clock, preciseClock } from './data'
import { thumbnails } from './thumbnails'
import type { Area, Color, Settings } from './types'
import { sampleFrames, type PreviewFrame, type PreviewResult } from './video'
import { Outlines } from './vision'
import { qualityCheck } from './context'
import { recordingQuality, reliableOutline } from './recordingQuality'
import './preview.css'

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

function RecordingCheck({
  frames,
  color,
  level,
  duration,
  gpu,
  heads,
  choose,
}: {
  frames: PreviewFrame[]
  color: Color
  level: Settings['quality']
  duration: number
  gpu: boolean
  heads: readonly (readonly { radius: number }[])[]
  choose: (frame: PreviewFrame) => void
}) {
  const q = useMemo(() => recordingQuality(frames), [frames])
  const { sourceWidth, sourceHeight, height } = frames[0]
  const rate = level === 'full' ? q.fps : Math.min(q.fps ?? Infinity, level === 'eco' ? 20 : 30)
  const radii = heads.map((list) => Math.max(0, ...list.map((h) => h.radius)))
  const largest = Math.max(...radii)
  const visible = radii.filter(Boolean).length
  const conflict = q.crosshair?.includes(color)
  const pace = !q.fps || q.fps < 30 || q.irregular
  const advice = conflict
    ? 'Check crosshair color'
    : !visible
      ? 'Check enemy visibility'
      : pace
        ? 'Check frame timing'
        : q.detail !== 'sharp'
          ? 'Check image detail'
          : !q.hud
            ? 'Check ammo display'
            : 'View details'
  return (
    <details className="recordingCheck">
      <summary>
        Recording check <span>{advice}</span>
      </summary>
      <dl>
        <dt>Enemy visibility</dt>
        <dd>
          {visible ? (
            <>
              {visible} of {frames.length} samples have a possible {color} head.
              {largest < 2
                ? ' Even the largest ring spans under four pixels at scan size. Look for a closer fight.'
                : ''}{' '}
              <button
                type="button"
                className="link"
                onClick={() => choose(frames[radii.indexOf(largest)])}
              >
                Show largest candidate
              </button>
            </>
          ) : (
            'No candidates in the sample. Short appearances can fall between frames.'
          )}
        </dd>
        <dt>Frame timing</dt>
        <dd>
          {q.fps ? (
            <>
              About {q.fps} fps.
              {q.irregular
                ? ' Frame lengths vary from ' +
                  q.shortest.toFixed(1) +
                  ' to ' +
                  q.longest!.toFixed(1) +
                  ' ms. Use the original recording for timing checks.'
                : q.measured >= 4
                  ? ' Sampled frame lengths look consistent.'
                  : ' Too few samples to check consistency.'}
              {q.fps < 30 && ' Record at 30 fps or higher to capture short flicks.'}
            </>
          ) : (
            'No frame durations available. Check the frame rate in your recorder.'
          )}
        </dd>
        <dt>Image detail</dt>
        <dd>
          {q.detail === 'sharp'
            ? 'Distinct edges in the sampled scenes.'
            : q.detail === 'soft'
              ? 'Soft edges suggest blur or compression. Try the original clip and turn off motion blur when recording.'
              : 'Too few edges to judge blur. Check a frame with a visible enemy.'}
        </dd>
        <dt>Crosshair</dt>
        <dd>
          {conflict
            ? 'A fixed ' +
              color +
              ' mark near the center matches your outline setting. Check the rings closely or use a contrasting crosshair next time.'
            : q.crosshair
              ? 'A distinct mark stays near the center. Check that the recording is centered on your crosshair.'
              : 'Could not verify a steady center mark. Optisense uses screen center, so check for cropping or an off-center recording.'}
        </dd>
        <dt>Ammo display</dt>
        <dd>
          {q.hud === undefined
            ? 'Automatic shot timing expects a standard 16:9 HUD. Mark shots by hand in Duels.'
            : q.hud
              ? 'The counter area has visible contrast in ' +
                q.hud +
                ' of ' +
                frames.length +
                ' samples. Only a readable ammo drop can suggest a shot.'
              : 'No clear ammo counter in these samples. Keep the HUD visible for shot timing, or mark shots in Duels.'}
        </dd>
        {sourceWidth && sourceHeight && (
          <>
            <dt>Scan estimate</dt>
            <dd>
              {rate
                ? (q.fps ? 'About ' : 'Up to ') +
                  Math.max(1, Math.round(rate * duration)).toLocaleString() +
                  ' frames'
                : 'Every frame'}{' '}
              before downtime filtering. About {bufferEstimate(sourceWidth, sourceHeight, height, gpu)}{' '}
              MiB for frame buffers.
            </dd>
          </>
        )}
      </dl>
    </details>
  )
}

/** Show what the detector sees before a full scan, and let the player mask overlays. */
export function Preview({
  level,
  gpu,
  file,
  color,
  setColor,
  checkOutline,
  previousColor,
  areas,
  setAreas,
  initialTime,
}: {
  level: Settings['quality']
  gpu: boolean
  file: File
  color: Color
  setColor: (color: Color) => void
  checkOutline?: (result: { file: File; color?: Color }) => void
  previousColor?: Color
  areas: Area[]
  setAreas: (areas: Area[]) => void
  initialTime?: number
}) {
  const framePanel = useRef<HTMLDivElement>(null)
  const [preview, setSamples] = useState<PreviewResult & { file: File }>()
  const samples = preview?.file === file ? preview : undefined
  const frames = samples?.frames
  const [failure, setError] = useState<{ file: File; message: string }>()
  const error = failure?.file === file ? failure.message : undefined
  const [picked, pick] = useState<PreviewFrame>()
  const [requested, seek] = useState<number>()
  const [seekError, setSeekError] = useState('')
  const [draft, setDraft] = useState<Area>()
  const origin = useRef<{ x: number; y: number; pointer: number } | null>(null)
  useEffect(() => {
    origin.current = null
    setDraft(undefined)
    setSamples(undefined)
    setError(undefined)
    setSeekError('')
    pick(undefined)
    seek(initialTime)
    const job = sampleFrames(file)
    let current = true
    // A decoder can stall before returning a frame. Keep manual analysis
    // available even if that happens.
    const timeout = window.setTimeout(() => job.cancel(), 25000)
    job.result
      .then(
        (next) => current && setSamples({ ...next, file }),
        (e) =>
          current &&
          setError({
            file,
            message:
              e instanceof Error && e.name !== 'AbortError'
                ? e.message
                : 'Preview timed out. Check the outline color in your game settings.',
          }),
      )
      .finally(() => window.clearTimeout(timeout))
    return () => {
      current = false
      window.clearTimeout(timeout)
      job.cancel()
    }
  }, [file])
  // Dragging the slider should not start a decoder for every pointer move.
  useEffect(() => {
    if (requested === undefined || !samples) return
    let job: ReturnType<typeof sampleFrames> | undefined
    let active = true
    const delay = window.setTimeout(() => {
      job = sampleFrames(file, requested)
      job.result.then(
        ({ frames }) => {
          if (!active) return
          pick(frames[0])
          seek(undefined)
        },
        () => {
          if (!active) return
          setSeekError('Could not read that frame. Try a nearby time.')
          seek(undefined)
        },
      )
    }, 120)
    return () => {
      active = false
      window.clearTimeout(delay)
      job?.cancel()
    }
  }, [file, samples, requested])
  // Calibrate in time order. Reuse the rings when the player accepts a
  // suggestion or switches colors. A mask change invalidates all colors.
  const detect = useMemo(() => {
    const cache = new Map<Color, ReturnType<Outlines['detect']>[]>()
    return (c: Color) => {
      const cached = cache.get(c)
      if (cached) return cached
      const outlines = new Outlines(areas)
      const heads = (frames ?? []).map((f) => outlines.detect(f.time, f.pixels, f.width, f.height, c))
      cache.set(c, heads)
      return heads
    }
  }, [frames, areas])
  const { heads, hits, alternative } = useMemo(() => {
    const count = (heads: ReturnType<typeof detect>) => heads.filter((list) => list.length).length
    const heads = detect(color)
    const hits = count(heads)
    // A single stray red prop or impact flash can appear in a yellow clip.
    // Only skip the other passes when the chosen color has repeated support.
    if (!frames || hits >= 4) return { heads, hits }
    const [best, other] = palette
      .filter((c) => c !== color)
      .map((color) => ({ color, hits: count(detect(color)) }))
      .sort((a, b) => b.hits - a.hits)
    const rival = Math.max(hits, other.hits)
    const alternative =
      best.hits >= 2 && best.hits > rival
        ? { ...best, reliable: reliableOutline(detect(best.color), rival) }
        : undefined
    return { heads, hits, alternative }
  }, [frames, detect, color])
  useEffect(() => {
    if (!checkOutline || (!samples && !error)) return
    checkOutline({ file, color: alternative?.reliable ? alternative.color : undefined })
  }, [file, checkOutline, samples, error, alternative])
  const selected = useMemo(() => {
    if (!picked) return
    // Use the same calibrated rings as the thumbnail and recording check.
    const index = frames?.findIndex((frame) => frame.time === picked.time) ?? -1
    if (index >= 0) return { frame: picked, heads: heads[index] }
    const { time, pixels, width, height } = picked
    return { frame: picked, heads: new Outlines(areas).detect(time, pixels, width, height, color) }
  }, [picked, color, areas, frames, heads])
  const quality = useMemo(() => qualityCheck(frames ?? []), [frames])
  const ranked = useMemo(
    () => thumbnails((frames ?? []).map((frame, i) => ({ frame, heads: heads[i] }))),
    [frames, heads],
  )

  if (error)
    return (
      <p className="previewNote warn" role="status">
        No preview available. {error} Check the clip in a video player or export a fresh H.264 MP4.
      </p>
    )
  if (!frames?.length || !samples)
    return (
      <p className="previewNote" role="status">
        {checkOutline ? 'Checking enemy outline colors…' : 'Checking a few frames…'}
      </p>
    )

  const better = !selected?.heads.length && alternative
  const shown = selected ?? ranked.find((r) => r.heads.length) ?? ranked[0]
  const time = requested ?? shown.frame.time
  const next = shown.frame.time + 1 / (shown.frame.sourceFps || 30)
  const jump = (target: number) => {
    setSeekError('')
    // Reuse an already decoded sample when stepping back to it.
    const time = Math.min(samples.duration, Math.max(0, target))
    const frame = frames.find((f) => f.sourceFps && f.time <= time && time < f.time + 1 / f.sourceFps)
    if (frame) pick(frame)
    seek(frame ? undefined : time)
  }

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
  // A new mask can change the highest-ranked thumbnail. Keep the frame still
  // so the player can compare the rings before and after marking an overlay.
  const mask = (next: Area[]) => {
    pick(shown.frame)
    setAreas(next)
  }
  const replace = (index: number, change: Partial<Area>) =>
    mask(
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
          {clock(samples.duration)}
          {quality.source && ' · ' + quality.source}
          {quality.warning && ' · ' + quality.warning}
        </p>
      )}
      {level === 'eco' ? (
        <p className="previewNote">
          Eco checks up to 20 frames per second. Allow about the length of this clip or longer.
        </p>
      ) : samples.duration >= 300 ? (
        <p className="previewNote">
          For a long recording, choose Eco to reduce CPU use or pause the scan before playing.
        </p>
      ) : null}
      <p className={'previewNote' + (hits || shown.heads.length ? '' : ' warn')} role="status">
        {hits
          ? `Found ${color} outlines in ${hits} of ${frames.length} frames. Check that the rings sit on heads.`
          : shown.heads.length
            ? `Found ${color} outlines in this frame. The automatic sample missed them.`
            : `No ${color} outlines in ${frames.length} sampled frames.`}
        {previousColor && (
          <>
            {' '}
            Selected {color} automatically.{' '}
            <button type="button" className="link" onClick={() => setColor(previousColor)}>
              Use {previousColor}
            </button>
          </>
        )}
        {better && !previousColor ? (
          <>
            {' '}
            Found {better.color} in {better.hits} frames.{' '}
            <button type="button" className="link" onClick={() => setColor(better.color)}>
              Use {better.color}
            </button>
          </>
        ) : (
          !hits && !shown.heads.length && ' Scrub to a visible enemy to check the color.'
        )}
      </p>
      <div
        ref={framePanel}
        className="previewFrame"
        style={{ aspectRatio: shown.frame.width / shown.frame.height }}
        onPointerDown={(e) => {
          if (
            !e.isPrimary ||
            e.button !== 0 ||
            origin.current ||
            areas.length >= MAX_AREAS ||
            (e.target as Element).closest('.area')
          )
            return
          e.currentTarget.setPointerCapture(e.pointerId)
          origin.current = { ...point(e), pointer: e.pointerId }
        }}
        onPointerMove={(e) => {
          if (origin.current?.pointer === e.pointerId) setDraft(between(origin.current, point(e)))
        }}
        onPointerUp={(e) => {
          if (origin.current?.pointer !== e.pointerId) return
          const area = between(origin.current, point(e))
          origin.current = null
          setDraft(undefined)
          if (area.width > 0.015 && area.height > 0.015) mask([...areas, area])
        }}
        onLostPointerCapture={(e) => {
          if (origin.current?.pointer !== e.pointerId) return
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
                mask(areas.filter((_, k) => k !== i))
              }
            }}
          >
            <button
              type="button"
              aria-label={`Remove ignored area ${i + 1}`}
              onClick={() => mask(areas.filter((_, k) => k !== i))}
            >
              <X size={13} />
            </button>
          </div>
        ))}
        {draft && <div className="area draft" style={style(draft)} />}
      </div>
      <div className="previewSeek">
        <button
          type="button"
          aria-label="Previous preview frame"
          disabled={requested !== undefined || time <= 0}
          onClick={() => jump(time - 0.001)}
        >
          <ChevronLeft size={16} />
        </button>
        <button
          type="button"
          aria-label="Next preview frame"
          disabled={requested !== undefined || next >= samples.duration - 0.000001}
          onClick={() => jump(next + 0.000001)}
        >
          <ChevronRight size={16} />
        </button>
        <input
          type="range"
          aria-label="Check outline at time"
          aria-valuetext={preciseClock(time)}
          min={0}
          max={samples.duration}
          step="0.001"
          value={time}
          onKeyDown={(e) => {
            // A one-millisecond slider step stays inside the displayed frame.
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
            e.preventDefault()
            if (requested === undefined) jump(e.key === 'ArrowLeft' ? time - 0.001 : next + 0.000001)
          }}
          onChange={(e) => {
            e.stopPropagation()
            jump(e.currentTarget.valueAsNumber)
          }}
        />
        <span>{preciseClock(time)}</span>
      </div>
      <div className="previewReadout" role="status">
        {requested !== undefined
          ? 'Reading frame…'
          : seekError ||
            (shown.heads.length
              ? `${shown.heads.length} possible ${color} ${shown.heads.length === 1 ? 'head' : 'heads'} in this frame`
              : `No ${color} head detected here. Check the color${areas.length ? ' and ignored areas' : ''}.`)}
      </div>
      <div className="thumbs">
        {ranked.map(({ frame, heads }) => (
          <button
            type="button"
            key={frame.time}
            aria-pressed={frame.time === shown.frame.time}
            aria-label={`Frame at ${preciseClock(frame.time)}, ${heads.length} detected`}
            onClick={() => {
              seek(undefined)
              setSeekError('')
              pick(frame)
            }}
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
          onClick={() => mask([...areas, { x: 0.02, y: 0.65, width: 0.2, height: 0.3 }])}
        >
          <SquareDashed size={14} /> Add area
        </button>
      </div>
      <RecordingCheck
        frames={frames}
        color={color}
        heads={heads}
        level={level}
        duration={samples.duration}
        gpu={gpu}
        choose={(frame) => {
          seek(undefined)
          setSeekError('')
          pick(frame)
          framePanel.current?.scrollIntoView({ block: 'center' })
        }}
      />
    </section>
  )
}
