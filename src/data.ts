import type { AimEvent, Session, Settings } from './types'

export const defaults: Settings = {
  dpi: 800,
  sensitivity: 0.32,
  width: 1920,
  height: 1080,
  polling: 1000,
  color: 'red',
  mode: 'Deathmatch',
  quality: 'eco',
}

export const labels = { accurate: 'Accurate', over: 'Overflick', under: 'Underflick' }
export const colors = { accurate: '#b7f769', over: '#ff806e', under: '#8e9dff' }
export const clock = (seconds: number) =>
  Math.floor(seconds / 60)
    .toString()
    .padStart(2, '0') +
  ':' +
  Math.floor(seconds % 60)
    .toString()
    .padStart(2, '0')
export const shortDate = (ms: number) =>
  new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
export const sens = (value: number) => value.toFixed(3)

// Deterministic illustration. These sessions are never written to the database.
function sample(
  index: number,
  sensitivity: number,
  count: number,
  over: number,
  under: number,
): Session {
  let seed = 497 + index
  const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
  const bell = () => rand() + rand() + rand() - 1.5
  const outcomes = Array.from({ length: count }, (_, i): AimEvent['outcome'] =>
    i < over ? 'over' : i < over + under ? 'under' : 'accurate',
  )
  for (let i = count - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    ;[outcomes[i], outcomes[j]] = [outcomes[j], outcomes[i]]
  }
  const duration = 842 + index * 54
  const events = outcomes.map((outcome, i): AimEvent => {
    const direction = rand() > 0.49 ? 'right' : 'left'
    const good = outcome === 'accurate'
    const sign = (direction === 'right' ? 1 : -1) * (outcome === 'over' ? 1 : -1)
    return {
      time: ((i + 0.3 + rand() * 0.5) * duration) / count,
      direction,
      outcome,
      x: good ? bell() * 0.009 : sign * (0.009 + rand() ** 1.5 * 0.034),
      y: bell() * (good ? 0.014 : 0.031),
      reactionMs: Math.round(218 + bell() * 71),
      flickMs: Math.round(161 + bell() * 50),
      smoothness: Math.min(100, Math.round((good ? 84 : 71) + bell() * 15)),
      tracking: Math.round((good ? 81 : 65) + bell() * 12),
      corrections: Math.round(rand() * 2),
      jitter: Math.round((good ? 7 : 14) + rand() * 24),
      placement: 1 + rand() * 3,
    }
  })
  return {
    ...defaults,
    id: 'demo' + index,
    date: Date.UTC(2026, 2, 19 - index, 18),
    demo: true,
    name: 'Deathmatch ' + (4 - index),
    sensitivity,
    events,
    duration,
  }
}
export const demo = [
  sample(0, 0.32, 347, 132, 49),
  sample(1, 0.32, 218, 79, 30),
  sample(2, 0.31, 196, 62, 39),
  sample(3, 0.3, 162, 49, 37),
]

// Read three short slices, including the tail, to recognize a re-selected recording
// without loading a large file into memory. This is a duplicate guard, not authentication.
export async function fingerprint(file: File) {
  const size = 64 * 1024
  const chunks = [0, Math.floor(file.size / 2), Math.max(0, file.size - size)].map((i) =>
    file.slice(i, i + size),
  )
  const hash = await crypto.subtle.digest('SHA-256', await new Blob(chunks).arrayBuffer())
  return (
    file.size + '-' + Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, '0')).join('')
  )
}

export function sessions(change?: Session | string) {
  return new Promise<Session[]>((resolve, reject) => {
    const req = indexedDB.open('optisense', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('sessions', { keyPath: 'id' })
    req.onerror = () => reject(req.error)
    req.onsuccess = () => {
      const db = req.result
      const tx = db.transaction('sessions', change ? 'readwrite' : 'readonly')
      const store = tx.objectStore('sessions')
      if (typeof change === 'string') store.delete(change)
      else if (change) store.put(change)
      const result = store.getAll()
      tx.oncomplete = () => resolve(result.result.sort((a, b) => b.date - a.date))
      tx.onabort = () => reject(tx.error)
      db.close()
    }
  })
}
