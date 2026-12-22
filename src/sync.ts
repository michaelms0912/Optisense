import { changedAt, cleanProfile } from './backup'
import { TooLarge } from './pack'
import type { Session, Settings, Trial } from './types'

export type Cursor = [seconds: number, nanoseconds: number]
export interface Profile {
  settings?: Settings
  trial?: Trial
  updated: number
}
/** A change from the account. No session means it was deleted or cannot be read. */
export interface Row {
  id: string
  updated: number
  session?: Session
  deleted?: boolean
}
export interface Remote {
  /** Yield pages of changes in the order the server received them. */
  changes(after?: Cursor): AsyncIterable<{ rows: Row[]; cursor: Cursor }>
  put(session: Session, updated: number): Promise<void>
  remove(id: string, updated: number): Promise<void>
  profile(): Promise<Profile | undefined>
  saveProfile(profile: Profile): Promise<void>
}
export interface Local {
  read(): Promise<Session[]>
  put(sessions: Session[]): Promise<unknown>
  remove(id: string): Promise<unknown>
}
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
// Older versions recorded just a timestamp. A new save also records its intent
// so an empty local read during the first write never looks like a deletion.
type Mark = number | { put: number }
const markedAt = (mark: Mark) => (typeof mark === 'number' ? mark : mark.put)
interface State {
  cursor?: Cursor
  pending: Record<string, Mark> // changed here, not saved to the account yet
  large: Record<string, number> // too big for the account
}

/**
 * Keeps this device's history and the account in step. Every change lands on
 * this device first, so playing offline loses nothing. The newest edit of a
 * session wins when two devices changed the same one.
 */
export class Sync {
  private active?: Promise<void>
  private again = false
  private closed = false

  constructor(
    private readonly uid: string,
    private readonly remote: Remote,
    private readonly local: Local,
    private readonly store: Store,
  ) {}

  // Read fresh each time. Another tab may have changed it.
  private state(): State {
    try {
      const saved = JSON.parse(this.store.getItem('sync:' + this.uid) ?? '{}')
      // Corrupt bookkeeping must not block opening history or turn invalid
      // entries into deletions. Retain independent changes that are intact.
      const { pending, large, cursor } = saved
      const state: State = { pending: {}, large: {} }
      if (pending && typeof pending === 'object' && !Array.isArray(pending)) {
        for (const [id, mark] of Object.entries(pending)) {
          if (typeof mark === 'number' && Number.isFinite(mark)) state.pending[id] = mark
          else if (
            mark &&
            typeof mark === 'object' &&
            'put' in mark &&
            typeof mark.put === 'number' &&
            Number.isFinite(mark.put)
          )
            state.pending[id] = { put: mark.put }
        }
      }
      if (large && typeof large === 'object' && !Array.isArray(large)) {
        for (const [id, time] of Object.entries(large))
          if (typeof time === 'number' && Number.isFinite(time)) state.large[id] = time
      }
      if (Array.isArray(cursor) && cursor.length === 2 && cursor.every(Number.isSafeInteger))
        state.cursor = [cursor[0], cursor[1]]
      return state
    } catch {
      return { pending: {}, large: {} }
    }
  }
  private update(change: (state: State) => void) {
    if (this.closed) return
    const state = this.state()
    change(state)
    this.store.setItem('sync:' + this.uid, JSON.stringify(state))
  }

  /**
   * Remember a change until the account has it. Call before writing it locally,
   * so a crash can't lose it. The result undoes the mark if that write fails.
   */
  mark(id: string, updated: number, action?: 'put'): () => void {
    const prior = this.state()
    const before = prior.pending[id]
    const oversized = prior.large[id]
    this.update((state) => {
      state.pending[id] = action === 'put' ? { put: updated } : updated
      delete state.large[id]
    })
    return () =>
      this.update((state) => {
        if (state.pending[id] === undefined || markedAt(state.pending[id]) !== updated) return
        if (before === undefined) delete state.pending[id]
        else state.pending[id] = before
        if (oversized !== undefined) state.large[id] = oversized
      })
  }

  /** After a restart, settle marks whose local write never happened. */
  async recover() {
    const saved = new Map((await this.local.read()).map((s) => [s.id, s]))
    this.update((state) => {
      for (const [id, mark] of Object.entries(state.pending)) {
        const session = saved.get(id)
        if (session) state.pending[id] = { put: changedAt(session) }
        else if (typeof mark !== 'number') delete state.pending[id]
      }
    })
  }

