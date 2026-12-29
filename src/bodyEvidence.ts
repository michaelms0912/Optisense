import type { Head } from './vision'

// Compare the two center columns of the 4 × 5 body descriptor. The outer
// columns include the background, which changes rapidly during a turn.
// Summing left and right allows a player to lean or reverse a strafe.
export function bodyMatches(a: Head, b: Head) {
  const large = Math.max(a.radius, b.radius)
  if (Math.abs(a.radius - b.radius) > Math.max(0.85, large * 0.27)) return false
  if (!a.signature || !b.signature) return false
  let change = 0,
    energy = 0,
    torso = 0,
    lower = 0
  for (let row = 0; row < 5; row++) {
    for (let channel = 0; channel < 2; channel++) {
      const i = row * 8 + 2 + channel
      const x = parseInt(a.signature[i], 16) + parseInt(a.signature[i + 2], 16)
      const y = parseInt(b.signature[i], 16) + parseInt(b.signature[i + 2], 16)
      change += Math.abs(x - y)
      energy += x + y
      if (row === 1 || row === 2) torso += Math.min(x, y)
      if (row >= 3) lower += Math.min(x, y)
    }
  }
  // Require shared structure below the crown, even if a bright head flash
  // makes both individual crops score well. Distant crops vary by a whole
  // sampling cell as the contour moves over the pixel grid.
  return torso >= 6 && lower >= 4 && change <= energy * (large < 2.5 ? 0.43 : 0.31)
}

export function verifiedBody(path: Head[], stop: number, start = 0) {
  const landing = path[stop]
  let support = 0
  for (let i = stop - 1; i >= start && landing.t - path[i].t <= 0.2; i--) {
    if (bodyMatches(landing, path[i])) support++
    if (support >= 2) break
  }
  // A sole frame near the crosshair should not complete the trajectory of
  // a differently shaped object. Verify on approach AND in a third frame.
  if (!support) return false
  if (support >= 2) return true
  for (let i = stop + 1; i < path.length && path[i].t - landing.t <= 0.12; i++)
    if (bodyMatches(landing, path[i])) return true
  return false
}
