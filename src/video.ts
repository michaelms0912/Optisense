import DecodeWorker from './decode.worker?worker&inline'
import type { AimEvent, Settings } from './types'

interface Analysis {
  events: AimEvent[]
  duration: number
  timeOrigin: number
}

export type Command =
  | { type: 'start'; file: File; color: Settings['color']; quality: Settings['quality'] }
  | { type: 'pause' | 'resume' }

export type Reply =
  | { type: 'progress'; fraction: number }
  | { type: 'complete'; analysis: Analysis }
  | { type: 'error'; message: string }

/** One worker per import. No decoder or background timer survives a finished job. */
export function analyze(file: File, settings: Settings, progress: (fraction: number) => void) {
  let worker: Worker | undefined
  let cancel = () => {}
  let manualPause = false
  const syncPause = () => {
    const hidden = settings.quality === 'eco' && document.hidden
    worker?.postMessage({ type: manualPause || hidden ? 'pause' : 'resume' } satisfies Command)
  }
  const result = new Promise<Analysis>((resolve, reject) => {
    function stop() {
      document.removeEventListener('visibilitychange', syncPause)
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
        if (data.type === 'progress') progress(data.fraction)
        else if (data.type === 'error') fail(new Error(data.message))
        else {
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
      } satisfies Command)
      document.addEventListener('visibilitychange', syncPause)
      if (document.hidden) syncPause()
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
