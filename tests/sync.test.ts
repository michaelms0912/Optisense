import assert from 'node:assert/strict'
import test from 'node:test'
import { TooLarge } from '../src/pack'
import { Sync, type Cursor, type Local, type Profile, type Remote, type Row } from '../src/sync'
import type { Session } from '../src/types'
import { id, session } from './helpers'

/** An in-memory account that numbers writes like the real server. */
function server() {
  const rows = new Map<string, Row & { synced: number }>()
  let clock = 0
  let profile: Profile | undefined
  const state = {
    offline: false,
    limit: Infinity,
    writes: 0,
    beforePut: undefined as (() => Promise<void>) | undefined,
  }
  const check = () => {
    if (state.offline) throw new Error('offline')
  }
  const remote: Remote = {
    async *changes(after) {
      check()
      let from = after?.[0] ?? 0
      for (;;) {
        const page = [...rows.values()]
          .filter((r) => r.synced > from)
          .sort((a, b) => a.synced - b.synced)
        if (!page.length) return
        const part = page.slice(0, 2)
        from = part[part.length - 1].synced
        yield { rows: structuredClone(part), cursor: [from, 0] as Cursor }
      }
    },
    async put(session, updated) {
      check()
      await state.beforePut?.()
      if (session.events.length > state.limit) throw new TooLarge()
      state.writes++
      rows.set(session.id, {
        id: session.id,
        updated,
        session: { ...session, updated },
        synced: ++clock,
      })
    },
    async remove(id, updated) {
      check()
      state.writes++
      rows.set(id, { id, updated, deleted: true, synced: ++clock })
    },
    async profile() {
      check()
      return profile
    },
    async saveProfile(next) {
      check()
      profile = next
    },
  }
  return { remote, rows, state }
}

function device(remote: Remote) {
  const saved = new Map<string, Session>()
  const memory = new Map<string, string>()
  const local: Local = {
    read: async () => [...saved.values()],
    put: async (list) => list.forEach((s) => saved.set(s.id, s)),
    remove: async (id) => saved.delete(id),
  }
  const store = {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => void memory.set(key, value),
    removeItem: (key: string) => void memory.delete(key),
  }
  const open = () => new Sync('me', remote, local, store)
  const sync = open()
  return {
    sync,
    open,
    saved,
    memory,
    names: () => [...saved.values()].map((s) => s.name).sort(),
    save(s: Session) {
      sync.mark(s.id, s.updated!)
      saved.set(s.id, s)
    },
    drop(id: string, updated: number) {
      sync.mark(id, updated)
      saved.delete(id)
    },
  }
}
const at = (n: number, updated: number, name = n + '.mp4') => session(n, { updated, name })

test('history, edits and deletions reach a second device', async () => {
  const { remote } = server()
  const a = device(remote)
  const b = device(remote)
  for (let n = 1; n <= 5; n++) a.save(at(n, 100 + n))
  await a.sync.run()
  assert.equal(a.sync.waiting, 0)
  await b.sync.run()
  assert.equal(b.saved.size, 5)
  b.save(at(2, 300, 'renamed'))
  b.drop(id(3), 301)
  await b.sync.run()
  await a.sync.run()
  assert.deepEqual(a.names(), b.names())
  assert.ok(a.names().includes('renamed') && a.saved.size === 4)
})

test('changes made offline wait and the newest edit of a session wins', async () => {
  const { remote, state } = server()
  const a = device(remote)
  const b = device(remote)
  a.save(at(1, 100))
  await a.sync.run()
  await b.sync.run()
  state.offline = true
  a.save(at(1, 200, 'older edit'))
  b.save(at(1, 300, 'newer edit'))
  a.drop(id(9), 210)
  await assert.rejects(a.sync.run(), /offline/)
  assert.equal(a.sync.waiting, 2)
  state.offline = false
  await b.sync.run()
  await a.sync.run()
  await b.sync.run()
  assert.deepEqual([a.names(), b.names()], [['newer edit'], ['newer edit']])
  assert.equal(a.sync.waiting, 0)
  // An edit newer than a deletion brings the session back everywhere.
  a.drop(id(1), 400)
  b.save(at(1, 500, 'kept'))
  await a.sync.run()
  await b.sync.run()
  await a.sync.run()
  assert.deepEqual([a.names(), b.names()], [['kept'], ['kept']])
})

test('a change saved during a sync is sent in the next pass, never as stale data', async () => {
  const { remote, rows, state } = server()
  const a = device(remote)
  a.save(at(1, 100))
  let once = true
  state.beforePut = async () => {
    if (!once) return
    once = false
    a.save(at(1, 200, 'second'))
    void a.sync.run()
  }
  await a.sync.run()
  assert.equal(rows.get(id(1))!.session!.name, 'second')
  assert.equal(rows.get(id(1))!.updated, 200)
  assert.equal(a.sync.waiting, 0)
  // Marked, but the write to this device is still in progress.
  a.sync.mark(id(1), 300)
  const writes = state.writes
  await a.sync.run()
  assert.equal(state.writes, writes)
  assert.equal(a.sync.waiting, 1)
  // If the tab closed at that point, a restart settles the mark.
  const restarted = a.open()
  await restarted.recover()
  await restarted.run()
  assert.equal(restarted.waiting, 0)
  assert.equal(rows.get(id(1))!.session!.name, 'second')
})

test('undoing a failed save keeps an earlier unsent change', async () => {
  const { remote } = server()
  const a = device(remote)
  a.save(at(1, 100))
  a.sync.mark(id(1), 200)()
  assert.equal(a.sync.waiting, 1)
  await a.sync.run()
  assert.equal(a.sync.waiting, 0)
  a.sync.mark(id(1), 300)()
  assert.equal(a.sync.waiting, 0)
})

test('an oversized session stays on the device without blocking the others', async () => {
  const { remote, rows, state } = server()
  const a = device(remote)
  state.limit = 24
  a.save({ ...at(1, 100), events: [...session(1).events, ...session(1).events] })
  a.save(at(2, 101))
  await a.sync.run()
  assert.equal(a.sync.waiting, 0)
  assert.equal(a.sync.large, 1)
  assert.equal(a.saved.size, 2)
  assert.deepEqual([...rows.keys()], [id(2)])
})

test('the newest profile wins and signing out forgets local state', async () => {
  const { remote } = server()
  const a = device(remote)
  const b = device(remote)
  a.sync.saveProfile({ updated: 10 })
  await a.sync.run()
  await b.sync.run()
  assert.equal(b.sync.profile().updated, 10)
  b.sync.saveProfile({ updated: 20 })
  await b.sync.run()
  await a.sync.run()
  assert.equal(a.sync.profile().updated, 20)
  // A sync still in progress must not bring data back after signing out.
  b.save(at(1, 30))
  await b.sync.run()
  const running = a.sync.run()
  await a.sync.forget()
  await running
  assert.equal(a.memory.size, 0)
  assert.equal(a.saved.size, 0)
})
