import { useCallback, useEffect, useRef, useState } from 'react'
import type { Account } from './cloud'
import { changedAt, cleanSettings, cleanTrial, mergeBackup } from './backup'
import { defaults, dropStore, sessions, storeName } from './data'
import { Sync } from './sync'
import type { Session, Settings, Trial } from './types'

type Cloud = typeof import('./cloud')

/** Whether this build has accounts at all. The desktop page doesn't. */
export const hasAccounts = __WEB__ && __FIREBASE__ !== null

let module: Promise<Cloud> | undefined
export function loadCloud(): Promise<Cloud> {
  if (!hasAccounts) return Promise.reject(new Error('Accounts are not available.'))
  module ??= import('./cloud').catch((error) => {
    // Allow another attempt after a dropped connection.
    module = undefined
    throw error
  })
  return module
}

const REMEMBER = 'signed-in'
function read(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null')
  } catch {
    return null
  }
}

/** The signed-in player. Google is only contacted once someone asks to sign in. */
export function useAccount() {
  const [account, setAccount] = useState<Account>()
  const [ready, setReady] = useState(() => !hasAccounts || !read(REMEMBER))
  const [cloud, setCloud] = useState<Cloud>()
  const [failed, setFailed] = useState(false)
  const connect = useCallback(async () => setCloud(await loadCloud()), [])
  useEffect(() => {
    if (ready) return
    connect().catch(() => {
      setFailed(true)
      setReady(true)
    })
  }, [])
  useEffect(
    () =>
      cloud?.watchAccount((next) => {
        try {
          if (next) localStorage.setItem(REMEMBER, '1')
          else localStorage.removeItem(REMEMBER)
        } catch {
          // Signing in still works for this visit.
        }
        // Firebase reports the same person again when a token renews.
        setAccount((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next))
        setReady(true)
      }),
    [cloud],
  )
  return { account, setAccount, ready, cloud, connect, failed }
}

export type Status = 'saved' | 'syncing' | 'offline' | 'error'
const DELAY = 1200
const STALE = 60000
const RETRY = 30000

const same = (a: Session[], b: Session[]) =>
  a.length === b.length && a.every((s, i) => s.id === b[i].id && changedAt(s) === changedAt(b[i]))

