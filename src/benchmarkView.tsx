import { useEffect, useRef, useState } from 'react'
import { benchmarkMatches, drillScore } from './benchmark'
import { drillSettings, sampleSettings } from './data'
import { recordingBlob, loadSample } from './sample'
import { analyze } from './video'
import { download } from './backup'
import labels from '../tools/detector/sample-labels.json'
import drill from '../tests/drill.mp4'

async function run(signal: AbortSignal, progress: (n: number) => void) {
  const { file } = await loadSample(signal)
  const match = analyze(file, sampleSettings, (n) => progress(n * 0.5), false, {
    gpu: false,
    pauseAway: false,
    resources: () => {},
    away: () => {},
    labelStride: labels.stride,
  })
  signal.addEventListener('abort', match.cancel, { once: true })
  const { events, benchmark } = await match.result
  if (!benchmark || benchmark.frames !== labels.frames)
    throw new Error('Clip and labels are different versions.')
  const heads = benchmarkMatches(labels.heads, benchmark.heads)
  const flicks = benchmarkMatches(
    labels.flicks,
    events
      .filter((e) => !e.ignored)
      .map((e) => [Math.round(e.time * 60), 320 - e.x * 640, 180 - e.y * 360, e.direction]),
  )
  signal.throwIfAborted()
  const practice = new File([await recordingBlob(drill, signal)], 'drill.mp4', { type: 'video/mp4' })
  const scripted = analyze(practice, drillSettings, (n) => progress(0.5 + 0.5 * n))
  signal.addEventListener('abort', scripted.cancel, { once: true })
  const result = await scripted.result
  return {
    detector: __DETECTOR__,
    sampledFrames: Math.ceil(labels.frames / labels.stride),
    heads,
    flicks,
    scripted: drillScore(result.events),
  }
}
const pct = (x: number | null) => (x === null ? '—' : x.toFixed(1) + '%')
export function Benchmark() {
  const job = useRef<AbortController | null>(null)
  const [progress, update] = useState<number>()
  const [results, report] = useState<Awaited<ReturnType<typeof run>>>()
  const [error, warn] = useState('')
  useEffect(() => () => job.current?.abort(), [])
  function start() {
    const controller = (job.current = new AbortController())
    warn('')
    report(undefined)
    update(0)
    run(controller.signal, (n) => {
      if (!controller.signal.aborted) update(n)
    })
      .then(
        (data) => {
          if (!controller.signal.aborted) report(data)
        },
        (e) => {
          if (!controller.signal.aborted)
            warn(e instanceof Error ? e.message : 'Could not run benchmark.')
        },
      )
      .finally(() => {
        if (job.current === controller) {
          job.current = null
          update(undefined)
        }
      })
  }
  return (
    <section className="toolSection benchmark">
      <div>
        <h2>Detector benchmark</h2>
        <p>
          Run this detector against the labeled yellow-outline match and a scripted drill. It uses your
          device and saves nothing to History.
        </p>
        <p>
          These clips were used during development. There’s only one labeled match flick. Results here
          can’t predict accuracy in other matches.
        </p>
      </div>
      <div>
        {progress === undefined ? (
          <button className="btn" onClick={start}>
            Run benchmark
          </button>
        ) : (
          <>
            <p role="status">
              {progress < 0.5 ? 'Checking match footage' : 'Checking practice drill'} ·{' '}
              {Math.floor(100 * progress)}%
            </p>
            <progress max={1} value={progress} />
            <button
              className="smallBtn"
              onClick={() => {
                job.current?.abort()
                job.current = null
                update(undefined)
              }}
            >
              Cancel benchmark
            </button>
          </>
        )}
        {error && <p role="alert">{error}</p>}
        {results && (
          <>
            <p>
              Build {results.detector} · {results.sampledFrames} labeled frames, including empty frames.
              Flicks use the full recording.
            </p>
            {(['heads', 'flicks'] as const).map((key) => {
              const score = results[key]
              return (
                <div key={key} className="benchRow">
                  <strong>{key === 'heads' ? 'Head positions' : 'Flick landings'}</strong>
                  <span>
                    {pct(score.precision)} precision · {pct(score.recall)} recall
                  </span>
                  <small>
                    {score.matches} matched · {score.extra} extra · {score.missed} missed
                  </small>
                </div>
              )
            })}
            <div className="benchRow">
              <strong>Scripted outcomes</strong>
              <span>
                {results.scripted.correct} / {results.scripted.total} classified correctly
              </span>
              <small>
                {results.scripted.extra} extra · {results.scripted.missed} missed
              </small>
            </div>
            <p>
              Precision is the share of detections that matched a label. Recall is the share of labels
              found. Each label can match once.
            </p>
            <button
              className="link"
              onClick={() =>
                download(
                  'Optisense-benchmark.json',
                  JSON.stringify(results, null, 2),
                  'application/json',
                )
              }
            >
              Download benchmark
            </button>
          </>
        )}
      </div>
    </section>
  )
}
