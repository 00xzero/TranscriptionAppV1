/**
 * @vitest-environment node
 *
 * Runs in the Node environment (not jsdom) so `fake-indexeddb` has the
 * `structuredClone`, `Blob`, and `DOMException` globals it relies on.
 */
import { afterEach, beforeEach, describe, expect, type Mock, test, vi } from 'vitest'
import 'fake-indexeddb/auto'
import { FakeSessionLock } from '@/lib/recording/lock'
import { IDBFactory } from 'fake-indexeddb'

import {
  IndexedDBSessionPersistence,
  InMemorySessionPersistence,
  type SessionPersistence,
} from '@/lib/recording/persistence'
import { sweepExpiredSessions, SESSION_MAX_AGE_MS } from '@/lib/recording/persistence/gc'
import {
  PersistedSessionSchema,
  type PersistedSession,
} from '@/lib/recording/persistence/types'
import { SessionWriteQueue } from '@/lib/recording/persistence/writeQueue'
import { DEFAULT_TRANSCRIPTION_OPTIONS } from '@/contracts/transcription-options'

function makeSession(
  sessionId: string,
  overrides: Partial<PersistedSession> = {}
): PersistedSession {
  return {
    sessionId,
    userId: null,
    uploadIntentId: null,
    projectId: null,
    title: 'Test',
    generatedTitle: null,
    keyTerms: ['alpha'],
    transcriptionOptions: DEFAULT_TRANSCRIPTION_OPTIONS,
    codecMime: 'audio/webm;codecs=opus',
    codecExtension: 'webm',
    deviceId: 'mic-1',
    createdAt: 1_000,
    startedAt: 1_000,
    lastResumeAt: 1_000,
    pausedAccumulatedMs: 0,
    bytesSoFar: 0,
    lastChunkSeq: null,
    lastChunkReceivedAt: null,
    phase: 'capturing',
    armed: true,
    failureReason: null,
    ...overrides,
  }
}

async function blobBytes(blob: Blob): Promise<number[]> {
  return Array.from(new Uint8Array(await blob.arrayBuffer()))
}

