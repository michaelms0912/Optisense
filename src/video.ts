import type { Workload } from './workload'
import DecodeWorker from './decode.worker?worker&inline'
import type { AimEvent, Area, Session, Settings } from './types'

type Source = Pick<Session, 'sourceFps' | 'sourceWidth' | 'sourceHeight'>
interface Analysis
  extends
    Source,
    Pick<
      Session,
      'agentKey' | 'mapKey' | 'skippedSeconds' | 'encounters' | 'shotCues' | 'audit' | 'omittedTracks'
    > {
  events: AimEvent[]
  duration: number
  timeOrigin: number
  benchmark?: { frames: number; heads: number[][] }
  outlineFrames: number
  firstOutlineTime?: number
}

export type Command =
  | {
      type: 'start'
      file: File
      color: Settings['color']
      quality: Settings['quality']
      ignore?: Area[]
      skipDowntime?: boolean
      gpu?: boolean
      labelStride?: number
    }
  | { type: 'preview'; file: File; time?: number }
  | { type: 'pause' | 'resume' }

/** One sampled frame, scaled to the size the detector uses. */
export interface PreviewFrame extends Source {
  time: number
  width: number
  height: number
  pixels: Uint8ClampedArray<ArrayBuffer>
}

export interface PreviewResult {
  frames: PreviewFrame[]
  duration: number
}

export interface ScanProgress {
  decoded: number
  analyzed: number
  outlineFrames: number
  time: number
  duration: number
}

export type Reply =
  | ({ type: 'frames' } & PreviewResult)
  | { type: 'progress'; fraction: number; stats: ScanProgress }
  | { type: 'workload'; info: Workload }
  | { type: 'complete'; analysis: Analysis }
  | { type: 'error'; message: string }

/** Explain a missing browser feature before anyone waits for a scan. */
export function unsupported(): string | undefined {
  if (!globalThis.isSecureContext) return 'Open Optisense over HTTPS to analyze recordings.'
  if (
    typeof VideoDecoder === 'undefined' ||
    typeof OffscreenCanvas === 'undefined' ||
    typeof Worker === 'undefined'
  )
    return 'This browser cannot analyze recordings. Use a current version of Chrome or Edge on a computer.'
}

/** Read a sample across the recording, or just the frame at the chosen time. */
export function sampleFrames(file: File, time?: number) {
  let worker: Worker | undefined
  let cancel = () => {}
  const result = new Promise<PreviewResult>((resolve, reject) => {
    // A blocked Worker constructor must reject just like a failed decode.
    worker = new DecodeWorker()
    cancel = () => reject(new DOMException('Preview cancelled', 'AbortError'))
    worker.onmessage = ({ data }: MessageEvent<Reply>) => {
      if (data.type === 'frames') resolve(data)
      else if (data.type === 'error') reject(new Error(data.message))
    }
    worker.onerror = () => reject(new Error('Could not read a preview of this recording.'))
    worker.onmessageerror = () => reject(new Error('Could not read the preview frames.'))
    worker.postMessage({ type: 'preview', file, time } satisfies Command)
  }).finally(() => worker?.terminate())
  return { result, cancel: () => cancel() }
}

/** One worker per import. No decoder or background timer survives a finished job. */
export function analyze(
  file: File,
  settings: Settings,
  progress: (fraction: number, stats: ScanProgress) => void,
  skipDowntime = true,
  options:
    | {
        labelStride?: number
        gpu: boolean
        pauseAway: boolean
        resources: (info: Workload) => void
        away: (paused: boolean) => void
      }
    | undefined = undefined,
) {
  let worker: Worker | undefined
  let cancel = () => {}
  let manualPause = false
  const syncPause = () => {
    const hidden =
      (settings.quality === 'eco' && document.hidden) ||
      (!!options?.pauseAway && (document.hidden || !document.hasFocus()))
    options?.away(hidden)
    worker?.postMessage({ type: manualPause || hidden ? 'pause' : 'resume' } satisfies Command)
  }
  const result = new Promise<Analysis>((resolve, reject) => {
    function stop() {
      document.removeEventListener('visibilitychange', syncPause)
      window.removeEventListener('blur', syncPause)
      window.removeEventListener('focus', syncPause)
      worker?.terminate()
      worker = undefined
    }
    function fail(error: unknown) {
      stop()
      reject(error)
    }

    cancel = () => fail(new DOMException('Analysis cancelled', 'AbortError'))
    try {
      worker = new DecodeWorker()
      worker.onmessage = ({ data }: MessageEvent<Reply>) => {
        if (!worker) return
        if (data.type === 'progress') progress(data.fraction, data.stats)
        else if (data.type === 'workload') options?.resources(data.info)
        else if (data.type === 'error') fail(new Error(data.message))
        else if (data.type === 'complete') {
          stop()
          resolve(data.analysis)
        }
      }
      worker.onerror = () =>
        fail(new Error('Video worker failed. Reopen Optisense and try a shorter clip.'))
      worker.onmessageerror = () => fail(new Error('Could not read the analysis result.'))
      worker.postMessage({
        type: 'start',
        file,
        quality: settings.quality,
        color: settings.color,
        ignore: settings.ignore,
        skipDowntime,
        gpu: options?.gpu,
        labelStride: options?.labelStride,
      } satisfies Command)
      document.addEventListener('visibilitychange', syncPause)
      if (options?.pauseAway) {
        window.addEventListener('blur', syncPause)
        window.addEventListener('focus', syncPause)
      }
      if (document.hidden || options?.pauseAway) syncPause()
    } catch (error) {
      fail(error)
    }
  })

  return {
    result,
    cancel,
    pause: () => {
      manualPause = true
      syncPause()
    },
    resume: () => {
      manualPause = false
      syncPause()
    },
  }
}
