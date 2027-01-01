import {
  BlobSource,
  EncodedPacketSink,
  Input,
  MATROSKA,
  MP4,
  QTFF,
  WEBM,
  VideoSampleSink,
} from 'mediabunny'
import type { Command, PreviewFrame, Reply } from './video'
import type { AuditEntry } from './types'
import { Analyzer, MAX_TRACK_GAP, Outlines } from './vision'
import { outlineMask } from './outlineMask'
import { bufferEstimate, restTime } from './workload'
import { ShotCues } from './shotCues'
import { SceneCheck } from './context'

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
    decode(data).then((analysis) => send({ type: 'complete', analysis }), fail)
  } else if (data.type === 'preview') {
    preview(data.file, data.time).then(
      ({ frames, duration }) =>
        self.postMessage({ type: 'frames', frames, duration } satisfies Reply, {
          transfer: frames.map((frame) => frame.pixels.buffer),
        }),
      fail,
    )
  }
}
const fail = (error: unknown) =>
  send({
    type: 'error',
    message:
      error instanceof RecordingError
        ? error.message
        : 'Could not decode this recording. Try exporting it as H.264 MP4 or VP9 WebM.',
  })

class RecordingError extends Error {}

/** Open a recording and prepare a small canvas for its frames. */
async function open<T>(file: File, read: (video: Opened) => Promise<T>): Promise<T> {
  if (typeof VideoDecoder === 'undefined' || typeof OffscreenCanvas === 'undefined') {
    throw new RecordingError('Video analysis needs a current version of Chrome or Edge.')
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

    const first = await input.getFirstTimestamp()
    const mediaOrigin = Math.max(0, first)
    let origin = mediaOrigin
    // A trimmed MOV can leave a partial frame across the edit point. Chromium
    // discards the negative preroll and plays the first whole frame at zero.
    // Use that same frame as zero for preview, analysis and saved marks.
    if (first < 0 && [QTFF, MP4].includes(await input.getFormat())) {
      const packets = new EncodedPacketSink(track)
      const edge = await packets.getPacket(0, { metadataOnly: true })
      if (edge && edge.timestamp < 0) {
        const start = edge.timestamp + edge.duration
        if (start > 0 && start < 0.12) {
          const frame = await packets.getPacket(start + 1e-6, { metadataOnly: true })
          if (frame && frame.timestamp > 0) origin = frame.timestamp
        }
      }
    }
    const duration =
      ((await track.getDurationFromMetadata()) ?? (await track.computeDuration())) - origin
    if (!Number.isFinite(duration) || duration <= 0) {
      throw new RecordingError(
        'No playable duration. Check that recording has finished before importing.',
      )
    }
    const width = 640
    const sourceWidth = await track.getDisplayWidth()
    const sourceHeight = await track.getDisplayHeight()
    const height = Math.round((width * sourceHeight) / sourceWidth)
    if (!Number.isFinite(height) || height < 1 || height > width) {
      throw new RecordingError('Choose a landscape gameplay recording.')
    }
    const context = new OffscreenCanvas(width, height).getContext('2d', {
      alpha: false,
      willReadFrequently: true,
    })
    if (!context) throw new RecordingError('Could not allocate a video analysis canvas.')
    const config = await track.getDecoderConfig()
    const hardware =
      !!config &&
      (await VideoDecoder.isConfigSupported({ ...config, hardwareAcceleration: 'prefer-hardware' }).then(
        (r) => !!r.supported,
        () => false,
      ))
    const readWith = (accelerated: boolean) =>
      read({
        hardware: accelerated,
        sink: new VideoSampleSink(track, {
          hardwareAcceleration: accelerated ? 'prefer-hardware' : 'no-preference',
        }),
        mediaOrigin,
        origin,
        duration,
        width,
        height,
        context,
        sourceWidth,
        sourceHeight,
      })
    // Some platforms advertise hardware decoding but have no free decoder.
    // Start fresh with the browser default instead of returning a partial scan.
    try {
      return await readWith(hardware)
    } catch (error) {
      if (!hardware || error instanceof RecordingError) throw error
      return await readWith(false)
    }
  } finally {
    input.dispose()
  }
}
interface Opened {
  hardware: boolean
  sink: VideoSampleSink
  mediaOrigin: number
  origin: number
  duration: number
  width: number
  height: number
  sourceWidth: number
  sourceHeight: number
  context: OffscreenCanvasRenderingContext2D
}

// Enemies are on screen for a small part of a match, so many single frames
// spread across the recording find one more often than a few longer stretches.
const FRAMES = 32
const PREVIEW_MS = 20000

const preview = (file: File, time?: number) =>
  open(file, async ({ sink, origin, duration, width, height, context, sourceWidth, sourceHeight }) => {
    const times =
      time === undefined
        ? Array.from({ length: FRAMES }, (_, i) => origin + (duration * (i + 0.5)) / FRAMES)
        : [origin + Math.max(0, Math.min(time, duration - 0.000001))]
    const frames = new Map<number, PreviewFrame>()
    const started = performance.now()
    // Adjacent samples in short clips often share one keyframe. Request them
    // in presentation order so the decoder can reuse its reference frames.
    // Keep the interleaved passes on long recordings, where a time-limited
    // preview must still cover the end of the match.
    const passes =
      duration <= FRAMES || time !== undefined
        ? [times]
        : [times.filter((_, i) => i % 2 === 0), times.filter((_, i) => i % 2 === 1)]
    scan: for (const pass of passes) {
      for await (const sample of sink.samplesAtTimestamps(pass)) {
        try {
          if (sample) {
            const time = sample.timestamp - origin
            if (time >= 0 && !frames.has(time)) {
              sample.draw(context, 0, 0, width, height)
              const pixels = context.getImageData(0, 0, width, height).data
              frames.set(time, {
                time,
                width,
                height,
                pixels,
                sourceWidth,
                sourceHeight,
                sourceFps: sample.duration > 0 ? 1 / sample.duration : undefined,
              })
            }
          }
        } finally {
          sample?.close()
        }
        // Seeking can be expensive even when the frame is missing or repeated.
        if (performance.now() - started > PREVIEW_MS) break scan
      }
    }
    if (!frames.size) throw new RecordingError('No video frames could be read.')
    return { frames: [...frames.values()].sort((a, b) => a.time - b.time), duration }
  })

