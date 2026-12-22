/** Prefer detections, then fill the largest gaps in the preview timeline. */
export function thumbnails<T extends { frame: { time: number }; heads: readonly unknown[] }>(
  samples: readonly T[],
): T[] {
  const selected: T[] = []
  for (const detected of [true, false]) {
    const pool = samples.filter((s) => Boolean(s.heads.length) === detected)
    while (pool.length && selected.length < 8) {
      // Start with the first frame. Each further pick is the frame farthest
      // in time from its closest selected neighbor, even after a partial scan.
      let best = 0
      let widest = -1
      for (let i = 0; i < pool.length; i++) {
        let gap = Infinity
        for (const other of selected)
          gap = Math.min(gap, Math.abs(pool[i].frame.time - other.frame.time))
        if (gap > widest) {
          best = i
          widest = gap
        }
      }
      selected.push(...pool.splice(best, 1))
    }
  }
  return selected.sort((a, b) => a.frame.time - b.frame.time)
}
