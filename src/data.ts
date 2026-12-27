import type { Session, Settings } from './types'

export const recordingTypes = 'video/*,.mp4,.mkv,.webm,.mov'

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

// Mouse settings are illustrative. The match clip supplies the footage and timing.
export const sampleSettings: Settings = {
  ...defaults,
  mode: 'Competitive',
  color: 'yellow',
  quality: 'full',
}

export const drillSettings: Settings = {
  ...defaults,
  quality: 'balanced',
  mode: 'Practice range',
  width: 960,
  height: 540,
}

export const labels = { accurate: 'Accurate', over: 'Overflick', under: 'Underflick' }
export const colors = { accurate: '#b7f769', over: '#ff806e', under: '#6dc9ec' }
export const clock = (seconds: number) =>
  Math.floor(seconds / 60)
    .toString()
    .padStart(2, '0') +
  ':' +
  Math.floor(seconds % 60)
    .toString()
    .padStart(2, '0')
export function preciseClock(seconds: number) {
  const ms = Math.round(seconds * 1000)
  return clock(ms / 1000) + '.' + String(ms % 1000).padStart(3, '0')
}

export const shortDate = (ms: number) =>
  new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
export const sens = (value: number) => value.toFixed(3)

// Valorant turns 0.07 degrees per mouse count at sensitivity 1.
export const edpi = (s: Pick<Settings, 'dpi' | 'sensitivity'>) => s.dpi * s.sensitivity
export const cm360 = (s: Pick<Settings, 'dpi' | 'sensitivity'>) => (360 / (0.07 * edpi(s))) * 2.54
export const reach = (s: Pick<Settings, 'dpi' | 'sensitivity'>) =>
  `${Number(edpi(s).toFixed(1))} eDPI · ${cm360(s).toFixed(1)} cm/360`

// Sort by when the clip was made. Several imported together share an analysis date.
export const playedAt = (s: Session) => s.recorded ?? s.date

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

/** Guests share one history. Each signed-in account gets its own copy on this device. */
export const storeName = (uid?: string) => (uid ? 'optisense-' + uid : 'optisense')

/** Read the history, after saving sessions or deleting one by ID. */
export function sessions(
  change?: Session | Session[] | string,
  store = storeName(),
  insertOnly = false,
) {
  return new Promise<Session[]>((resolve, reject) => {
    const req = indexedDB.open(store, 1)
    req.onupgradeneeded = () => req.result.createObjectStore('sessions', { keyPath: 'id' })
    req.onerror = () => reject(req.error)
    req.onblocked = () => {
      // An open request cannot be cancelled. If it succeeds later, don't
      // apply a change the caller has already been told failed.
      req.onsuccess = () => req.result.close()
      reject(new Error('History is blocked by another open window.'))
    }
    req.onsuccess = () => {
      const db = req.result
      let tx: IDBTransaction | undefined
      try {
        tx = db.transaction('sessions', change ? 'readwrite' : 'readonly')
        tx.onerror = tx.onabort = (event) => {
          // A failed request bubbles before the transaction gets its own error.
          const request = event.target as IDBRequest | IDBTransaction | null
          reject(request?.error ?? tx?.error ?? new Error('History transaction failed.'))
        }
        const table = tx.objectStore('sessions')
        if (typeof change === 'string') table.delete(change)
        else if (change) {
          for (const row of [change].flat()) {
            // A recording might have been saved in another tab during the scan.
            if (insertOnly) table.add(row)
            else table.put(row)
          }
        }
        const result = table.getAll()
        tx.oncomplete = () => resolve(result.result)
        // All requests are queued. Start the write commit before an immediate
        // reload can interrupt the round trip for getAll's success event.
        if (change) tx.commit?.()
      } catch (error) {
        reject(error)
        // A write may already be queued when getAll() throws.
        tx?.abort()
      } finally {
        db.close()
      }
    }
  }).then((rows) => rows.sort((a, b) => b.date - a.date))
}

/** Forget an account's copy on this device. The online copy is separate. */
export function dropStore(uid: string) {
  return new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(storeName(uid))
    req.onsuccess = req.onerror = req.onblocked = () => resolve()
  })
}
