import { cancelableRead } from '../readCancellation'
import { createDeletionProgress } from './deletion'
import {
  PersistedSessionSchema,
  type PersistedSession,
  type PersistedSessionRead,
  type PersistedSessionPatch,
  type SessionPersistence,
} from './types'

const DB_NAME = 'olivetti-recording'
const DB_VERSION = 1
const SESSIONS_STORE = 'sessions'
const CHUNKS_STORE = 'chunks'
// Small batches let a new recording's backup interleave with long WebKit deletes.
// Delete ascending keys so committed progress removes the init/prefix first;
// an interrupted delete can never expose its suffix as a complete recording.
const DELETE_BATCH_SIZE = 5

function promisifyRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    // Wait for abort, not an error event whose transaction has not settled yet.
    tx.onabort = () => reject(tx.error ?? new DOMException('IndexedDB transaction aborted', 'AbortError'))
  })
}

function stripUndefined<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, field]) => field !== undefined)) as T
}

/** An array sorts above every numeric sequence in IndexedDB key ordering. */
function chunkRange(sessionId: string): IDBKeyRange {
  return IDBKeyRange.bound([sessionId], [sessionId, []])
}

function chunkSeqs(sessionId: string, keys: IDBValidKey[]): number[] {
  return keys.map((key) => Array.isArray(key) && key.length === 2 && key[0] === sessionId &&
    typeof key[1] === 'number' ? key[1] : NaN)
}

// A cached WebKit page can keep a transaction open and block this origin in
// every tab. Abort both reads and writes before the page is frozen; withDb's
// existing single AbortError retry resumes the operation when execution returns.
// A normal unload must leave the last recording write free to commit.
const openTransactions = new Set<IDBTransaction>()
if (typeof window !== 'undefined') window.addEventListener('pagehide', (event) => {
  if (!event.persisted) return
  for (const tx of openTransactions) {
    try { tx.abort() } catch { /* Already settled. */ }
  }
})

/** Raw Blob storage; safe operations reopen once before surfacing a failure. */
export class IndexedDBSessionPersistence implements SessionPersistence {
  readonly durable = true
  private dbPromise: Promise<IDBDatabase> | null = null
  private deletions = new Map<string, { ready: Promise<void>; completion: Promise<void> }>()