/** History and defaults for the current player, kept on this device and in their account. */
export function useLibrary(
  ready: boolean,
  account: Account | undefined,
  cloud: Cloud | undefined,
  notify: (message: string) => void,
) {
  const uid = account?.uid
  const owner = storeName(uid)
  // Loading the sign-in dialog alone should not reset the guest library.
  const accountCloud = uid ? cloud : undefined
  const [past, setPast] = useState<Session[]>([])
  const [settings, setSettings] = useState<Settings>(defaults)
  const [trial, setTrial] = useState<Trial>()
  const [loading, setLoading] = useState(true)
  const [status, setStatus] = useState<Status>('saved')
  const [large, setLarge] = useState(0)
  // Long scans outlive a render, so saving always reads the latest of these.
  const live = useRef<{
    store: string
    sync?: Sync
    past: Session[]
    temporary: Set<string>
    timer?: number
    last: number
  }>({
    store: storeName(),
    past: [],
    temporary: new Set(),
    last: 0,
  })
  const currentOwner = () => live.current.store === owner
  const ensureOwner = () => {
    if (!currentOwner()) throw new DOMException('The active account changed.', 'AbortError')
  }
  const show = (rows: Session[]) => {
    live.current.past = rows
    setPast(rows)
  }

  // A quick second edit can be on screen before the first one is stored.
  const latest = (rows: Session[]) => {
    const shown = new Map(live.current.past.map((s) => [s.id, s]))
    const saved = rows.map((row) => {
      const match = shown.get(row.id)
      shown.delete(row.id)
      return match && changedAt(match) > changedAt(row) ? match : row
    })
    // A successful write or sync returns only the rows present on disk.
    // Keep other unsaved analyses available for review and export.
    const extra = [...shown.values()].filter((s) => live.current.temporary.has(s.id))
    return extra.length ? [...saved, ...extra].sort((a, b) => b.date - a.date) : saved
  }

  async function syncNow() {
    const { sync, store } = live.current
    if (!sync) return
    window.clearTimeout(live.current.timer)
    setStatus('syncing')
    const current = () => live.current.sync === sync
    let next: Status = 'saved'
    try {
      await sync.run()
      if (current()) live.current.last = performance.now()
    } catch (error) {
      console.warn('Sync failed', error)
      next = navigator.onLine ? 'error' : 'offline'
    }
    if (!current()) return
    const stored = await sessions(undefined, store).catch(() => undefined)
    if (!current()) return
    const rows = stored && latest(stored)
    if (rows && !same(rows, live.current.past)) show(rows)
    const profile = sync.profile()
    setSettings((prev) => profile.settings ?? prev)
    setTrial(profile.trial)
    setLarge(sync.large)
    setStatus(next === 'saved' && sync.waiting ? 'syncing' : next)
    // Coming back online also retries. This covers a busy or unreachable server.
    if (next !== 'saved') live.current.timer = window.setTimeout(() => void syncNow(), RETRY)
  }
  function schedule() {
    if (!live.current.sync) return
    setStatus('syncing')
    window.clearTimeout(live.current.timer)
    live.current.timer = window.setTimeout(() => void syncNow(), DELAY)
  }

  useEffect(() => {
    if (!ready || (uid && !accountCloud)) return
    let current = true
    const store = storeName(uid)
    const sync =
      uid && accountCloud
        ? new Sync(
            uid,
            accountCloud.remote(uid),
            {
              read: () => sessions(undefined, store),
              put: (rows) => sessions(rows, store),
              remove: (id) => sessions(id, store),
            },
            localStorage,
          )
        : undefined
    live.current = { store, sync, past: [], temporary: new Set(), last: 0 }
    setPast([])
    setStatus('saved')
    setLarge(0)
    setLoading(true)
    void (async () => {
      const guest = cleanSettings(read('settings')) ?? defaults
      try {
        await sync?.recover()
        const rows = await sessions(undefined, store)
        if (current) show(rows)
      } catch {
        if (current) notify('History unavailable. Check storage permissions.')
      }
      if (!current) return
      const profile = sync?.profile()
      setSettings((profile ? cleanSettings(profile.settings ?? guest) : undefined) ?? guest)
      setTrial(cleanTrial(profile ? profile.trial : read('trial')))
      setLarge(sync?.large ?? 0)
      setLoading(false)
      void syncNow()
    })()
    const online = () => void syncNow()
    const visible = () => {
      if (!document.hidden && performance.now() - live.current.last > STALE) void syncNow()
    }
    window.addEventListener('online', online)
    document.addEventListener('visibilitychange', visible)
    return () => {
      current = false
      void sync?.stop()
      window.clearTimeout(live.current.timer)
      window.removeEventListener('online', online)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [ready, uid, accountCloud])

  /**
   * Save sessions here first, then to the account. Rejects if this device can't
   * store them. Eager changes show at once and stay on screen even then.
   */
  async function put(rows: Session[], { touch = true, eager = false, insertOnly = false } = {}) {
    ensureOwner()
    const { store, sync, past, temporary } = live.current
    const stamped = rows.map((s) => {
      const before = past.find((p) => p.id === s.id)
      // Never go backwards, even if the computer's clock did.
      const updated = touch ? Math.max(Date.now(), before ? changedAt(before) + 1 : 0) : changedAt(s)
      return { ...s, updated }
    })
    if (eager) show(past.map((row) => stamped.find((s) => s.id === row.id) ?? row))
    const undo: (() => void)[] = []
    try {
      if (sync) for (const s of stamped) undo.push(sync.mark(s.id, s.updated, 'put'))
      const fresh = insertOnly || (stamped.length === 1 && temporary.has(stamped[0].id))
      const saved = await sessions(stamped, store, fresh)
      for (const s of stamped) temporary.delete(s.id)
      if (currentOwner()) show(latest(saved))
    } catch (error) {
      undo.forEach((run) => run?.())
      throw error
    }
    ensureOwner()
    schedule()
    return stamped
  }
  async function remove(id: string) {
    ensureOwner()
    const { store, sync, past, temporary } = live.current
    if (temporary.delete(id)) {
      show(past.filter((row) => row.id !== id))
      return
    }
    const before = past.find((p) => p.id === id)
    const undo = sync?.mark(id, Math.max(Date.now(), before ? changedAt(before) + 1 : 0))
    try {
      await sessions(id, store)
    } catch (error) {
      undo?.()
      throw error
    }
    ensureOwner()
    show(live.current.past.filter((row) => row.id !== id))
    schedule()
  }
  /** Keep a session in memory when this device refuses to store it. */
  const hold = (session: Session) => {
    ensureOwner()
    live.current.temporary.add(session.id)
    show([session, ...live.current.past.filter((s) => s.id !== session.id)])
  }

  function saveProfile(next: { settings?: Settings; trial?: Trial }) {
    const { sync } = live.current
    try {
      if (sync) {
        sync.saveProfile({ ...next, updated: Math.max(Date.now(), sync.profile().updated + 1) })
        schedule()
        return
      }
      localStorage.setItem('settings', JSON.stringify(next.settings))
      if (next.trial) localStorage.setItem('trial', JSON.stringify(next.trial))
      else localStorage.removeItem('trial')
    } catch {
      notify('Could not save defaults. Settings will reset after closing.')
    }
  }
  return {
    past,
    temporary: live.current.temporary,
    settings,
    trial,
    loading: loading || !currentOwner(),
    status,
    large,
    put,
    remove,
    hold,
    syncNow,
    saveSettings(next: Settings) {
      if (!currentOwner()) return
      setSettings(next)
      saveProfile({ settings: next, trial })
    },
    saveTrial(next?: Trial) {
      if (!currentOwner()) return
      setTrial(next)
      saveProfile({ settings, trial: next })
    },

    /** Recordings analyzed in this browser before signing in. */
    guests: () => sessions(),
    /** Move those into the account. The newest copy of each wins. */
    async adopt() {
      const rows = await sessions()
      ensureOwner()
      if (!uid || loading) throw new Error('Account history is still loading.')
      const { added, newer } = mergeBackup(live.current.past, rows)
      if (added.length + newer.length) await put([...added, ...newer], { touch: false })
      // They now belong to the account, so don't show them to the next person here.
      for (const row of rows) await sessions(row.id)
    },
    /** Changes that exist only on this device. */
    async unsaved() {
      const { sync } = live.current
      if (!sync) return 0
      if (sync.waiting) await syncNow()
      return sync.waiting + sync.large
    },
    /** Handles on the account's local copy that keep working after it signs out. */
    device(owner: string) {
      const { sync } = live.current
      return {
        stop: async () => sync?.stop(),
        resume: () => sync?.resume(),
        async forget() {
          await sync?.forget()
          await dropStore(owner)
          try {
            localStorage.removeItem(storeName(owner) + '.dashboard')
            localStorage.removeItem(storeName(owner) + '.retest')
          } catch {
            // Storage may be disabled on this device.
          }
        },
      }
    },
  }
}
