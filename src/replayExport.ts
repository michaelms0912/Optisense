import { labels, preciseClock } from './data'
import { replayFrame, replayWindow } from './replayStudio'
import type { AimEvent, Session } from './types'

const fps = 30
const speed = 0.5
export const canExportReplay = () =>
  typeof VideoDecoder !== 'undefined' && typeof VideoEncoder !== 'undefined'

function annotate(ctx: CanvasRenderingContext2D, event: AimEvent, time: number, accent: string) {
  const { width, height } = ctx.canvas
  const { head, path } = replayFrame(event, time)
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
  const label = [labels[event.outcome], preciseClock(time), '0.5×'].join('  ·  ')
  const font = Math.max(12, Math.round(width / 70))
  ctx.font = '500 ' + font + 'px monospace'
  ctx.fillStyle = '#0c1119e6'
  ctx.fillRect(12, 12, ctx.measureText(label).width + 24, font + 18)
  ctx.fillStyle = '#fff'
  ctx.fillText(label, 24, 20 + font)
  ctx.restore()
}

/**
 * Give every output frame an explicit time. Slow decoders and seeks between
 * highlights can delay the download without shortening the resulting clip.
 */
export async function exportReplay(
  file: File,
  session: Session,
  events: AimEvent[],
  signal: AbortSignal,
  progress: (percent: number) => void,
) {
  signal.throwIfAborted()
  if (!canExportReplay() || !events.length) throw new Error('Video export is unavailable.')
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
  const input = new Input({ source: new BlobSource(file), formats: [MP4, QTFF, WEBM, MATROSKA] })
  const output = new Output({ format: new WebMOutputFormat(), target: new BufferTarget() })
  const dispose = () => input.dispose()
  signal.addEventListener('abort', dispose)
  try {
    const track = await input.getPrimaryVideoTrack()
    if (!track || !(await track.canDecode())) throw new Error('Could not read the recording for export.')
    const width = await track.getDisplayWidth()
    const height = await track.getDisplayHeight()
    const scale = Math.min(1, 1280 / width, 720 / height)
    canvas.width = Math.round((width * scale) / 2) * 2
    canvas.height = Math.round((height * scale) / 2) * 2
    if (!(await canEncodeVideo('vp8', { width: canvas.width, height: canvas.height, frameRate: fps }))) {
      throw new Error('This browser cannot encode the clip. Try Chrome or Edge.')
    }
    const first = await track.getFirstTimestamp()
    let origin = session.timeOrigin ?? Math.max(0, await input.getFirstTimestamp())
    // For trimmed MP4s the analyzer may have skipped a partial frame before
    // zero. Its saved duration starts at the first whole frame.
    if (first < 0 && [QTFF, MP4].includes(await input.getFormat())) {
      const end = (await track.getDurationFromMetadata()) ?? (await track.computeDuration())
      origin = Math.max(origin, end - session.duration)
    }
    const sink = new VideoSampleSink(track)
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
    const cuts = events.map((event) => {
      const { start, end } = replayWindow(event, session.duration)
      const frames = Math.max(1, Math.round(((end - start) * fps) / speed))
      return { event, start, frames }
    })
    const total = cuts.reduce((sum, cut) => sum + cut.frames, 0)
    let written = 0
    for (const { event, start, frames } of cuts) {
      // The small tolerance covers rounding of timestamps to microseconds.
      const times = Array.from(
        { length: frames },
        (_, i) => Math.max(first, origin + start + (i * speed) / fps) + 1e-6,
      )
      for await (const sample of sink.samplesAtTimestamps(times)) {
        if (!sample) throw new Error('A frame is missing from the recording.')
        try {
          signal.throwIfAborted()
          sample.draw(ctx, 0, 0, canvas.width, canvas.height)
          annotate(ctx, event, sample.timestamp - origin, accent)
        } finally {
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