  private openDb(): Promise<IDBDatabase> {
    if (this.dbPromise) return this.dbPromise
    let abandoned = false
    const promise = new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION)
      req.onupgradeneeded = () => {
        if (abandoned) { req.transaction?.abort(); return }
        const db = req.result
        if (!db.objectStoreNames.contains(SESSIONS_STORE)) {
          const sessions = db.createObjectStore(SESSIONS_STORE, { keyPath: 'sessionId' })
          sessions.createIndex('createdAt', 'createdAt')
        }
        if (!db.objectStoreNames.contains(CHUNKS_STORE)) db.createObjectStore(CHUNKS_STORE)
      }
      req.onsuccess = () => {
        const db = req.result
        if (abandoned) { db.close(); return }
        const invalidate = () => { if (this.dbPromise === promise) this.dbPromise = null }
        db.onclose = invalidate
        db.onversionchange = () => { invalidate(); db.close() }
        resolve(db)
      }
      req.onerror = () => { abandoned = true; reject(req.error) }
      req.onblocked = () => {
        abandoned = true
        reject(new DOMException('IndexedDB open blocked', 'InvalidStateError'))
      }
    })
    void promise.catch(() => { if (this.dbPromise === promise) this.dbPromise = null })
    this.dbPromise = promise
    return promise
  }

  private async withDb<T>(work: (db: IDBDatabase) => Promise<T>, signal?: AbortSignal): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      let db: IDBDatabase | undefined
      const connection = this.openDb()
      try {
        db = await connection
        signal?.throwIfAborted()
        return await work(db)
      } catch (error) {
        const name = error !== null && typeof error === 'object' && 'name' in error ? error.name : ''
        // WebKit can report a lost write as UnknownError; AbortError is not
        // necessarily caller cancellation either. Retry remains single and bounded.
        if (signal?.aborted || attempt !== 0 ||
          (name !== 'InvalidStateError' && name !== 'AbortError' && name !== 'UnknownError')) throw error
        if (this.dbPromise === connection) this.dbPromise = null
        db?.close()
      }
    }
  }

  private transaction<T>(
    stores: string | string[],
    mode: IDBTransactionMode,
    work: (tx: IDBTransaction) => Promise<T> | T,
    signal?: AbortSignal
  ): Promise<T> {
    let ownTransaction: IDBTransaction | undefined
    const execute = () => this.withDb(async (db) => {
      signal?.throwIfAborted()
      const tx = db.transaction(stores, mode)
      ownTransaction = tx
      const done = txDone(tx)
      openTransactions.add(tx)
      void done.catch(() => {}).then(() => openTransactions.delete(tx))
      try {
        const result = await work(tx)
        await done
        return result
      } catch (error) {
        try { tx.abort() } catch { /* Already settled. */ }
        await done.catch(() => {})
        throw error
      }
    }, signal)
    if (mode === 'readonly' && signal) {
      return cancelableRead(execute, signal, () => { ownTransaction?.abort() })
    }
    return execute()
  }

  async putSession(record: PersistedSession, signal?: AbortSignal): Promise<void> {
    await this.transaction(SESSIONS_STORE, 'readwrite', (tx) => {
      tx.objectStore(SESSIONS_STORE).put(stripUndefined(record))
    }, signal)
  }

  async patchSession(sessionId: string, patch: PersistedSessionPatch, signal?: AbortSignal): Promise<void> {
    await this.transaction(SESSIONS_STORE, 'readwrite', async (tx) => {
      const store = tx.objectStore(SESSIONS_STORE)
      const existing = await promisifyRequest(store.get(sessionId))
      if (existing) store.put({ ...existing, ...stripUndefined(patch) })
    }, signal)
  }

  async getSession(sessionId: string, signal?: AbortSignal): Promise<PersistedSessionRead | null> {
    const raw = await this.transaction(SESSIONS_STORE, 'readonly', (tx) =>
      promisifyRequest(tx.objectStore(SESSIONS_STORE).get(sessionId)), signal)
    const parsed = PersistedSessionSchema.safeParse(raw)
    return parsed.success ? parsed.data : null
  }

  async listSessions(): Promise<PersistedSessionRead[]> {
    const rows = await this.transaction(SESSIONS_STORE, 'readonly', (tx) =>
      promisifyRequest(tx.objectStore(SESSIONS_STORE).getAll()))
    return rows.flatMap((row) => {
      const parsed = PersistedSessionSchema.safeParse(row)
      return parsed.success ? [parsed.data] : []
    })
  }

  isDeleting(sessionId: string): boolean { return this.deletions.has(sessionId) }

  deletionReady(sessionId: string): Promise<void> | undefined {
    return this.deletions.get(sessionId)?.ready
  }

  deleteSession(sessionId: string, canDelete?: () => boolean, signal?: AbortSignal): Promise<void> {
    const pending = this.deletions.get(sessionId)
    if (pending) return pending.completion
    const progress = createDeletionProgress()
    const completion = this.deleteInBatches(sessionId, progress.resolve, canDelete, signal)
    const deletion = { ready: progress.promise, completion }
    this.deletions.set(sessionId, deletion)
    void progress.promise.catch(() => {})
    const forget = () => {
      if (this.deletions.get(sessionId) === deletion) this.deletions.delete(sessionId)
    }
    void completion.then(forget, (error) => { progress.reject(error); forget() })
    return completion
  }

  private async deleteInBatches(
    sessionId: string,
    markReady: () => void,
    canDelete?: () => boolean,
    signal?: AbortSignal
  ): Promise<void> {
    await this.withDb(async () => {}, signal)
    signal?.throwIfAborted()
    if (canDelete?.() === false) throw new Error('Recording deletion is no longer available.')

    // Accepted deletion is independent of its caller's cancellation/deadline.
    // Each retry repeats only an aborted batch; committed prefix removal stands.
    while (true) {
      const count = await this.transaction(CHUNKS_STORE, 'readwrite', async (tx) => {
        const chunks = tx.objectStore(CHUNKS_STORE)
        const keys = await promisifyRequest(chunks.getAllKeys(chunkRange(sessionId), DELETE_BATCH_SIZE))
        // Damaged keys can sort before the init chunk; readiness means it is gone.
        if (keys.length > 0 && indexedDB.cmp(keys[0], [sessionId, 0]) < 0) chunks.delete([sessionId, 0])
        for (const key of keys) chunks.delete(key)
        return keys.length
      })
      if (count > 0) markReady()
      if (count < DELETE_BATCH_SIZE) break
    }
    await this.transaction(SESSIONS_STORE, 'readwrite', (tx) => {
      tx.objectStore(SESSIONS_STORE).delete(sessionId)
    })
    markReady()
  }

  async putChunk(sessionId: string, seq: number, blob: Blob, signal?: AbortSignal): Promise<void> {
    await this.transaction([SESSIONS_STORE, CHUNKS_STORE], 'readwrite', async (tx) => {
      // Reopening after site-data removal can succeed against an empty database.
      // Check in the chunk's transaction so deletion cannot race the write.
      const parent = await promisifyRequest(tx.objectStore(SESSIONS_STORE).get(sessionId))
      if (!parent) throw new Error('The local recording backup was removed. Audio is now kept only in this tab.')
      tx.objectStore(CHUNKS_STORE).put(blob, [sessionId, seq])
    }, signal)
  }

  async listChunkSeqs(sessionId: string, signal?: AbortSignal): Promise<number[]> {
    const keys = await this.transaction(CHUNKS_STORE, 'readonly', (tx) =>
      promisifyRequest(tx.objectStore(CHUNKS_STORE).getAllKeys(chunkRange(sessionId))), signal)
    return chunkSeqs(sessionId, keys)
  }

  async chunkStats(sessionId: string): Promise<{ count: number; totalBytes: number }> {
    return this.transaction(CHUNKS_STORE, 'readonly', (tx) => new Promise((resolve, reject) => {
      let count = 0
      let totalBytes = 0
      const req = tx.objectStore(CHUNKS_STORE).openCursor(chunkRange(sessionId))
      req.onsuccess = () => {
        const cursor = req.result
        if (!cursor) { resolve({ count, totalBytes }); return }
        if (!(cursor.value instanceof Blob)) { reject(new Error('Unreadable recording chunk')); return }
        count++
        totalBytes += cursor.value.size
        cursor.continue()
      }
      req.onerror = () => reject(req.error)
    }))
  }

  async readChunks(sessionId: string, signal?: AbortSignal): Promise<Blob[]> {
    return this.transaction(CHUNKS_STORE, 'readonly', (tx) =>
      promisifyRequest(tx.objectStore(CHUNKS_STORE).getAll(chunkRange(sessionId))), signal)
  }
}