describe('IndexedDBSessionPersistence', () => {
  beforeEach(() => {
    // Fresh database per test for isolation.
    indexedDB = new IDBFactory()
  })

  test.each(['getSession', 'listChunkSeqs', 'readChunks'] as const)('%s cancellation settles without onabort and leaves shared connection usable', async method => {
    const store = new IndexedDBSessionPersistence()
    await store.putSession(makeSession('s1'))
    const db = await (store as unknown as { dbPromise: Promise<IDBDatabase> }).dbPromise
    const close = vi.spyOn(db, 'close')
    const stalled = { abort: vi.fn(), objectStore: () => ({
      get: () => ({}), getAllKeys: () => ({}), getAll: () => ({}),
    }), onabort: null as (() => void) | null }
    const transactions = vi.spyOn(db, 'transaction').mockReturnValueOnce(stalled as never)
    const signal = new AbortController()
    const reading = store[method]('s1', signal.signal)
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve()
    signal.abort()
    await expect(reading).rejects.toHaveProperty('name', 'AbortError')
    expect(stalled.abort).toHaveBeenCalledTimes(1)
    expect(close).not.toHaveBeenCalled()
    expect(await store.getSession('s1')).toEqual(makeSession('s1'))
    expect(transactions).toHaveBeenCalledTimes(2)
    stalled.onabort?.()
    await Promise.resolve()
    expect(close).not.toHaveBeenCalled()
  })

  test('canceled shared connection wait does not close or reset it or start a late transaction', async () => {
    const store = new IndexedDBSessionPersistence()
    await store.putSession(makeSession('s1'))
    const internals = store as unknown as { dbPromise: Promise<IDBDatabase> }
    const db = await internals.dbPromise
    const gate = Promise.withResolvers<IDBDatabase>()
    internals.dbPromise = gate.promise
    const close = vi.spyOn(db, 'close'); const transactions = vi.spyOn(db, 'transaction')
    const controller = new AbortController()
    const canceled = store.readChunks('s1', controller.signal)
    await Promise.resolve(); controller.abort()
    await expect(canceled).rejects.toHaveProperty('name', 'AbortError')
    const next = store.getSession('s1')
    gate.resolve(db)
    expect(await next).toEqual(makeSession('s1'))
    expect(transactions).toHaveBeenCalledTimes(1)
    expect(close).not.toHaveBeenCalled()
    expect(internals.dbPromise).toBe(gate.promise)
  })

  test('persists and reads back a session row', async () => {
    const store = new IndexedDBSessionPersistence()
    const record = makeSession('s1', { projectId: 'project-1' })
    await store.putSession(record)

    expect(await store.getSession('s1')).toEqual(record)
    expect(await store.listSessions()).toEqual([record])
    expect(await store.getSession('missing')).toBeNull()
  })

  test('defaults legacy session rows without a project id to Unfiled', () => {
    const { projectId: _projectId, ...legacy } = makeSession('legacy')

    expect(PersistedSessionSchema.parse(legacy).projectId).toBeNull()
  })

  test('gives legacy session rows without transcription options the defaults', () => {
    const { transcriptionOptions: _options, ...legacy } = makeSession('legacy')

    expect(PersistedSessionSchema.parse(legacy).transcriptionOptions).toEqual(DEFAULT_TRANSCRIPTION_OPTIONS)
  })

  test('gives session rows saved before the engine could be chosen Deepgram, keeping their options', () => {
    const options = { language: 'pt', detect_speakers: false, keep_filler_words: false, mask_profanity: true }
    const legacy = { ...makeSession('legacy'), transcriptionOptions: options }

    expect(PersistedSessionSchema.parse(legacy).transcriptionOptions).toEqual({ ...options, engine: 'deepgram' })
  })

  test('patchSession merges into an existing row', async () => {
    const store = new IndexedDBSessionPersistence()
    await store.putSession(makeSession('s1'))

    await store.patchSession('s1', { bytesSoFar: 42, lastChunkSeq: 2, phase: 'uploading' })

    const updated = await store.getSession('s1')
    expect(updated?.bytesSoFar).toBe(42)
    expect(updated?.lastChunkSeq).toBe(2)
    expect(updated?.phase).toBe('uploading')
  })

  test.each([
    ['IndexedDB', () => new IndexedDBSessionPersistence()],
    ['InMemory', () => new InMemorySessionPersistence()],
  ])('%s patchSession ignores explicit undefined fields', async (_name, makeStore) => {
    const store = makeStore() as SessionPersistence
    await store.putSession(makeSession('s1', { title: 'Original title' }))

    await store.patchSession('s1', {
      title: undefined as never,
      bytesSoFar: 42,
    })

    const updated = await store.getSession('s1')
    expect(updated?.title).toBe('Original title')
    expect(updated?.bytesSoFar).toBe(42)
  })

  test('stores chunks as raw blobs and reads them back in seq order', async () => {
    const store = new IndexedDBSessionPersistence()
    await store.putSession(makeSession('s1'))
    // Insert out of order to prove seq ordering on read.
    await store.putChunk('s1', 2, new Blob([new Uint8Array([20, 21])]))
    await store.putChunk('s1', 0, new Blob([new Uint8Array([0, 1])]))
    await store.putChunk('s1', 1, new Blob([new Uint8Array([10, 11])]))

    expect(await store.listChunkSeqs('s1')).toEqual([0, 1, 2])

    const chunks = await store.readChunks('s1')
    expect(chunks).toHaveLength(3)
    expect(chunks[0]).toBeInstanceOf(Blob)
    expect(await blobBytes(chunks[0])).toEqual([0, 1])
    expect(await blobBytes(chunks[1])).toEqual([10, 11])
    expect(await blobBytes(chunks[2])).toEqual([20, 21])
  })

  test('chunks are scoped per session', async () => {
    const store = new IndexedDBSessionPersistence()
    await store.putSession(makeSession('s1'))
    await store.putSession(makeSession('s2'))
    await store.putChunk('s1', 0, new Blob([new Uint8Array([1])]))
    await store.putChunk('s2', 0, new Blob([new Uint8Array([2])]))
    await store.putChunk('s2', 1, new Blob([new Uint8Array([3])]))

    expect(await store.listChunkSeqs('s1')).toEqual([0])
    expect(await store.listChunkSeqs('s2')).toEqual([0, 1])
  })

  test('deleteSession cascades to the row and all chunks', async () => {
    const store = new IndexedDBSessionPersistence()
    await store.putSession(makeSession('s1'))
    await store.putSession(makeSession('s2'))
    await store.putChunk('s1', 0, new Blob([new Uint8Array([1])]))
    await store.putChunk('s1', 1, new Blob([new Uint8Array([2])]))
    await store.putChunk('s2', 0, new Blob([new Uint8Array([3])]))

    await store.deleteSession('s1')

    expect(await store.getSession('s1')).toBeNull()
    expect(await store.listChunkSeqs('s1')).toEqual([])
    // The other session is untouched.
    expect(await store.getSession('s2')).not.toBeNull()
    expect(await store.listChunkSeqs('s2')).toEqual([0])
  })

  test('keeps an accepted deletion running when its caller stops waiting', async () => {
    const store = new IndexedDBSessionPersistence()
    await store.putSession(makeSession('s1'))
    await store.putChunk('s1', 0, new Blob([new Uint8Array([1])]))
    const controller = new AbortController()
    const accepted = Promise.withResolvers<void>()
    const canDelete = vi.fn(() => { accepted.resolve(); return true })

    const deletion = store.deleteSession('s1', canDelete, controller.signal)
    await accepted.promise
    expect(canDelete).toHaveBeenCalledTimes(1)
    controller.abort()

    await expect(deletion).resolves.toBeUndefined()
    expect(store.isDeleting('s1')).toBe(false)
    expect(await store.getSession('s1')).toBeNull()
    expect(await store.listChunkSeqs('s1')).toEqual([])
  })

  test('rejects a deletion canceled before it starts and leaves the audio intact', async () => {
    const store = new IndexedDBSessionPersistence()
    await store.putSession(makeSession('s1'))
    await store.putChunk('s1', 0, new Blob([new Uint8Array([1])]))
    const controller = new AbortController()
    controller.abort()
    await expect(store.deleteSession('s1', undefined, controller.signal)).rejects.toHaveProperty('name', 'AbortError')
    expect(store.isDeleting('s1')).toBe(false)
    expect(await store.listChunkSeqs('s1')).toEqual([0])
  })

  test('checks the account guard before accepting the first batch', async () => {
    const store = new IndexedDBSessionPersistence()
    await store.putSession(makeSession('s1'))
    await store.putChunk('s1', 0, new Blob([new Uint8Array([1])]))
    await expect(store.deleteSession('s1', () => false)).rejects.toThrow('no longer available')
    expect(await store.getSession('s1')).not.toBeNull()
    expect(await store.listChunkSeqs('s1')).toEqual([0])
  })

  test('commits ascending batches of at most five chunks and removes the session row last', async () => {
    const store = new IndexedDBSessionPersistence()
    await store.putSession(makeSession('s1'))
    await Promise.all(Array.from({ length: 43 }, (_, seq) => store.putChunk('s1', seq, new Blob(['audio']))))
    const remove = vi.spyOn(IDBObjectStore.prototype, 'delete')
    const keys = vi.spyOn(IDBObjectStore.prototype, 'getAllKeys')
    const deletion = store.deleteSession('s1')
    expect(store.isDeleting('s1')).toBe(true)
    expect(store.deleteSession('s1')).toBe(deletion)
    await deletion
    expect(remove.mock.calls.map(([key]) => key)).toEqual([
      ...Array.from({ length: 43 }, (_, seq) => ['s1', seq]), 's1',
    ])
    expect(keys.mock.calls.map(([, count]) => count)).toEqual(Array(9).fill(5))
    remove.mockRestore()
    keys.mockRestore()
  })

  test('a later batch failure retains the row and committed missing prefix for a safe cleanup retry', async () => {
    const store = new IndexedDBSessionPersistence()
    await store.putSession(makeSession('s1'))
    await Promise.all(Array.from({ length: 43 }, (_, seq) => store.putChunk('s1', seq, new Blob(['audio']))))
    const transaction = IDBDatabase.prototype.transaction
    let batches = 0
    const fail = vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (this: IDBDatabase, ...args) {
      if (args[0] === 'chunks' && args[1] === 'readwrite' && ++batches === 2) {
        throw new DOMException('Storage failure', 'QuotaExceededError')
      }
      return transaction.apply(this, args)
    })
    await expect(store.deleteSession('s1')).rejects.toThrow('Storage failure')
    fail.mockRestore()
    expect(store.isDeleting('s1')).toBe(false)
    expect(await store.getSession('s1')).not.toBeNull()
    expect(await store.listChunkSeqs('s1')).toEqual(Array.from({ length: 38 }, (_, i) => i + 5))
    await store.deleteSession('s1')
    expect(await store.getSession('s1')).toBeNull()
    expect(await store.listChunkSeqs('s1')).toEqual([])
  })

  test('first-commit readiness succeeds even if a later batch fails', async () => {
    const store = new IndexedDBSessionPersistence()
    await store.putSession(makeSession('s1'))
    await Promise.all(Array.from({ length: 12 }, (_, seq) => store.putChunk('s1', seq, new Blob(['audio']))))
    const transaction = IDBDatabase.prototype.transaction
    let batches = 0
    const fail = vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (this: IDBDatabase, ...args) {
      if (args[0] === 'chunks' && args[1] === 'readwrite' && ++batches === 2) {
        throw new DOMException('Later failure', 'QuotaExceededError')
      }
      return transaction.apply(this, args)
    })
    try {
      const completion = store.deleteSession('s1')
      const failed = expect(completion).rejects.toThrow('Later failure')
      await expect(store.deletionReady('s1')).resolves.toBeUndefined()
      await failed
      expect(await store.getSession('s1')).not.toBeNull()
      expect(await store.listChunkSeqs('s1')).toEqual([5, 6, 7, 8, 9, 10, 11])
    } finally {
      fail.mockRestore()
    }
  })

  test('first-batch failure rejects readiness and leaves the recording intact', async () => {
    const store = new IndexedDBSessionPersistence()
    await store.putSession(makeSession('s1'))
    await store.putChunk('s1', 0, new Blob(['audio']))
    const transaction = IDBDatabase.prototype.transaction
    const fail = vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (this: IDBDatabase, ...args) {
      if (args[0] === 'chunks' && args[1] === 'readwrite') throw new Error('First failure')
      return transaction.apply(this, args)
    })
    try {
      const completion = store.deleteSession('s1')
      const failed = expect(completion).rejects.toThrow('First failure')
      await expect(store.deletionReady('s1')).rejects.toThrow('First failure')
      await failed
      expect(await store.listChunkSeqs('s1')).toEqual([0])
    } finally { fail.mockRestore() }
  })

  test('rejects a chunk without its parent in one transaction and does not retry', async () => {
    const store = new IndexedDBSessionPersistence()
    await store.listSessions()
    const transaction = vi.spyOn(IDBDatabase.prototype, 'transaction')
    try {
      await expect(store.putChunk('missing', 1, new Blob(['tail']))).rejects.toThrow('backup was removed')
      expect(transaction).toHaveBeenCalledTimes(1)
      expect(transaction).toHaveBeenCalledWith(['sessions', 'chunks'], 'readwrite')
      expect(await store.listChunkSeqs('missing')).toEqual([])
    } finally { transaction.mockRestore() }
  })

  test('database removal during capture downgrades once without creating parentless chunks', async () => {
    const store = new IndexedDBSessionPersistence()
    const downgrade = vi.fn()
    const queue = new SessionWriteQueue(store, 's1', downgrade)
    queue.enqueueSession(makeSession('s1'))
    queue.enqueueChunk(0, new Blob(['init']))
    await queue.whenSettled()
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.deleteDatabase('olivetti-recording')
      req.onsuccess = () => resolve()
      req.onerror = () => reject(req.error)
    })
    queue.enqueueChunk(1, new Blob(['tail']))
    queue.enqueueChunk(2, new Blob(['more']))
    await queue.whenSettled()
    expect(queue.isArmed()).toBe(false)
    expect(downgrade).toHaveBeenCalledTimes(1)
    expect(await store.getSession('s1')).toBeNull()
    expect(await store.listChunkSeqs('s1')).toEqual([])
    queue.enqueueChunk(3, new Blob(['later']))
    await queue.whenSettled()
    expect(downgrade).toHaveBeenCalledTimes(1)
  })

  test('reopens an explicitly closed cached connection without downgrading the queue', async () => {
    const store = new IndexedDBSessionPersistence()
    const transaction = IDBDatabase.prototype.transaction
    let db!: IDBDatabase
    const capture = vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (this: IDBDatabase, ...args) {
      db = this
      return transaction.apply(this, args)
    })
    const downgraded = vi.fn()
    const queue = new SessionWriteQueue(store, 's1', downgraded)
    queue.enqueueSession(makeSession('s1'))
    await queue.whenSettled()
    capture.mockRestore()
    db.close()
    queue.enqueueChunk(0, new Blob(['first']))
    queue.enqueueChunk(1, new Blob(['second']))
    await queue.whenSettled()
    expect(queue.isArmed()).toBe(true)
    expect(downgraded).not.toHaveBeenCalled()
    expect(await store.listChunkSeqs('s1')).toEqual([0, 1])
  })

  test('retries an aborted transaction once when the caller signal is not aborted', async () => {
    const store = new IndexedDBSessionPersistence()
    await store.putSession(makeSession('s1'))
    const transaction = IDBDatabase.prototype.transaction
    const abort = vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementationOnce(function (this: IDBDatabase, ...args) {
      const tx = transaction.apply(this, args)
      queueMicrotask(() => tx.abort())
      return tx
    })
    try {
      await store.putChunk('s1', 0, new Blob(['audio']), new AbortController().signal)
      expect(abort).toHaveBeenCalledTimes(2)
      expect(await store.listChunkSeqs('s1')).toEqual([0])
    } finally { abort.mockRestore() }
  })

  test('retries a lost-write UnknownError once with the same parent and chunk key', async () => {
    const store = new IndexedDBSessionPersistence()
    await store.putSession(makeSession('s1'))
    const put = IDBObjectStore.prototype.put
    let failed = false
    const fail = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args) {
      if (!failed && this.name === 'chunks') {
        failed = true
        throw new DOMException('Storage process lost', 'UnknownError')
      }
      return put.apply(this, args)
    })
    try {
      await store.putChunk('s1', 0, new Blob(['init']))
      expect(fail).toHaveBeenCalledTimes(2)
      expect(await store.listChunkSeqs('s1')).toEqual([0])
      expect(await store.getSession('s1')).not.toBeNull()
    } finally { fail.mockRestore() }
  })

  test('does not retry UnknownError when the caller signal is aborted', async () => {
    const store = new IndexedDBSessionPersistence()
    await store.putSession(makeSession('s1'))
    const controller = new AbortController()
    const fail = vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(() => {
      controller.abort()
      throw new DOMException('Storage process lost', 'UnknownError')
    })
    try {
      await expect(store.putChunk('s1', 0, new Blob(['audio']), controller.signal)).rejects.toHaveProperty('name', 'UnknownError')
      expect(fail).toHaveBeenCalledTimes(1)
    } finally { fail.mockRestore() }
  })

  test('does not retry AbortError when the caller signal is aborted', async () => {
    const store = new IndexedDBSessionPersistence()
    await store.putSession(makeSession('s1'))
    const controller = new AbortController()
    const transaction = IDBDatabase.prototype.transaction
    const abort = vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementationOnce(function (this: IDBDatabase, ...args) {
      const tx = transaction.apply(this, args)
      queueMicrotask(() => { controller.abort(); tx.abort() })
      return tx
    })
    try {
      await expect(store.putChunk('s1', 0, new Blob(['audio']), controller.signal)).rejects.toHaveProperty('name', 'AbortError')
      expect(abort).toHaveBeenCalledTimes(1)
      expect(await store.listChunkSeqs('s1')).toEqual([])
    } finally { abort.mockRestore() }
  })

  test.each([['QuotaExceededError', 1], ['InvalidStateError', 2], ['UnknownError', 2]])('bounds retries for %s', async (name, attempts) => {
    const store = new IndexedDBSessionPersistence()
    await store.putSession(makeSession('s1'))
    const fail = vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(() => {
      throw new DOMException('Failure', name)
    })
    try {
      await expect(store.putChunk('s1', 0, new Blob(['audio']))).rejects.toHaveProperty('name', name)
      expect(fail).toHaveBeenCalledTimes(attempts)
    } finally { fail.mockRestore() }
  })

  test('versionchange closes the cached connection and never resets an incompatible database', async () => {
    const store = new IndexedDBSessionPersistence()
    await store.putSession(makeSession('s1'))
    const upgraded = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('olivetti-recording', 2)
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    try {
      const open = vi.spyOn(indexedDB, 'open')
      await expect(store.getSession('s1')).rejects.toHaveProperty('name', 'VersionError')
      expect(open).toHaveBeenCalledTimes(1)
      open.mockRestore()
      const tx = upgraded.transaction('sessions', 'readonly')
      const row = await new Promise((resolve) => {
        const req = tx.objectStore('sessions').get('s1')
        req.onsuccess = () => resolve(req.result)
      })
      expect(row).toMatchObject({ sessionId: 's1' })
    } finally { upgraded.close() }
  })

  test('blocked opens reject with bounded retry and close late successful connections', async () => {
    const store = new IndexedDBSessionPersistence()
    const pending: IDBOpenDBRequest[] = []
    const closes: Mock[] = []
    const open = vi.spyOn(indexedDB, 'open').mockImplementation(() => {
      const close = vi.fn()
      closes.push(close)
      const request = { result: { close } } as unknown as IDBOpenDBRequest
      pending.push(request)
      queueMicrotask(() => request.onblocked?.(new Event('blocked') as IDBVersionChangeEvent))
      return request
    })
    try {
      await expect(store.getSession('s1')).rejects.toHaveProperty('name', 'InvalidStateError')
      expect(open).toHaveBeenCalledTimes(2)
      for (const request of pending) request.onsuccess?.(new Event('success'))
      expect(closes.every((close) => close.mock.calls.length === 1)).toBe(true)
    } finally { open.mockRestore() }
  })

  test('aborts a late upgrade after its open was already blocked', async () => {
    const pending: IDBOpenDBRequest[] = []
    const open = vi.spyOn(indexedDB, 'open').mockImplementation(() => {
      const request = { transaction: { abort: vi.fn() } } as unknown as IDBOpenDBRequest
      pending.push(request)
      queueMicrotask(() => request.onblocked?.(new Event('blocked') as IDBVersionChangeEvent))
      return request
    })
    try {
      await expect(new IndexedDBSessionPersistence().getSession('s1')).rejects.toHaveProperty('name', 'InvalidStateError')
      for (const request of pending) {
        request.onupgradeneeded?.(new Event('upgradeneeded') as IDBVersionChangeEvent)
        expect(request.transaction!.abort).toHaveBeenCalledTimes(1)
      }
    } finally { open.mockRestore() }
  })

  test('accepted deletion reopens between batches even after caller cancellation', async () => {
    const store = new IndexedDBSessionPersistence()
    await store.putSession(makeSession('s1'))
    await Promise.all(Array.from({ length: 12 }, (_, seq) => store.putChunk('s1', seq, new Blob(['audio']))))
    const controller = new AbortController()
    const transaction = IDBDatabase.prototype.transaction
    let first = true
    const interrupt = vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (this: IDBDatabase, ...args) {
      const tx = transaction.apply(this, args)
      if (first && args[0] === 'chunks' && args[1] === 'readwrite') {
        first = false
        tx.addEventListener('complete', () => { this.close(); controller.abort() })
      }
      return tx
    })
    try {
      await store.deleteSession('s1', undefined, controller.signal)
      expect(controller.signal.aborted).toBe(true)
      expect(await store.getSession('s1')).toBeNull()
      expect(await store.listChunkSeqs('s1')).toEqual([])
    } finally { interrupt.mockRestore() }
  })

  test('GC sweep deletes only sessions older than the max age', async () => {
    const store = new IndexedDBSessionPersistence()
    const now = 1_000_000_000_000
    await store.putSession(makeSession('old', { createdAt: now - SESSION_MAX_AGE_MS - 1 }))
    await store.putSession(makeSession('fresh', { createdAt: now - 5_000 }))
    await store.putChunk('old', 0, new Blob([new Uint8Array([1])]))

    const { deleted } = await sweepExpiredSessions(store, new FakeSessionLock(), await store.listSessions(), 'someone-else', now)

    expect(deleted).toBe(1)
    expect(await store.getSession('old')).toBeNull()
    expect(await store.listChunkSeqs('old')).toEqual([])
    expect(await store.getSession('fresh')).not.toBeNull()
  })
})

