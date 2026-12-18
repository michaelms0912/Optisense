import { BlobSource, Input, MATROSKA, MP4, QTFF, WEBM, VideoSampleSink } from 'mediabunny'
import type { Command, Reply } from './video'
import { Analyzer } from './vision'

const send = (reply: Reply) => self.postMessage(reply)
const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
let paused: Promise<void> | undefined
let resume: (() => void) | undefined

self.onmessage = ({ data }: MessageEvent<Command>) => {
  if (data.type === 'pause' && !paused) {
    paused = new Promise<void>((resolve) => {
      resume = resolve
    })
  } else if (data.type === 'resume') {
    resume?.()
    paused = resume = undefined
  } else if (data.type === 'start') {
    decode(data).then(
      (analysis) => send({ type: 'complete', analysis }),
      (error) =>
        send({
          type: 'error',
          message:
            error instanceof RecordingError
              ? error.message
              : 'Could not decode this recording. Try exporting it as H.264 MP4 or VP9 WebM.',
        }),
    )
  }
}

class RecordingError extends Error {}

async function decode({ file, color, quality }: Extract<Command, { type: 'start' }>) {
  if (typeof VideoDecoder === 'undefined' || typeof OffscreenCanvas === 'undefined') {
    throw new RecordingError(
      'Video analysis requires a current WebView2, Edge or Chrome in a secure context.',
    )
  }
  if (!file.size) throw new RecordingError('This recording is empty.')

  const input = new Input({
    source: new BlobSource(file),
    formats: [MP4, QTFF, WEBM, MATROSKA],
  })
  try {
    if (!(await input.canRead())) {
      throw new RecordingError('Choose a completed MP4, MOV, WebM or MKV recording.')
    }
    const track = await input.getPrimaryVideoTrack()
    if (!track) throw new RecordingError('No video track found in this file.')
    if (!(await track.canDecode())) {
      throw new RecordingError('Unsupported video codec. Export the recording as H.264 MP4 or VP9 WebM.')
    }

    const origin = Math.max(0, await input.getFirstTimestamp())
    const duration =
      ((await track.getDurationFromMetadata()) ?? (await track.computeDuration())) - origin
    if (!Number.isFinite(duration) || duration <= 0) {
      throw new RecordingError(
        'No playable duration. Check that recording has finished before importing.',
      )
    }
    const width = 640
    const height = Math.round(
      (width * (await track.getDisplayHeight())) / (await track.getDisplayWidth()),
    )
    if (!Number.isFinite(height) || height < 1 || height > width) {
      throw new RecordingError('Choose a landscape gameplay recording.')
    }
    const context = new OffscreenCanvas(width, height).getContext('2d', {
      alpha: false,
      willReadFrequently: true,
    })
    if (!context) throw new RecordingError('Could not allocate a video analysis canvas.')

    const analyzer = new Analyzer(color)
    const sink = new VideoSampleSink(track)
    const rate = quality === 'eco' ? 20 : quality === 'balanced' ? 30 : 0
    let lastBin = -1
    let frames = 0
    let previousTime: number | undefined
    let gaps = 0
    let fastIntervals = 0
    let lastProgress = 0
    let lastYield = performance.now()
    let lastTime = 0
    // Inter-frame codecs still need their reference frames decoded. Skip the
    // resize, pixel readback and vision pass before allocating any image data.
    for await (const sample of sink.samples(origin)) {
      const time = sample.timestamp - origin
      try {
        if (time < 0) continue
        // A sampled broadcast or slideshow can have no pair of observations
        // within the 120 ms tracking window. Check actual presentation times.
        if (previousTime !== undefined) {
          const dt = time - previousTime
          if (dt > 0.12) gaps++
          else if (dt > 0) fastIntervals++
        }
        previousTime = time
        if (gaps >= 15 && fastIntervals === 0)
          throw new RecordingError(
            'Frames are too far apart to follow a flick. Use a continuous recording at 30 fps or higher.',
          )

        // WebM timestamps often have millisecond precision (e.g. 33 ms
        // instead of 33.333 ms). Keep nominal 30 Hz frames in separate bins.
        const bin = Math.floor((time + 0.001) * rate)
        if (!rate || bin > lastBin) {
          sample.draw(context, 0, 0, width, height)
          analyzer.push(time, context.getImageData(0, 0, width, height).data, width, height)
          lastBin = bin
          frames++
        }
      } finally {
        sample.close()
      }

      const now = performance.now()
      if (now - lastProgress >= 200) {
        send({ type: 'progress', fraction: Math.min(time / duration, 0.99) })
        lastProgress = now
      }
      // Eco targets at most 1× playback, with extra idle time after costly
      // batches. This is cooperative throttling, not a cap on codec CPU use.
      const elapsed = now - lastYield
      const eco = quality === 'eco'
      const pace = Math.min(50, (time - lastTime) * 1000) - elapsed
      if (eco ? elapsed >= 20 || pace >= 8 : elapsed >= 40) {
        await delay(eco ? Math.max(Math.min(elapsed * 2, 60), pace) : 0)
        while (paused) await paused
        lastYield = performance.now()
        lastTime = time
      }
    }
    if (!frames) throw new RecordingError('No video frames could be read.')
    if (gaps >= 2 && fastIntervals === 0)
      throw new RecordingError(
        'Frames are too far apart to follow a flick. Use a continuous recording at 30 fps or higher.',
      )
    send({ type: 'progress', fraction: 1 })
    return { events: analyzer.finish(), duration, timeOrigin: origin }
  } finally {
    input.dispose()
  }
}
