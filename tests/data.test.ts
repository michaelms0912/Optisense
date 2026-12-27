import assert from 'node:assert/strict'
import test from 'node:test'
import { defaults, sessions } from '../src/data'

const clip = { ...defaults, id: 'a', name: 'a.mp4', date: 1, duration: 2, events: [] }

// Drive the request callbacks explicitly, including failure paths that are
// difficult to trigger reliably in a real browser.
function save(failAt?: 'transaction' | 'put' | 'getAll') {
  const calls: string[] = []
  function step(name: string) {
    calls.push(name)
    if (name === failAt) throw new Error(name)
  }
  const tx = {
    abort: () => step('abort'),
    commit: () => step('commit'),
    objectStore: () => ({
      put: () => step('put'),
      getAll() {
        step('getAll')
        return { result: [clip, { ...clip, id: 'b', date: 2 }] }
      },
    }),
  } as unknown as IDBTransaction
  const request = {
    result: {
      transaction() {
        step('transaction')
        return tx
      },
      close: () => step('close'),
    },
  } as unknown as IDBOpenDBRequest
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB')
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: { open: () => request } })
  try {
    const result = sessions(clip)
    return { result, calls, tx, request }
  } finally {
    if (previous) Object.defineProperty(globalThis, 'indexedDB', previous)
    else Reflect.deleteProperty(globalThis, 'indexedDB')
  }
}

test('synchronous history errors reject and roll back queued writes', async () => {
  for (const failure of ['transaction', 'put', 'getAll'] as const) {
    const { request, result, calls } = save(failure)
    request.onsuccess!(new Event('success'))
    await assert.rejects(result, { message: failure })
    const attempted = ['transaction', 'put', 'getAll']
    const expected = attempted.slice(0, attempted.indexOf(failure) + 1)
    if (failure !== 'transaction') expected.push('abort')
    assert.deepEqual(calls, [...expected, 'close'])
  }
})

test('a blocked open rejects and a late success closes without writing', async () => {
  const { request, result, calls } = save()
  request.onblocked!(new Event('blocked') as IDBVersionChangeEvent)
  await assert.rejects(result, /blocked/)
  request.onsuccess!(new Event('success'))
  assert.deepEqual(calls, ['close'])
})

test('either a transaction error or an abort settles the pending save', async () => {
  for (const event of ['onerror', 'onabort'] as const) {
    const { request, tx, result } = save()
    request.onsuccess!(new Event('success'))
    tx[event]!(new Event(event.slice(2)))
    await assert.rejects(result, /History transaction failed/)
  }
})

test('successful transactions return newest sessions first', async () => {
  const { request, tx, result, calls } = save()
  request.onsuccess!(new Event('success'))
  tx.oncomplete!(new Event('complete'))
  assert.deepEqual(
    (await result).map((row) => row.id),
    ['b', 'a'],
  )
  assert.deepEqual(calls, ['transaction', 'put', 'getAll', 'commit', 'close'])
})