// Programmatic lifecycle events and fake IndexedDB prove the abort/retry policy.
// Real WebKit caching/navigation is checked separately with pageshow.persisted.
describe('IndexedDB transactions across page caching', () => {
  let page: EventTarget
  let previousWindow: PropertyDescriptor | undefined
  let PageAdapter: typeof IndexedDBSessionPersistence

  function hide(persisted: boolean): void {
    const event = new Event('pagehide')
    Object.defineProperty(event, 'persisted', { value: persisted })
    page.dispatchEvent(event)
  }

  beforeEach(async () => {
    indexedDB = new IDBFactory()
    previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
    page = new EventTarget()
    Object.defineProperty(globalThis, 'window', { configurable: true, value: page })
    // Load the real adapter with a page event target, just as a browser import
    // installs its one pagehide listener. Keep the other Node tests DOM-free.
    vi.resetModules()
    PageAdapter = (await import('@/lib/recording/persistence/indexedDb')).IndexedDBSessionPersistence
  })

  afterEach(() => {
    vi.restoreAllMocks()
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow)
    else Reflect.deleteProperty(globalThis, 'window')
  })

  test.each([true, false])('pagehide persisted=%s during a delete preserves ascending commits and removes the parent last', async (persisted) => {
    const store = new PageAdapter()
    await store.putSession(makeSession('s1'))
    for (let seq = 0; seq < 12; seq++) await store.putChunk('s1', seq, new Blob(['audio']))
    const remove = IDBObjectStore.prototype.delete
    const commits: Array<IDBValidKey | IDBKeyRange> = []
    const pending = new Map<IDBTransaction, Array<IDBValidKey | IDBKeyRange>>()
    let hidden = false
    let aborted = 0
    let firstAttempts = 0
    vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementation(function (this: IDBObjectStore, key) {
      const tx = this.transaction
      let keys = pending.get(tx)
      if (!keys) {
        keys = []
        pending.set(tx, keys)
        tx.addEventListener('complete', () => { commits.push(...pending.get(tx)!) })
      }
      keys.push(key)
      if (this.name === 'chunks' && Array.isArray(key) && key[1] === 0) firstAttempts++
      const request = remove.call(this, key)
      if (!hidden && this.name === 'chunks') {
        hidden = true
        tx.addEventListener('abort', () => { aborted++ })
        // Let this synchronous batch enqueue its requests, then leave before
        // they commit. Aborted deletes must roll back and retry the same prefix.
        queueMicrotask(() => hide(persisted))
      }
      return request
    })
    await store.deleteSession('s1')
    expect(hidden).toBe(true)
    expect(aborted).toBe(persisted ? 1 : 0)
    expect(firstAttempts).toBe(persisted ? 2 : 1)
    expect(commits).toEqual([...Array.from({ length: 12 }, (_, seq) => ['s1', seq]), 's1'])
    expect(await store.getSession('s1')).toBeNull()
    expect(await store.listChunkSeqs('s1')).toEqual([])
    expect(store.isDeleting('s1')).toBe(false)
  })

  test.each([true, false])('pagehide persisted=%s during a live queued chunk write retains the audio without downgrade', async (persisted) => {
    const store = new PageAdapter()
    const downgraded = vi.fn()
    const queue = new SessionWriteQueue(store, 's1', downgraded)
    queue.enqueueSession(makeSession('s1'))
    await queue.whenSettled()
    const put = IDBObjectStore.prototype.put
    let hidden = false
    let aborted = 0
    let firstAttempts = 0
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args) {
      const request = put.apply(this, args)
      if (this.name === 'chunks' && Array.isArray(args[1]) && args[1][1] === 0) {
        firstAttempts++
        if (!hidden) {
          hidden = true
          this.transaction.addEventListener('abort', () => { aborted++ })
          queueMicrotask(() => hide(persisted))
        }
      }
      return request
    })
    queue.enqueueChunk(0, new Blob(['init']))
    queue.enqueueChunk(1, new Blob(['tail']))
    queue.enqueueMetadata({ bytesSoFar: 8, lastChunkSeq: 1 })
    await queue.whenSettled()
    expect(hidden).toBe(true)
    expect(aborted).toBe(persisted ? 1 : 0)
    expect(firstAttempts).toBe(persisted ? 2 : 1)
    expect(queue.isArmed()).toBe(true)
    expect(downgraded).not.toHaveBeenCalled()
    expect(await store.getSession('s1')).toMatchObject({ bytesSoFar: 8, lastChunkSeq: 1 })
    expect(await store.listChunkSeqs('s1')).toEqual([0, 1])
    const chunks = await store.readChunks('s1')
    expect(await Promise.all(chunks.map(blobBytes))).toEqual([[105, 110, 105, 116], [116, 97, 105, 108]])
  })

  test.each(['readChunks', 'listChunkSeqs', 'chunkStats'] as const)('persisted pagehide aborts and retries %s', async (method) => {
    const store = new PageAdapter()
    await store.putSession(makeSession('s1'))
    await store.putChunk('s1', 0, new Blob(['init']))
    await store.putChunk('s1', 1, new Blob(['tail']))
    const transaction = IDBDatabase.prototype.transaction
    let hidden = false
    let aborted = 0
    const transactions = vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (this: IDBDatabase, ...args) {
      const tx = transaction.apply(this, args)
      if (!hidden && args[1] === 'readonly') {
        hidden = true
        tx.addEventListener('abort', () => { aborted++ })
        queueMicrotask(() => hide(true))
      }
      return tx
    })
    if (method === 'readChunks') {
      expect((await store.readChunks('s1')).map((chunk) => chunk.size)).toEqual([4, 4])
    } else if (method === 'listChunkSeqs') {
      expect(await store.listChunkSeqs('s1')).toEqual([0, 1])
    } else {
      expect(await store.chunkStats('s1')).toEqual({ count: 2, totalBytes: 8 })
    }
    expect(aborted).toBe(1)
    expect(transactions).toHaveBeenCalledTimes(2)
  })

  test('persisted pagehide aborts every open adapter transaction, not only the latest one', async () => {
    const first = new PageAdapter()
    const second = new PageAdapter()
    await first.putSession(makeSession('s1'))
    await first.putChunk('s1', 0, new Blob(['init']))
    await second.listSessions()
    const transaction = IDBDatabase.prototype.transaction
    let attempts = 0
    let aborted = 0
    vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (this: IDBDatabase, ...args) {
      const tx = transaction.apply(this, args)
      tx.addEventListener('abort', () => { aborted++ })
      if (++attempts === 2) queueMicrotask(() => hide(true))
      return tx
    })
    const results = await Promise.all([first.readChunks('s1'), second.readChunks('s1')])
    expect(results.map((chunks) => chunks.map((chunk) => chunk.size))).toEqual([[4], [4]])
    expect(aborted).toBe(2)
    expect(attempts).toBe(4)
  })

  test('a transaction that can no longer be aborted does not stop the others from being aborted', async () => {
    const first = new PageAdapter()
    const second = new PageAdapter()
    await first.putSession(makeSession('s1'))
    await first.putChunk('s1', 0, new Blob(['init']))
    await second.listSessions()
    const transaction = IDBDatabase.prototype.transaction
    const aborted: number[] = []
    let attempts = 0
    vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (this: IDBDatabase, ...args) {
      const tx = transaction.apply(this, args)
      const attempt = ++attempts
      tx.addEventListener('abort', () => { aborted.push(attempt) })
      // The browser has finished this one, but its complete event is still queued.
      if (attempt === 1) tx.abort = () => { throw new DOMException('Already finished', 'InvalidStateError') }
      if (attempt === 2) queueMicrotask(() => hide(true))
      return tx
    })
    const results = await Promise.all([first.readChunks('s1'), second.readChunks('s1')])
    expect(results.map((chunks) => chunks.map((chunk) => chunk.size))).toEqual([[4], [4]])
    expect(aborted).toEqual([2])
    expect(attempts).toBe(3)
  })

  test('settled transactions are no longer tracked for pagehide', async () => {
    const store = new PageAdapter()
    await store.putSession(makeSession('s1'))
    await store.putChunk('s1', 0, new Blob(['init']))
    const abort = vi.spyOn(IDBTransaction.prototype, 'abort')
    hide(true)
    expect(abort).not.toHaveBeenCalled()
    expect(await store.listChunkSeqs('s1')).toEqual([0])
  })
})
