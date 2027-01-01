import { continuousSegment } from './trace'
import { labels } from './data'
import { reactionTime, shotHead } from './duelLogic'
import type { AimEvent, ReviewTarget, Session } from './types'

// A paused seek within the same frame may not produce another callback.
// Inspect the presented timestamp without copying pixels or snapping the slider.
export function presentedTime(video: HTMLVideoElement, origin: number) {
  try {
    const frame = new VideoFrame(video)
    const time = frame.timestamp / 1e6
    frame.close()
    return time - origin
  } catch {
    return video.currentTime - origin
  }
}

/** Prefer an observed timestamp close to the next frame over a rounded FPS
 * estimate. Never jump a whole gap just because the detector ran at 20 Hz. */
export function adjacentFrame(
  current: number,
  direction: 1 | -1,
  session: Pick<Session, 'sourceFps' | 'duration'>,
  event: ReviewTarget,
) {
  if (!Number.isFinite(current)) return
  const step = 1 / (session.sourceFps || 30)
  const predicted = current + direction * step
  let nearest = step * 0.4
  let target = predicted
  for (const { time } of event.trace ?? []) {
    const delta = Math.abs(time - predicted)
    if (delta < nearest && time >= 0 && time < session.duration) {
      target = time
      nearest = delta
    }
  }
  if (direction < 0 && current <= 0.001) return
  if (direction > 0 && target >= session.duration - 0.0005) return
  return Math.max(0, target)
}

/** Use the same clip bounds for the player, highlight reel and exported clips. */
export function replayWindow(event: AimEvent, duration: number) {
  const markedStart = event.added ? event.trace?.[0]?.time : undefined
  return {
    start: Math.max(0, Math.min(event.time - 0.6, markedStart ?? event.time)),
    end: Math.min(duration, event.time + 0.45),
  }
}

/**
 * The crosshair is fixed in screen space. Anchor the previous aim offsets to
 * the head in this frame, so the line ends at the crosshair even during a pan.
 * This includes target movement. No input-device data is available.
 */
export function replayFrame(event: ReviewTarget, time: number) {
  const head = shotHead(event, time)
  const path: { x: number; y: number }[] = []
  if (!head || event.added || !event.trace) return { head, path }
  for (let i = event.trace.length - 1; i >= 0; i--) {
    const p = event.trace[i]
    if (p.time >= head.time - 0.001) continue
    // Stop at the same discontinuities the head interpolator rejects.
    if (head.time - p.time > 0.3 || !continuousSegment(event.trace, i + 1)) break
    path.push({ x: 0.5 + head.x - p.x, y: 0.5 + head.y - p.y })
  }
  if (path.length) path.reverse().push({ x: 0.5, y: 0.5 })
  const previous = path.at(-2)
  const movement = previous && {
    x: 0.5 - previous.x,
    y: 0.5 - previous.y,
  }
  return { head, path, movement }
}

export type Bookmark = { label: string; event: AimEvent }

/** Each label names a real session extreme. A moment can only appear once. */
export function replayBookmarks({
  events,
  width,
  height,
}: Pick<Session, 'events' | 'width' | 'height'>) {
  const included = events.filter((e) => !e.ignored && (!e.feedback || e.feedback === 'enemy'))
  if (included.length === 1) {
    const [event] = included
    return [{ label: labels[event.outcome] + ' · ' + event.flickMs + ' ms', event }]
  }
  const picks: Bookmark[] = []
  function best(label: string, score: (e: AimEvent) => number | undefined) {
    let top: AimEvent | undefined
    let value = -Infinity
    for (const e of included) {
      const rank = score(e)
      if (rank !== undefined && rank > value) {
        top = e
        value = rank
      }
    }
    if (top && !picks.some((pick) => pick.event === top)) picks.push({ event: top, label })
  }
  const error = (e: AimEvent) => Math.hypot(e.x * width, e.y * height)
  best('Fastest accurate flick', (e) => (e.outcome === 'accurate' ? -e.flickMs : undefined))
  best('Largest overflick', (e) => (e.outcome === 'over' ? error(e) : undefined))
  best('Largest underflick', (e) => (e.outcome === 'under' ? error(e) : undefined))
  best('Most corrections', (e) => e.corrections || undefined)
  best('Quickest response', (event) => {
    const ms = reactionTime(event)
    return ms == null ? undefined : -ms
  })
  best('Smoothest flick', (e) => e.smoothness ?? undefined)
  return picks.sort((a, b) => a.event.time - b.event.time)
}

// Find a repeated error without counting corrections marked as false detections.
// Rank clips by the error, then play the selected examples chronologically.
export function mistakeReel({
  events,
  width,
  height,
}: Pick<Session, 'events' | 'width' | 'height'>): Bookmark[] {
  const groups = new Map<string, AimEvent[]>()
  for (const event of events) {
    if (event.ignored || (event.feedback && event.feedback !== 'enemy')) continue
    const label =
      event.outcome !== 'accurate'
        ? labels[event.outcome] + ' · ' + event.direction
        : (event.corrections ?? 0) >= 2
          ? 'Repeated corrections'
          : undefined
    if (!label) continue
    const group = groups.get(label) ?? []
    group.push(event)
    groups.set(label, group)
  }
  const top = [...groups.entries()]
    .filter(([, items]) => items.length >= 2)
    .sort((a, b) => b[1].length - a[1].length)[0]
  if (!top) return []
  const [label, items] = top
  const score = (e: AimEvent) =>
    e.outcome === 'accurate' ? (e.corrections ?? 0) : Math.hypot(width * e.x, height * e.y)
  return items
    .sort((a, b) => score(b) - score(a))
    .slice(0, 6)
    .sort((a, b) => a.time - b.time)
    .map((event) => ({ label, event }))
}
