import { preciseClock } from './data'
import { shotHead } from './duelLogic'
import { flickCut, type Cut } from './highlights'
import { replayFrame } from './replayStudio'
import type { AimEvent, Session } from './types'

const fps = 30
export const exportSpeeds = [0.25, 0.5, 1] as const
export type ExportSpeed = (typeof exportSpeeds)[number]

type SourceCut = Cut & { file: File }

export function frameCount(cut: Cut, speed: ExportSpeed) {
  // At normal speed a 1.05 s window is exactly 31.5 frames. Avoid rounding
  // identical cuts differently because their start times differ.
  return Math.max(1, Math.round(((cut.end - cut.start) * fps) / speed + 1e-7))
}

// A 30 fps sample grid can skip the shot itself, e.g. the first bullet
// 0.55 s into a 1× cut recorded at 60 fps. Snap the nearest source sample
// to each marked time while keeping the output clock and duration fixed.
export function frameTimes(cut: Cut, speed: ExportSpeed) {
  const step = speed / fps
  const times = Array.from({ length: frameCount(cut, speed) }, (_, i) => cut.start + i * step)
  function pin(time: number) {
    if (time < cut.start || time >= cut.end) return
    const slot = Math.min(times.length - 1, Math.round((time - cut.start) / step))
    times[slot] = time
  }
  for (const shot of cut.shots ?? []) pin(shot.time)
  // Prioritize the focus if it shares the last slot of a truncated cut.
  pin(cut.time)
  return times
}
export const canExportReplay = () =>
  typeof VideoDecoder !== 'undefined' && typeof VideoEncoder !== 'undefined'

function annotate(
  ctx: CanvasRenderingContext2D,
  cut: Cut,
  time: number,
  duration: number,
  accent: string,
  width: number,
  height: number,
  speed: ExportSpeed,
) {
  const { event, shots } = cut
  const frame = replayFrame(event, time)
  // A hand mark belongs only to the video frame that contained that shot.
  // Never carry the original head across a transfer or a marked result.
  const mark = shots?.find(
    (s) =>
      s.head && s.time >= time - 0.000001 && s.time < time + Math.max(duration, 0.000002) - 0.000001,
  )?.head
  const head = mark ? { ...mark, interpolated: false } : shots ? shotHead(event, time) : frame.head
  const path = head && !mark ? frame.path : []
  ctx.save()
  ctx.lineJoin = ctx.lineCap = 'round'
  function stroke(color: string) {
    ctx.strokeStyle = '#101318'
    ctx.lineWidth = 4
    ctx.stroke()
    ctx.strokeStyle = color
    ctx.lineWidth = 2
    ctx.stroke()
  }
  if (path.length) {
    ctx.beginPath()
    for (const p of path) ctx.lineTo(p.x * width, p.y * height)
    stroke(accent)
  }
  if (head) {
    ctx.beginPath()
    if (head.interpolated) ctx.setLineDash([4, 4])
    ctx.arc(head.x * width, head.y * height, Math.max(5, head.radius * width), 0, Math.PI * 2)
    stroke('#b7ff43')
    ctx.setLineDash([])
  }
  ctx.beginPath()
  ctx.moveTo(width / 2 - 8, height / 2)
  ctx.lineTo(width / 2 + 8, height / 2)
  ctx.moveTo(width / 2, height / 2 - 8)
  ctx.lineTo(width / 2, height / 2 + 8)
  stroke('#fff')
  const label = [cut.label, preciseClock(Math.max(0, time)), speed + '×'].join('  ·  ')
  const font = Math.max(12, Math.round(width / 70))
  ctx.font = '500 ' + font + 'px monospace'
  ctx.fillStyle = '#0c1119e6'
  ctx.fillRect(12, 12, Math.min(width - 24, ctx.measureText(label).width + 24), font + 18)
  ctx.fillStyle = '#fff'
  ctx.fillText(label, 24, 20 + font, width - 48)
  if (shots) {
    const x = (t: number) =>
      16 + (width - 32) * Math.max(0, Math.min(1, (t - cut.start) / (cut.end - cut.start)))
    ctx.fillStyle = '#0c1119e6'
    ctx.fillRect(10, height - 30, width - 20, 22)
    ctx.fillStyle = accent
    ctx.fillRect(16, height - 21, x(time) - 16, 4)
    ctx.fillStyle = '#fff'
    for (const shot of shots)
      if (shot.time >= cut.start && shot.time <= cut.end)
        ctx.fillRect(x(shot.time) - 1, height - 26, 2, 14)
  }
  ctx.restore()
}

export function exportReplay(
  file: File,
  session: Session,
  events: AimEvent[],
  signal: AbortSignal,
  progress: (percent: number) => void,
) {
  return exportCompilation(
    events.map((event) => ({ ...flickCut(session, event), file })),
    0.5,
    signal,
    progress,
  )
}

