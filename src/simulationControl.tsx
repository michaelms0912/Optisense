import { simulateFlick, simulationLimits } from './replaySimulation'
import type { Session } from './types'

type Simulation = ReturnType<typeof simulateFlick>
type Paths = ReturnType<NonNullable<Simulation>['frame']>

// A dashed second line keeps identical and near-identical paths readable.
export function SimulationPaths({ paths }: { paths: NonNullable<Paths> }) {
  const list = (points: typeof paths.observed) =>
    points.map((p) => p.x * 100 + ',' + p.y * 100).join(' ')
  const recorded = list(paths.observed)
  const estimate = list(paths.simulated)
  const point = paths.simulated.at(-1)!
  return (
    <>
      <svg
        aria-hidden="true"
        className="aimTrail comparisonTrail"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
      >
        <polyline points={recorded} stroke="#101010" strokeWidth={5} />
        <polyline points={recorded} stroke="white" strokeWidth={3} />
        <polyline points={estimate} stroke="#101010" strokeWidth={3} strokeDasharray="4 6" />
        <polyline points={estimate} stroke="var(--lime)" strokeWidth={2} strokeDasharray="4 6" />
      </svg>
      <i
        className="simulatedPoint"
        aria-hidden="true"
        style={{ left: point.x * 100 + '%', top: point.y * 100 + '%' }}
      />
    </>
  )
}

export function SimulationControl({
  session,
  simulation,
  value,
  change,
  trails,
}: {
  session: Session
  simulation: Simulation
  value: number
  change: (v: number) => void
  trails: boolean
}) {
  const { width, height, sensitivity } = session
  const { min, max } = simulationLimits(sensitivity)
  if (!simulation)
    return (
      <small className="simulationNote" role="status">
        {min >= max
          ? 'The recorded sensitivity is too low for another setting within 25%.'
          : 'Choose an included flick with a continuous track from start to landing. Manual flicks have only two positions.'}
      </small>
    )
  const { observedPx, simulatedPx } = simulation
  const difference = Math.round((simulatedPx - observedPx) * 10) / 10
  return (
    <section className="flickSimulation" aria-label="Sensitivity simulation">
      <div className="simulationResult">
        <span>
          Distance from head center at landing · {width} × {height}
        </span>
        <b>
          {difference === 0
            ? 'Same distance'
            : Math.abs(difference) + ' px ' + (difference > 0 ? 'farther' : 'closer')}
        </b>
      </div>
      <div className="simulationLegend">
        <span>
          Recorded {sensitivity.toFixed(3)} · {observedPx.toFixed(1)} px
        </span>
        <span>
          Simulated {value.toFixed(3)} · {simulatedPx.toFixed(1)} px
        </span>
      </div>
      <div className="simulationSlider">
        <span>{min.toFixed(3)}</span>
        <input
          type="range"
          aria-label="Simulated sensitivity"
          aria-valuetext={
            value.toFixed(3) + ', estimated ' + simulatedPx.toFixed(1) + ' pixels from head center'
          }
          min={min}
          max={max}
          step={0.001}
          value={value}
          onChange={(e) => change(e.currentTarget.valueAsNumber)}
        />
        <span>{max.toFixed(3)}</span>
        <button className="smallBtn" onClick={() => change(sensitivity)}>
          Match recorded
        </button>
      </div>
      <small className="simulationNote">
        {trails
          ? 'Paths run from flick start to landing. '
          : 'Turn on markers and the aim trail to see both paths. '}
        This estimate scales the turn inferred from the head track at 103° field of view. It assumes the
        same hand motion and a stationary target. Strafing or zoom can skew it. Scores stay unchanged.
        {session.demo && ' The sample uses illustrative settings.'}
      </small>
    </section>
  )
}