const decode = ({
  file,
  color,
  quality,
  ignore,
  skipDowntime = true,
  gpu = false,
  labelStride,
}: Extract<Command, { type: 'start' }>) =>
  open(
    file,
    async ({
      sink,
      origin,
      mediaOrigin,
      hardware,
      duration,
      width,
      height,
      context,
      sourceWidth,
      sourceHeight,
    }) => {
      let mask = gpu ? outlineMask(width, height, color) : undefined
      const report = () =>
        send({
          type: 'workload',
          info: {
            hardware,
            gpu: !!mask,
            frameMiB: bufferEstimate(sourceWidth, sourceHeight, height, !!mask),
          },
        })
      report()
      // Bound retained diagnostics on long recordings. Every scored event is
      // also stored independently, even after the log reaches its limit.
      const audit: AuditEntry[] = []
      let omittedTracks = 0
      const analyzer = new Analyzer(color, ignore, true, (entry) => {
        if (audit.length < 10000) audit.push(entry)
        else omittedTracks++
      })
      // Only the opt-in benchmark needs individual ring coordinates for labeled frames.
      const reference = labelStride ? new Outlines() : undefined
      const heads: number[][] = []
      const shots = new ShotCues()
      const scene = new SceneCheck(width, height, ignore)
      let skipped = 0,
        skipStart: number | undefined,
        decoded = 0
      let firstTime: number | undefined
      const rate = quality === 'eco' ? 20 : quality === 'balanced' ? 30 : 0
      let lastBin = -1
      let frames = 0
      let outlineFrames = 0,
        analyzed = 0
      const stats = (time: number) => ({ decoded, analyzed, outlineFrames, time, duration })
      let firstOutlineTime: number | undefined
      let previousTime: number | undefined
      let gaps = 0
      let fastIntervals = 0
      let lastProgress = 0
      let nextTrim = 5
      let lastYield = performance.now()
      let lastTime = 0
      // Inter-frame codecs still need their reference frames decoded. Skip the
      // resize, pixel readback and vision pass before allocating any image data.
      for await (const sample of sink.samples(origin)) {
        const time = sample.timestamp - origin
        try {
          if (time < 0) continue
          firstTime ??= time
          decoded++
          // A sampled broadcast or slideshow can have no pair of observations
          // within the 120 ms tracking window. Check actual presentation times.
          if (previousTime !== undefined) {
            const dt = time - previousTime
            if (dt > MAX_TRACK_GAP) gaps++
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
            const pixels = context.getImageData(0, 0, width, height).data
            if (scene.skip(time, pixels) && skipDowntime) skipStart ??= time
            else {
              if (skipStart !== undefined) {
                skipped += time - skipStart
                skipStart = undefined
              }
              analyzed++
              if (reference && labelStride && (decoded - 1) % labelStride === 0) {
                for (const head of reference.detect(time, pixels, width, height, color)) {
                  heads.push([decoded - 1, width / 2 + head.x, height / 2 + head.y])
                }
              }
              shots.push(time, pixels, width, height)
              const candidates = mask?.(pixels)
              if (mask && !candidates) {
                mask = undefined
                report()
              }
              if (analyzer.push(time, pixels, width, height, candidates)) {
                outlineFrames++
                firstOutlineTime ??= time
              }
            }
            if (time >= nextTrim) {
              analyzer.pruneEncounters(shots.confirmed)
              nextTrim = time + 5
            }
            lastBin = bin
            frames++
          }
        } finally {
          sample.close()
        }

        const now = performance.now()
        if (now - lastProgress >= 200) {
          send({ type: 'progress', fraction: Math.min(time / duration, 0.99), stats: stats(time) })
          lastProgress = now
        }
        // Eco targets at most 1× playback, with extra idle time after costly
        // batches. This is cooperative throttling, not a cap on codec CPU use.
        const elapsed = now - lastYield
        const rest = restTime(quality, elapsed, (time - lastTime) * 1000, navigator.hardwareConcurrency)
        if (rest !== undefined) {
          await delay(rest)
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
      send({ type: 'progress', fraction: 1, stats: stats(duration) })
      if (skipStart !== undefined) skipped += Math.max(0, duration - skipStart)
      const elapsed = (previousTime ?? 0) - (firstTime ?? 0)
      const events = analyzer.finish()
      const shotCues = shots.finish()
      const encounters = analyzer.encounters(events, shotCues)
      return {
        events,
        audit: audit.sort((a, b) => a.time - b.time),
        ...(omittedTracks && { omittedTracks }),
        ...(encounters.length && { encounters }),
        ...(shotCues.length && { shotCues }),
        ...(reference && { benchmark: { frames: decoded, heads } }),
        outlineFrames,
        firstOutlineTime,
        duration,
        timeOrigin: mediaOrigin,
        sourceWidth,
        sourceHeight,
        sourceFps: elapsed > 0 ? Math.round(((decoded - 1) * 10) / elapsed) / 10 : undefined,
        skippedSeconds: Math.min(duration, Math.round(skipped * 10) / 10),
        ...scene.keys(),
      }
    },
  )
