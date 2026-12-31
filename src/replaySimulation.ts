import { sameTarget } from './trace'
import { flickStart } from './fixes'
import type { AimEvent, HeadSample, Settings } from './types'

type Point = Pick<HeadSample, 'x' | 'y'>
type Setup = Pick<Settings, 'width' | 'height' | 'sensitivity'>

// Keep comparisons near the recorded sensitivity and on the game's 0.001 grid.
export function simulationLimits(current: number) {
  const units = Math.round(current * 1000)
  const span = Math.floor(units / 4)
  const min = (units - span) / 1000
  const max = Math.min(10, (units + span) / 1000)
  const example = Math.max(min, (units - Math.max(1, Math.round(units * 0.1))) / 1000)
  return { min, max, example }
}

/**
 * Approximate a change in sensitivity with fixed DPI and the same hand motion.
 * Convert head offsets to horizontal and vertical angles before scaling the
 * turn. Scaling raw pixels instead would exaggerate turns near the edges.
 * The camera model assumes an unscoped 103° horizontal FOV and a fixed target.
 * This projection is for replay only. It never changes the session or its score.
 */
export function simulateFlick(event: AimEvent, setup: Setup, sensitivity: number) {
  const { width, height } = setup
  const { min, max } = simulationLimits(setup.sensitivity)
  if (min >= max || !(sensitivity >= min && sensitivity <= max)) return
  if (event.ignored || event.added || (event.feedback && event.feedback !== 'enemy')) return
  const first = flickStart(event)
  if (!first || !event.trace) return
  const samples = event.trace.filter((p) => p.time >= first.time && p.time <= event.time + 0.001)
  const landing = samples.at(-1)
  // Two manually placed endpoints or a missing span cannot establish a path.
  if (!landing || samples.length < 3 || Math.abs(landing.time - event.time) > 0.001) return
  if (samples.some((p, i) => i && !sameTarget(samples[i - 1], p))) return

  const focal = width / (2 * Math.tan((103 * Math.PI) / 360))
  const multiplier = sensitivity / setup.sensitivity
  function angles(head: Point): Point {
    return {
      x: Math.atan(((head.x - 0.5) * width) / focal),
      y: Math.atan(((head.y - 0.5) * height) / focal),
    }
  }
  const start = angles(first)
  function project(view: Point, sample: HeadSample, gain: number) {
    const angle = angles(sample)
    // Re-anchor both paths to the target in the displayed frame. At gain 1
    // the latest observed point always coincides with the actual crosshair.
    return {
      x: 0.5 + (focal * Math.tan(view.x - start.x + gain * (start.x - angle.x))) / width,
      y: 0.5 + (focal * Math.tan(view.y - start.y + gain * (start.y - angle.y))) / height,
    }
  }
  const error = (p: Point) => Math.hypot((p.x - landing.x) * width, (p.y - landing.y) * height)
  const observedPx = error({ x: 0.5, y: 0.5 })
  const simulatedPx = error(project(angles(landing), landing, multiplier))
  return {
    observedPx,
    simulatedPx,
    // Reuse the player's exact decoded or interpolated head. Never put a
    // prediction over a seek, a missing marker or a post-landing correction.
    frame(head?: HeadSample) {
      if (!head || head.time <= first.time || head.time > landing.time) return
      const points = samples.filter((p) => p.time < head.time)
      points.push(head)
      const view = angles(head)
      return {
        observed: points.map((p) => project(view, p, 1)),
        simulated: points.map((p) => project(view, p, multiplier)),
      }
    },
  }
}
