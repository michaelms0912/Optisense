import { byDistance } from './fixes'
import { angleMap, angleNames, heightNames } from './duelLogic'
import { readMovement } from './movement'
import type { AimEvent, Session } from './types'

/** The Practice skill and calendar use the same per-clip timing test. */
export function timingChecks(clip: Session) {
  return byDistance(clip).groups.flatMap(({ label, events }) => {
    const valid = events.filter((e) => e.flickMs > 0)
    if (valid.length < 5) return []
    const times = valid.map((e) => e.flickMs).sort((a, b) => a - b)
    const median = (times[Math.floor(times.length / 2)] + times[Math.floor((times.length - 1) / 2)]) / 2
    return valid.map((event) => ({
      event,
      label,
      median,
      consistent: Math.abs(event.flickMs - median) <= median * 0.2,
    }))
  })
}

type Tally = {
  label: string
  count: number
  over: number
  under: number
  accurate: number
  estimates: number
}
type Bin = Map<string, Tally>
function add(bin: Bin, event: AimEvent, label?: string, estimate = false) {
  if (!label) return
  const row = bin.get(label) ?? { label, count: 0, over: 0, under: 0, accurate: 0, estimates: 0 }
  row.count++
  row[event.outcome]++
  if (estimate) row.estimates++
  bin.set(label, row)
}

function results(bin: Bin) {
  return [...bin.values()].map((r) => ({
    ...r,
    accuracy: Math.round((100 * r.accurate) / r.count),
    overRate: Math.round((100 * r.over) / r.count),
    underRate: Math.round((100 * r.under) / r.count),
  }))
}
export type Pattern = ReturnType<typeof results>[number]

/** Compare only like categories, with a visible minimum on both sides. */
export function contrast(rows: Pattern[]) {
  const ranked = rows.filter((r) => r.count >= 5).sort((a, b) => a.accuracy - b.accuracy)
  const worst = ranked[0]
  const best = ranked.at(-1)
  if (!best || best.accuracy - worst.accuracy < 10) return
  return { worst, best, gap: best.accuracy - worst.accuracy }
}

/** A similar hit rate can hide opposite miss patterns in two directions. */
export function missBias(rows: Pattern[]) {
  return rows
    .map((r) => ({ ...r, lead: (r.over - r.under) / r.count }))
    .filter((r) => r.count >= 5 && Math.abs(r.lead) >= 0.15)
    .sort((a, b) => Math.abs(b.lead) - Math.abs(a.lead) || b.count - a.count)[0]
}

/** Use the recorded direction even on older clips with no trace. */
export function aimPatterns(clips: Session[]) {
  const directions: Bin = new Map()
  const movements: Bin = new Map()
  for (const clip of clips) {
    for (const e of clip.events) {
      if (e.ignored) continue
      add(directions, e, e.direction[0].toUpperCase() + e.direction.slice(1))
      const move = readMovement(e, clip.width / clip.height)
      if (move.kind !== 'Unclassified') add(movements, e, move.kind, move.estimate)
    }
  }
  return { directions: results(directions), movements: results(movements) }
}

/** Terrain and engagement come from duel tags. Starting height is a
 * separate screen-space measurement and cannot identify a map location. */
export function mapPatterns(clips: Session[]) {
  const maps = new Map<
    string,
    { label: string; terrain: Bin; engagement: Bin; angle: Bin; height: Bin; clips: Session[] }
  >()
  for (const clip of clips) {
    const label = clip.map?.trim()
    if (!label || clip.demo || clip.reviewOnly || !clip.events.some((e) => !e.ignored)) continue
    const key = label.toLowerCase()
    const map = maps.get(key) ?? {
      label,
      terrain: new Map(),
      engagement: new Map(),
      angle: new Map(),
      height: new Map(),
      clips: [] as Session[],
    }
    map.clips.push(clip)
    maps.set(key, map)
    for (const e of clip.events) {
      if (e.ignored) continue
      add(map.terrain, e, e.duel?.terrain)
      add(map.engagement, e, e.duel?.engagement)
    }
    const { cells } = angleMap(clip.events, clip.width / clip.height)
    cells.forEach((line, i) =>
      line.forEach((group, j) => {
        for (const e of group) {
          if (!('flickMs' in e)) continue
          add(map.height, e, heightNames[i])
          add(map.angle, e, angleNames[j])
        }
      }),
    )
  }
  return [...maps.values()]
    .map((map) => ({
      label: map.label,
      clips: map.clips,
      terrain: results(map.terrain),
      engagement: results(map.engagement),
      angle: results(map.angle).sort(
        (a, b) => angleNames.indexOf(a.label) - angleNames.indexOf(b.label),
      ),
      height: results(map.height).sort(
        (a, b) => heightNames.indexOf(a.label) - heightNames.indexOf(b.label),
      ),
    }))
    .sort((a, b) => b.clips.length - a.clips.length || a.label.localeCompare(b.label))
}
