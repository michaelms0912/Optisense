import { changedAt } from './backup'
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
interface State {
  cursor?: Cursor
  pending: Record<string, number> // changed here, not saved to the account yet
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
      return { pending: {}, large: {}, ...saved }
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
  mark(id: string, updated: number): () => void {
    const before = this.state().pending[id]
    this.update((state) => {
      state.pending[id] = updated
      delete state.large[id]
    })
    return () =>
      this.update((state) => {
        if (state.pending[id] !== updated) return
        if (before === undefined) delete state.pending[id]
        else state.pending[id] = before
      })
  }

  /** After a restart, settle marks whose local write never happened. */
  async recover() {
    const saved = await this.local.read()
    this.update((state) => {
      for (const session of saved)
        if (state.pending[session.id] !== undefined) state.pending[session.id] = changedAt(session)
    })
  }

  get waiting() {
    return Object.keys(this.state().pending).length
  }
  get large() {
    return Object.keys(this.state().large).length
  }

  profile(): Profile {
    try {
      return { updated: 0, ...JSON.parse(this.store.getItem('profile:' + this.uid) ?? '{}') }
    } catch {
      return { updated: 0 }
    }
  }
  saveProfile(profile: Profile) {
    this.store.setItem('profile:' + this.uid, JSON.stringify(profile))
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
        const waiting = this.state().pending[row.id]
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
          if (state.pending[row.id] <= row.updated) delete state.pending[row.id]
        }
        state.cursor = cursor
      })
    }
  }

  private async push() {
    const { pending } = this.state()
    if (!Object.keys(pending).length) return
    const saved = new Map((await this.local.read()).map((s) => [s.id, s]))
    for (const [id, updated] of Object.entries(pending)) {
      if (this.closed) return
      const session = saved.get(id)
      // Marked, but the local write hasn't landed yet. Its own save follows up.
      if (session && changedAt(session) !== updated) continue
      let large = false
      try {
        if (session) await this.remote.put(session, updated)
        else await this.remote.remove(id, updated)
      } catch (error) {
        if (!(error instanceof TooLarge)) throw error
        large = true
      }
      this.update((state) => {
        if (state.pending[id] !== updated) return
        delete state.pending[id]
        if (large) state.large[id] = updated
      })
    }
  }

  private async syncProfile() {
    const remote = await this.remote.profile()
    if (this.closed) return
    const mine = this.profile()
    if (remote && remote.updated > mine.updated) this.saveProfile(remote)
    else if (mine.updated > (remote?.updated ?? 0)) await this.remote.saveProfile(mine)
  }
}