/**
 * Give every output frame an explicit time. Slow decoders and seeks between
 * highlights can delay the download without shortening the resulting clip.
 */
export async function exportCompilation(
  cuts: SourceCut[],
  speed: ExportSpeed,
  signal: AbortSignal,
  progress: (percent: number) => void,
) {
  signal.throwIfAborted()
  if (!canExportReplay() || !cuts.length) throw new Error('Video export is unavailable.')
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d', { alpha: false })
  if (!ctx) throw new Error('Could not create an export canvas.')
  const accent = getComputedStyle(document.documentElement).getPropertyValue('--lime').trim()
  const {
    BlobSource,
    BufferTarget,
    canEncodeVideo,
    CanvasSource,
    Input,
    MATROSKA,
    MP4,
    Output,
    QTFF,
    VideoSampleSink,
    WEBM,
    WebMOutputFormat,
  } = await import('mediabunny')
  signal.throwIfAborted()
  const output = new Output({ format: new WebMOutputFormat(), target: new BufferTarget() })
  let active: InstanceType<typeof Input> | undefined
  const dispose = () => {
    active?.dispose()
    active = undefined
  }
  signal.addEventListener('abort', dispose)
  async function open({ file, session }: SourceCut) {
    dispose()
    signal.throwIfAborted()
    const input = new Input({ source: new BlobSource(file), formats: [MP4, QTFF, WEBM, MATROSKA] })
    active = input
    const track = await input.getPrimaryVideoTrack()
    if (!track || !(await track.canDecode())) throw new Error('Could not read the recording for export.')
    const width = await track.getDisplayWidth()
    const height = await track.getDisplayHeight()
    const first = await track.getFirstTimestamp()
    let origin = session.timeOrigin ?? Math.max(0, await input.getFirstTimestamp())
    // For trimmed MP4s the analyzer may have skipped a partial frame before
    // zero. Its saved duration starts at the first whole frame.
    if (first < 0 && [QTFF, MP4].includes(await input.getFormat())) {
      const end = (await track.getDurationFromMetadata()) ?? (await track.computeDuration())
      origin = Math.max(origin, end - session.duration)
    }
    return { file, session, width, height, first, origin, sink: new VideoSampleSink(track) }
  }
  try {
    let reader = await open(cuts[0])
    const scale = Math.min(1, 1280 / reader.width, 720 / reader.height)
    canvas.width = Math.round((reader.width * scale) / 2) * 2
    canvas.height = Math.round((reader.height * scale) / 2) * 2
    if (!(await canEncodeVideo('vp8', { width: canvas.width, height: canvas.height, frameRate: fps }))) {
      throw new Error('This browser cannot encode the clip. Try Chrome or Edge.')
    }
    signal.throwIfAborted()
    let encoded = 0
    const source = new CanvasSource(canvas, {
      codec: 'vp8',
      bitrate: 3_500_000,
      latencyMode: 'quality',
      onEncodedPacket: () => encoded++,
    })
    // Only the annotated frames are exported, never the original audio.
    output.addVideoTrack(source, { frameRate: fps })
    await output.start()
    const total = cuts.reduce((sum, cut) => sum + frameCount(cut, speed), 0)
    let written = 0
    for (const cut of cuts) {
      if (reader.file !== cut.file || reader.session !== cut.session) reader = await open(cut)
      const { origin, first, sink } = reader
      // Keep the encoder size fixed while fitting different capture aspect ratios.
      const fit = Math.min(canvas.width / reader.width, canvas.height / reader.height)
      const width = fit * reader.width,
        height = fit * reader.height
      signal.throwIfAborted()
      // The small tolerance covers rounding of timestamps to microseconds.
      const times = frameTimes(cut, speed).map((time) => Math.max(first, origin + time) + 1e-6)
      for await (const sample of sink.samplesAtTimestamps(times)) {
        if (!sample) throw new Error('A frame is missing from the recording.')
        try {
          signal.throwIfAborted()
          ctx.fillStyle = '#000'
          ctx.fillRect(0, 0, canvas.width, canvas.height)
          ctx.translate((canvas.width - width) / 2, (canvas.height - height) / 2)
          sample.draw(ctx, 0, 0, width, height)
          annotate(ctx, cut, sample.timestamp - origin, sample.duration, accent, width, height, speed)
        } finally {
          ctx.resetTransform()
          sample.close()
        }
        await source.add(written / fps, 1 / fps)
        signal.throwIfAborted()
        written++
        progress(Math.floor((100 * written) / total))
      }
    }
    await output.finalize()
    signal.throwIfAborted()
    if (!output.target.buffer?.byteLength || encoded !== total) {
      throw new Error('The video export was incomplete. Try exporting again.')
    }
    return new Blob([output.target.buffer], { type: 'video/webm' })
  } finally {
    signal.removeEventListener('abort', dispose)
    dispose()
    if (output.state === 'started') await output.cancel()
  }
}