  get waiting() {
    return Object.keys(this.state().pending).length + (this.readProfile().pending ? 1 : 0)
  }
  get large() {
    return Object.keys(this.state().large).length
  }

  private readProfile(): { profile: Profile; pending?: boolean } {
    try {
      const value = JSON.parse(this.store.getItem('profile:' + this.uid) ?? '{}')
      const profile = cleanProfile(value, value?.updated)
      if (profile) return { profile, pending: value.pending === true }
    } catch {
      // A fresh copy can still be fetched from the account.
    }
    return { profile: { updated: 0 } }
  }
  profile() {
    return this.readProfile().profile
  }
  saveProfile(profile: Profile, pending = true) {
    this.store.setItem('profile:' + this.uid, JSON.stringify({ ...profile, pending }))
  }

  /** Finish the request in progress, then leave the account alone. */
  async stop() {
    this.closed = true
    await this.active?.catch(() => {})
  }
  resume() {
    this.closed = false
  }
  /** Stop, then remove this account's bookkeeping from the device. */
  async forget() {
    await this.stop()
    this.store.removeItem('sync:' + this.uid)
    this.store.removeItem('profile:' + this.uid)
  }

  /** Run now, or once more after the current pass if changes arrived meanwhile. */
  run(): Promise<void> {
    if (this.closed) return Promise.resolve()
    if (this.active) {
      this.again = true
      return this.active
    }
    this.active = (async () => {
      try {
        do {
          this.again = false
          await this.pull()
          await this.push()
          if (!this.closed) await this.syncProfile()
        } while (this.again && !this.closed)
      } finally {
        this.active = undefined
      }
    })()
    return this.active
  }

  private async pull() {
    for await (const { rows, cursor } of this.remote.changes(this.state().cursor)) {
      if (this.closed) return
      const saved = new Map((await this.local.read()).map((s) => [s.id, s]))
      const accepted: Session[] = []
      const settled: Row[] = []
      for (const row of rows) {
        const { pending, large } = this.state()
        const mark = pending[row.id]
        const waiting = mark === undefined ? large[row.id] : markedAt(mark)
        // An unsent local change only yields to a newer one.
        if (waiting !== undefined && waiting > row.updated) continue
        const match = saved.get(row.id)
        if (row.deleted) {
          if (match) await this.local.remove(row.id)
        } else if (!row.session) continue
        else if (!match || changedAt(match) !== row.updated) accepted.push(row.session)
        settled.push(row)
      }
      if (accepted.length) await this.local.put(accepted)
      this.update((state) => {
        for (const row of settled) {
          // Keep a mark made while this page was being saved.
          const mark = state.pending[row.id]
          if (mark !== undefined && markedAt(mark) <= row.updated) delete state.pending[row.id]
          if (state.large[row.id] <= row.updated) delete state.large[row.id]
        }
        state.cursor = cursor
      })
    }
  }

  private async push() {
    const { pending } = this.state()
    if (!Object.keys(pending).length) return
    const saved = new Map((await this.local.read()).map((s) => [s.id, s]))
    for (const [id, mark] of Object.entries(pending)) {
      if (this.closed) return
      const session = saved.get(id)
      const updated = markedAt(mark)
      // Marked, but the local write hasn't landed yet. Its own save follows up.
      if (session ? changedAt(session) !== updated : typeof mark !== 'number') continue
      let large = false
      try {
        if (session) await this.remote.put(session, updated)
        else await this.remote.remove(id, updated)
      } catch (error) {
        if (!(error instanceof TooLarge)) throw error
        large = true
      }
      this.update((state) => {
        if (state.pending[id] === undefined || markedAt(state.pending[id]) !== updated) return
        delete state.pending[id]
        if (large) state.large[id] = updated
      })
    }
  }

  private async syncProfile() {
    const remote = await this.remote.profile()
    if (this.closed) return
    const { profile: mine, pending } = this.readProfile()
    if (remote && remote.updated > mine.updated) return this.saveProfile(remote, false)
    if (mine.updated > (remote?.updated ?? 0)) await this.remote.saveProfile(mine)
    // A newer edit may have been made while this upload was in flight.
    if (pending && !this.closed && this.profile().updated === mine.updated) this.saveProfile(mine, false)
  }
}
