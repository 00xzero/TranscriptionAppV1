/**
 * @vitest-environment node
 *
 * Runs in the Node environment (not jsdom) so `fake-indexeddb` has the
 * `structuredClone`, `Blob`, and `DOMException` globals it relies on. The probe
 * suite is exercised against both the in-memory fake and the real IndexedDB
 * adapter so the metadata-only `chunkStats` path gets fake-indexeddb coverage.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'

import {
  InMemorySessionPersistence,
  IndexedDBSessionPersistence,
  SESSION_MAX_AGE_MS,
  type PersistedSession,
  type SessionPersistence,
} from '@/lib/recording/persistence'
import { FakeSessionLock, type SessionLock } from '@/lib/recording/lock'
import type { RecordingPresence } from '@/lib/recording/presence'
import { LOCAL_CLEANUP_TIMEOUT_MS } from '@/lib/recording/cleanupDeadline'
import { probeRecoverableSessions, type RecoveryProbeResult } from '@/lib/recording/recovery'
import { DEFAULT_TRANSCRIPTION_OPTIONS } from '@/contracts/transcription-options'

afterEach(() => vi.useRealTimers())

const USER = 'user-1'
const NOW = 10_000

function baseSession(overrides: Partial<PersistedSession> = {}): PersistedSession {
  return {
    sessionId: 's1',
    userId: USER,
    uploadIntentId: 'intent-1',
    projectId: null,
    title: 'A recording',
    generatedTitle: null,
    keyTerms: ['alpha'],
    transcriptionOptions: DEFAULT_TRANSCRIPTION_OPTIONS,
    codecMime: 'audio/webm',
    codecExtension: 'webm',
    deviceId: null,
    createdAt: 1000,
    startedAt: 1000,
    lastResumeAt: 1000,
    pausedAccumulatedMs: 0,
    bytesSoFar: 8192,
    lastChunkSeq: 1,
    lastChunkReceivedAt: 1000,
    phase: 'capturing',
    armed: true,
    failureReason: null,
    ...overrides,
  }
}

function makePresence(overrides: Partial<RecordingPresence> = {}): RecordingPresence {
  return {
    sessionId: 's1',
    ownerClientId: 'client-1',
    userId: USER,
    state: 'recording',
    title: null,
    startedAt: 1000,
    lastResumeAt: 1000,
    pausedAccumulatedMs: 0,
    bytesSoFar: 8192,
    lastChunkSeq: 1,
    lastChunkReceivedAt: 1000,
    heartbeatAt: 1000,
    ...overrides,
  }
}

async function seed(
  persistence: SessionPersistence,
  session: PersistedSession,
  seqs: number[],
  chunkBytes = 4096
): Promise<void> {
  await persistence.putSession(session)
  for (const seq of seqs) {
    await persistence.putChunk(session.sessionId, seq, new Blob([new Uint8Array(chunkBytes)]))
  }
}

type Adapter = { name: string; make: () => SessionPersistence }

const adapters: Adapter[] = [
  { name: 'InMemory', make: () => new InMemorySessionPersistence() },
  { name: 'IndexedDB', make: () => new IndexedDBSessionPersistence() },
]

describe.each(adapters)('probeRecoverableSessions ($name)', ({ make }) => {
  let persistence: SessionPersistence
  let lock: FakeSessionLock

  beforeEach(() => {
    // Fresh IndexedDB per test for the real adapter; harmless for the fake.
    indexedDB = new IDBFactory()
    persistence = make()
    lock = new FakeSessionLock()
  })

  test('claims and returns a valid orphan, taking the lock', async () => {
    await seed(
      persistence,
      baseSession({ sessionId: 's1', projectId: 'project-1' }),
      [0, 1]
    )

    const result = await probeRecoverableSessions(persistence, lock, USER, NOW)

    expect(result?.info.sessionId).toBe('s1')
    expect(result?.info.uploadIntentId).toBe('intent-1')
    expect(result?.info.projectId).toBe('project-1')
    expect(result?.info.remainingCount).toBe(0)
    // The probe claimed the lock so another tab can't also recover it.
    expect(await lock.isHeld('s1')).toBe(true)
  })

  test.each([
    ['invalid options', { transcriptionOptions: { engine: 'retired' } }],
    ['unknown codec', { codecMime: 'audio/future', codecExtension: 'future' }],
    ['unknown marker', { cleanupOnly: 'future-outcome' }],
  ])('retains %s audio for export without enabling upload', async (_label, overrides) => {
    await seed(persistence, { ...baseSession(), ...overrides } as unknown as PersistedSession, [0, 1])
    const result = await probeRecoverableSessions(persistence, lock, USER, NOW)
    expect(result?.info.exportOnly).toBe(true)
    expect(await persistence.getSession('s1')).not.toBeNull()
    await result?.claim.release()
  })

  test('unknown codec never makes a missing prefix exportable', async () => {
    await seed(persistence, { ...baseSession(), codecMime: 'audio/future' }, [1, 2])
    expect(await probeRecoverableSessions(persistence, lock, USER, NOW)).toBeNull()
    expect(await persistence.getSession('s1')).toBeNull()
  })

  test('both probe passes use keys and saved bytes without scanning Blob values', async () => {
    await seed(persistence, baseSession(), [0, 1])
    const keys = vi.spyOn(persistence, 'listChunkSeqs')
    const stats = vi.spyOn(persistence, 'chunkStats')
    const result = await probeRecoverableSessions(persistence, lock, USER, NOW)
    expect(result?.info.bytesSoFar).toBe(8192)
    expect(keys).toHaveBeenCalledTimes(2)
    expect(stats).not.toHaveBeenCalled()
    await result?.claim.release()
  })

  test('rechecks prefix loss after claim rather than trusting the first pass', async () => {
    await seed(persistence, baseSession(), [0, 1])
    vi.spyOn(persistence, 'listChunkSeqs').mockResolvedValueOnce([0, 1]).mockResolvedValueOnce([1])
    expect(await probeRecoverableSessions(persistence, lock, USER, NOW)).toBeNull()
    expect(await lock.isHeld('s1')).toBe(false)
  })

  test.each([0, NaN, undefined])('falls back to real bytes for saved size %p', async (bytesSoFar) => {
    await seed(persistence, { ...baseSession(), bytesSoFar } as unknown as PersistedSession, [0, 1])
    const stats = vi.spyOn(persistence, 'chunkStats')
    const result = await probeRecoverableSessions(persistence, lock, USER, NOW)
    expect(result?.info.bytesSoFar).toBe(8192)
    expect(stats).toHaveBeenCalledTimes(2)
    await result?.claim.release()
  })

  test('silently deletes a below-floor orphan and returns null', async () => {
    await seed(
      persistence,
      baseSession({ sessionId: 's1', bytesSoFar: 0 }),
      [0, 1],
      100
    )

    const result = await probeRecoverableSessions(persistence, lock, USER, NOW)

    expect(result).toBeNull()
    expect(await persistence.getSession('s1')).toBeNull()
  })

  test('uses persisted chunk bytes when advisory metadata is stale', async () => {
    await seed(persistence, baseSession({ sessionId: 's1', bytesSoFar: 100 }), [0, 1])

    const result = await probeRecoverableSessions(persistence, lock, USER, NOW)

    expect(result?.info.sessionId).toBe('s1')
    // Floor + reported bytes come from chunkStats (4096 * 2), not bytesSoFar.
    expect(result?.info.bytesSoFar).toBe(8192)
    expect(await persistence.getSession('s1')).not.toBeNull()
  })

  test('silently deletes an orphan whose chunk stream is missing seq 0', async () => {
    await seed(persistence, baseSession({ sessionId: 's1' }), [1, 2])

    const result = await probeRecoverableSessions(persistence, lock, USER, NOW)

    expect(result).toBeNull()
    expect(await persistence.getSession('s1')).toBeNull()
  })

  test("never surfaces or deletes a different user's session", async () => {
    await seed(persistence, baseSession({ sessionId: 'other', userId: 'user-2' }), [0, 1])

    const result = await probeRecoverableSessions(persistence, lock, USER, NOW)

    expect(result).toBeNull()
    // Foreign rows are left intact for GC, not deleted.
    expect(await persistence.getSession('other')).not.toBeNull()
  })

  test('skips a session a live tab still owns (isHeld)', async () => {
    await seed(persistence, baseSession({ sessionId: 's1' }), [0, 1])
    lock.ownedElsewhere.add('s1')

    const result = await probeRecoverableSessions(persistence, lock, USER, NOW)

    expect(result).toBeNull()
    // Not deleted — the owner is still writing it.
    expect(await persistence.getSession('s1')).not.toBeNull()
  })

  test('skips a candidate when ownership liveness cannot be determined', async () => {
    await seed(persistence, baseSession({ sessionId: 's1' }), [0, 1])
    const acquire = vi.fn(async () => null)
    const failingLock: SessionLock = {
      isHeld: async () => {
        throw new Error('query failed')
      },
      acquire,
    }

    const result = await probeRecoverableSessions(persistence, failingLock, USER, NOW)

    expect(result).toBeNull()
    expect(acquire).not.toHaveBeenCalled()
    expect(await persistence.getSession('s1')).not.toBeNull()
  })

  test('skips a candidate it cannot claim (claim race lost)', async () => {
    await seed(persistence, baseSession({ sessionId: 's1' }), [0, 1])
    // isHeld false (not yet owned) but acquire fails — another probing tab won.
    const raceLock: SessionLock = {
      isHeld: async () => false,
      acquire: async () => null,
    }

    const result = await probeRecoverableSessions(persistence, raceLock, USER, NOW)

    expect(result).toBeNull()
    // Left intact: the tab that won the claim owns recovery.
    expect(await persistence.getSession('s1')).not.toBeNull()
  })

  test('processes newest-first and reports remaining valid orphans', async () => {
    await seed(persistence, baseSession({ sessionId: 'older', createdAt: 1000 }), [0, 1])
    await seed(persistence, baseSession({ sessionId: 'newer', createdAt: 2000 }), [0, 1])

    const result = await probeRecoverableSessions(persistence, lock, USER, NOW)

    expect(result?.info.sessionId).toBe('newer')
    expect(result?.info.remainingCount).toBe(1)
  })

  test.each([
    { cleanupOnly: 'saved_status_unknown' as const },
    { phase: 'cleanup' as const },
  ])('skips a cleanup row %j whose deletion failed and claims the next recording', async marker => {
    await seed(persistence, baseSession({ sessionId: 'pending', createdAt: 1000 }), [0, 1])
    await seed(persistence, baseSession({
      sessionId: 'saved', createdAt: 2000, ...marker,
    }), [0, 1])
    vi.spyOn(persistence, 'deleteSession').mockRejectedValueOnce(new Error('delete failed'))

    const result = await probeRecoverableSessions(persistence, lock, USER, NOW)
    expect(result?.info).toMatchObject({ sessionId: 'pending', remainingCount: 0 })
    expect(await persistence.getSession('saved')).toMatchObject(marker)
    await result?.claim.release()

    const next = await probeRecoverableSessions(persistence, lock, USER, NOW, 'pending')
    expect(next).toBeNull()
    expect(await persistence.getSession('saved')).toBeNull()
  })

  test('excludes the live in-tab session id', async () => {
    await seed(persistence, baseSession({ sessionId: 'live' }), [0, 1])

    const result = await probeRecoverableSessions(persistence, lock, USER, NOW, 'live')

    expect(result).toBeNull()
  })

  test("offers the person's own recording however old it is, with its audio intact", async () => {
    await seed(persistence, baseSession({ sessionId: 'old', createdAt: 1 }), [0, 1])
    const list = vi.spyOn(persistence, 'listSessions')

    const result = await probeRecoverableSessions(persistence, lock, USER, 10 * SESSION_MAX_AGE_MS)

    expect(result?.info.sessionId).toBe('old')
    expect(await persistence.listChunkSeqs('old')).toEqual([0, 1])
    // One listing serves both the sweep and the probe.
    expect(list).toHaveBeenCalledTimes(1)
  })

  test("sweeps other people's and ownerless expired audio while keeping the person's own", async () => {
    await seed(persistence, baseSession({ sessionId: 'mine', createdAt: 1 }), [0, 1])
    await seed(persistence, baseSession({ sessionId: 'theirs', createdAt: 1, userId: 'someone-else' }), [0, 1])
    await seed(persistence, baseSession({ sessionId: 'ownerless', createdAt: 1, userId: null }), [0, 1])

    const result = await probeRecoverableSessions(persistence, lock, USER, SESSION_MAX_AGE_MS + 1)

    expect(result?.info.sessionId).toBe('mine')
    for (const id of ['theirs', 'ownerless']) {
      expect(await persistence.getSession(id)).toBeNull()
      expect(await persistence.listChunkSeqs(id)).toEqual([])
    }
  })

  test.each([
    ['already handed off', { cleanupOnly: 'started' as const }, 4096],
    ['too small to use', { bytesSoFar: 0 }, 100],
  ])('still cleans up an old recording that is %s', async (_case, overrides, chunkBytes) => {
    await seed(persistence, baseSession({ sessionId: 'old', createdAt: 1, ...overrides }), [0, 1], chunkBytes)

    expect(await probeRecoverableSessions(persistence, lock, USER, SESSION_MAX_AGE_MS + 1)).toBeNull()
    expect(await persistence.getSession('old')).toBeNull()
    expect(await persistence.listChunkSeqs('old')).toEqual([])
  })
})

test('quiet cleanup continues at readiness before the three-second cap', async () => {
  vi.useFakeTimers()
  const persistence = new InMemorySessionPersistence()
  await seed(persistence, baseSession({ sessionId: 'saved', createdAt: 2000, cleanupOnly: 'started' }), [0, 1])
  await seed(persistence, baseSession({ sessionId: 'pending' }), [0, 1])
  const began = Promise.withResolvers<void>()
  const first = Promise.withResolvers<void>()
  const finish = Promise.withResolvers<void>()
  const remove = persistence.deleteSession.bind(persistence)
  vi.spyOn(persistence, 'deleteSession').mockImplementationOnce(async (...args) => {
    began.resolve()
    await finish.promise
    await remove(...args)
  })
  Object.assign(persistence, { deletionReady: () => first.promise })
  let result: RecoveryProbeResult | null = null
  const probe = probeRecoverableSessions(persistence, new FakeSessionLock(), USER, NOW).then((found) => {
    result = found
    return found
  })
  try {
    await began.promise
    first.resolve()
    // Flush async work without advancing anywhere near the cleanup deadline.
    await vi.advanceTimersByTimeAsync(0)
    expect(result).toMatchObject({ info: { sessionId: 'pending' } })
    expect(await persistence.getSession('saved')).not.toBeNull()
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    finish.resolve()
    await probe
    await (result as RecoveryProbeResult | null)?.claim.release()
    vi.useRealTimers()
  }
})

test.each([
  ['recent', 2000],
  ['expired', NOW - SESSION_MAX_AGE_MS],
])('claims the next recording when deletion of the %s saved row stalls', async (_age, createdAt) => {
  const persistence = new InMemorySessionPersistence()
  const lock = new FakeSessionLock()
  await seed(persistence, baseSession({ sessionId: 'pending' }), [0, 1])
  await seed(persistence, baseSession({
    sessionId: 'saved', createdAt, cleanupOnly: 'saved_status_unknown',
  }), [0, 1])
  const deleteSession = persistence.deleteSession.bind(persistence)
  const deletionStarted = Promise.withResolvers<void>()
  const resumeDeletion = Promise.withResolvers<void>()
  const deletionFinished = Promise.withResolvers<void>()
  vi.spyOn(persistence, 'deleteSession').mockImplementationOnce(async (...args) => {
    deletionStarted.resolve()
    await resumeDeletion.promise
    try {
      await deleteSession(...args)
    } finally {
      deletionFinished.resolve()
    }
  })

  vi.useFakeTimers()
  let recovered: RecoveryProbeResult | null = null
  const probe = probeRecoverableSessions(persistence, lock, USER, NOW).then((result) => {
    recovered = result
    return result
  })
  try {
    await deletionStarted.promise
    expect(await lock.isHeld('saved')).toBe(true)

    await vi.advanceTimersByTimeAsync(LOCAL_CLEANUP_TIMEOUT_MS)
    expect(recovered).toMatchObject({ info: { sessionId: 'pending', remainingCount: 0 } })
    expect(await lock.isHeld('saved')).toBe(false)
    expect(await lock.isHeld('pending')).toBe(true)

    resumeDeletion.resolve()
    await deletionFinished.promise
    expect(await persistence.getSession('saved')).toMatchObject({ cleanupOnly: 'saved_status_unknown' })
    expect(await persistence.listChunkSeqs('saved')).toEqual([0, 1])
  } finally {
    resumeDeletion.resolve()
    await (await probe)?.claim.release()
    vi.useRealTimers()
  }

  expect(await probeRecoverableSessions(persistence, lock, USER, NOW, 'pending')).toBeNull()
  expect(await persistence.getSession('saved')).toBeNull()
})

test.each([false, true])('skips deletion already running in this page (expired: %s)', async (expired) => {
  const persistence = Object.assign(new InMemorySessionPersistence(), {
    isDeleting: (sessionId: string) => sessionId === 'deleting',
  })
  await persistence.putSession(baseSession({
    sessionId: 'deleting', cleanupOnly: 'started',
    createdAt: expired ? NOW - SESSION_MAX_AGE_MS : NOW - 1000,
  }))
  const remove = vi.spyOn(persistence, 'deleteSession')
  const lock = new FakeSessionLock()
  const acquire = vi.spyOn(lock, 'acquire')
  expect(await probeRecoverableSessions(persistence, lock, USER, NOW)).toBeNull()
  expect(remove).not.toHaveBeenCalled()
  expect(acquire).not.toHaveBeenCalled()
})

describe('probeRecoverableSessions truncation assessment', () => {
  let persistence: SessionPersistence
  let lock: FakeSessionLock

  beforeEach(() => {
    indexedDB = new IDBFactory()
    persistence = new InMemorySessionPersistence()
    lock = new FakeSessionLock()
  })

  async function probeWith(
    session: Partial<PersistedSession>,
    presence: RecordingPresence | null,
    readPresence?: () => RecordingPresence | null
  ) {
    await seed(persistence, baseSession({ sessionId: 's1', ...session }), [0, 1])
    return probeRecoverableSessions(
      persistence,
      lock,
      USER,
      NOW,
      null,
      readPresence ?? (() => presence)
    )
  }

  test('flags truncation when the recorder received >30s more than was persisted', async () => {
    const result = await probeWith(
      { lastChunkReceivedAt: 1000 },
      makePresence({ sessionId: 's1', lastChunkReceivedAt: 1000 + 40_000 })
    )
    expect(result?.info.mayBeTruncated).toBe(true)
  })

  test('does not flag a small captured-but-unsaved gap', async () => {
    const result = await probeWith(
      { lastChunkReceivedAt: 1000 },
      makePresence({ sessionId: 's1', lastChunkReceivedAt: 1000 + 5_000 })
    )
    expect(result?.info.mayBeTruncated).toBe(false)
  })

  test('ignores a large heartbeat gap when the chunk gap is small (pause-proof)', async () => {
    const result = await probeWith(
      { lastChunkReceivedAt: 1000 },
      makePresence({
        sessionId: 's1',
        lastChunkReceivedAt: 1000 + 1_000,
        heartbeatAt: 1000 + 60_000,
      })
    )
    expect(result?.info.mayBeTruncated).toBe(false)
  })

  test('never flags an interrupted upload (capture already complete)', async () => {
    const result = await probeWith(
      { phase: 'uploading', lastChunkReceivedAt: 1000 },
      makePresence({ sessionId: 's1', lastChunkReceivedAt: 1000 + 40_000 })
    )
    expect(result?.info.mayBeTruncated).toBe(false)
  })

  test('falls back to the armed flag when the snapshot is for another session', async () => {
    const result = await probeWith(
      { lastChunkReceivedAt: 1000, armed: false },
      makePresence({ sessionId: 'other', lastChunkReceivedAt: 1000 + 40_000 })
    )
    // Snapshot mismatch -> measurement skipped -> armed:false fallback warns.
    expect(result?.info.mayBeTruncated).toBe(true)
  })

  test('treats exactly the threshold as not truncated (strict >)', async () => {
    const result = await probeWith(
      { lastChunkReceivedAt: 1000 },
      makePresence({ sessionId: 's1', lastChunkReceivedAt: 1000 + 30_000 })
    )
    expect(result?.info.mayBeTruncated).toBe(false)
  })

  test('with no snapshot, flags a downgraded (unarmed) session', async () => {
    const result = await probeWith({ armed: false }, null)
    expect(result?.info.mayBeTruncated).toBe(true)
  })

  test('with no snapshot, does not flag an armed session', async () => {
    const result = await probeWith({ armed: true }, null)
    expect(result?.info.mayBeTruncated).toBe(false)
  })

  test('a throwing presence reader falls back to the armed flag', async () => {
    const result = await probeWith({ armed: false }, null, () => {
      throw new Error('localStorage blew up')
    })
    expect(result?.info.mayBeTruncated).toBe(true)
  })
})

describe('chunkStats summarizes without materializing blob bodies', () => {
  beforeEach(() => {
    indexedDB = new IDBFactory()
  })

  test.each(adapters)('$name returns count + totalBytes', async ({ make }) => {
    const persistence = make()
    await persistence.putSession(baseSession({ sessionId: 's1' }))
    await persistence.putChunk('s1', 0, new Blob([new Uint8Array(1024)]))
    await persistence.putChunk('s1', 1, new Blob([new Uint8Array(2048)]))
    await persistence.putChunk('s1', 2, new Blob([new Uint8Array(512)]))

    expect(await persistence.chunkStats('s1')).toEqual({
      count: 3,
      totalBytes: 1024 + 2048 + 512,
    })
    // Empty/unknown session reports zeros.
    expect(await persistence.chunkStats('missing')).toEqual({ count: 0, totalBytes: 0 })
  })
})
