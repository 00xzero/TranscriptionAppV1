import { PersistedSessionSchema } from './types'
import type {
  PersistedSession,
  PersistedSessionRead,
  PersistedSessionPatch,
  SessionPersistence,
} from './types'

function stripUndefined<T extends object>(value: T): T {
  return Object.fromEntries(
    Object.entries(value).filter(([, field]) => field !== undefined)
  ) as T
}

/**
 * Map-backed fake for fast unit tests. Mirrors the IndexedDB adapter's observable
 * behavior (seq-ordered reads, delete-cascade) without a real database.
 */
export class InMemorySessionPersistence implements SessionPersistence {
  readonly durable = true
  private readonly sessions = new Map<string, PersistedSession>()
  private readonly chunks = new Map<string, Map<number, Blob>>()

  async putSession(record: PersistedSession, signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted()
    this.sessions.set(record.sessionId, { ...stripUndefined(record) })
  }

  async patchSession(
    sessionId: string,
    patch: PersistedSessionPatch,
    signal?: AbortSignal
  ): Promise<void> {
    signal?.throwIfAborted()
    const existing = this.sessions.get(sessionId)
    if (!existing) return
    this.sessions.set(sessionId, { ...existing, ...stripUndefined(patch) })
  }

  async getSession(sessionId: string, signal?: AbortSignal): Promise<PersistedSessionRead | null> {
    signal?.throwIfAborted()
    const found = this.sessions.get(sessionId)
    return found ? PersistedSessionSchema.parse(found) : null
  }

  async listSessions(): Promise<PersistedSessionRead[]> {
    return Array.from(this.sessions.values(), (s) => PersistedSessionSchema.parse(s))
  }

  async deleteSession(sessionId: string, canDelete?: () => boolean, signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted()
    if (canDelete?.() === false) throw new Error('Recording deletion is no longer available.')
    this.sessions.delete(sessionId)
    this.chunks.delete(sessionId)
  }

  async putChunk(sessionId: string, seq: number, blob: Blob, signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted()
    let bucket = this.chunks.get(sessionId)
    if (!bucket) {
      bucket = new Map()
      this.chunks.set(sessionId, bucket)
    }
    bucket.set(seq, blob)
  }

  async listChunkSeqs(sessionId: string, signal?: AbortSignal): Promise<number[]> {
    signal?.throwIfAborted()
    const bucket = this.chunks.get(sessionId)
    if (!bucket) return []
    return Array.from(bucket.keys()).sort((a, b) => a - b)
  }

  async chunkStats(
    sessionId: string
  ): Promise<{ count: number; totalBytes: number }> {
    const bucket = this.chunks.get(sessionId)
    if (!bucket) return { count: 0, totalBytes: 0 }
    let totalBytes = 0
    for (const blob of bucket.values()) totalBytes += blob.size
    return { count: bucket.size, totalBytes }
  }

  async readChunks(sessionId: string, signal?: AbortSignal): Promise<Blob[]> {
    signal?.throwIfAborted()
    const bucket = this.chunks.get(sessionId)
    if (!bucket) return []
    return Array.from(bucket.keys())
      .sort((a, b) => a - b)
      .map((seq) => bucket.get(seq) as Blob)
  }
}
