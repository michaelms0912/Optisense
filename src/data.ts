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
export const shortDate = (ms: number) =>
  new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
export const sens = (value: number) => value.toFixed(3)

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
        tx.onerror = tx.onabort = () => reject(tx?.error ?? new Error('History transaction failed.'))
        const store = tx.objectStore('sessions')
        if (typeof change === 'string') store.delete(change)
        else if (change) store.put(change)
        const result = store.getAll()
        tx.oncomplete = () => resolve(result.result)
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
