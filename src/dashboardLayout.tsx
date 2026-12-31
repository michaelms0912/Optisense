import { useEffect, useState } from 'react'
import { storeName } from './data'
import { priorities, type Priority } from './optimizer'

export type Lock = { sensitivity: number; dpi: number }
interface Preferences {
  priority: Priority
  lock?: Lock
}

const defaults: Preferences = { priority: 'Balanced' }

export function readDashboard(value: string | null): Preferences {
  if (!value) return defaults
  try {
    const raw = JSON.parse(value)
    const { priority, lock } = raw
    return {
      priority:
        typeof priority === 'string' && Object.hasOwn(priorities, priority)
          ? (priority as Priority)
          : 'Balanced',
      lock:
        Number.isInteger(lock?.dpi) &&
        lock.dpi > 0 &&
        lock.dpi <= 100000 &&
        Number.isFinite(lock.sensitivity) &&
        lock.sensitivity >= 0.001 &&
        lock.sensitivity <= 10
          ? { sensitivity: lock.sensitivity, dpi: lock.dpi }
          : undefined,
    }
  } catch {
    return defaults
  }
}

// If local storage is unavailable the lock should still work across page changes.
const temporary = new Map<string, Preferences>()
function load(key: string) {
  const prefs = temporary.get(key)
  if (prefs) return prefs
  try {
    return readDashboard(localStorage.getItem(key))
  } catch {
    return defaults
  }
}

export function useDashboard(uid?: string) {
  const key = storeName(uid) + '.dashboard'
  const [prefs, set] = useState(() => load(key))
  useEffect(() => {
    set(load(key))
    const sync = (event: StorageEvent) => {
      if (!event.key || event.key === key) {
        temporary.delete(key)
        set(load(key))
      }
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [key])
  function save(change: Partial<Preferences>) {
    const next = { ...load(key), ...change }
    try {
      localStorage.setItem(key, JSON.stringify(next))
      temporary.delete(key)
    } catch {
      temporary.set(key, next)
    }
    set(next)
  }
  const warning = temporary.has(key) ? (
    <p role="alert">Changes will last until you reload. Storage is unavailable.</p>
  ) : null
  return { prefs, save, warning }
}
