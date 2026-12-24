import { afterEach, describe, expect, test, vi } from 'vitest'
import { FakeSessionLock } from '@/lib/recording/lock'
import { InMemorySessionPersistence } from '@/lib/recording/persistence/inMemory'
import {
  sweepExpiredSessions,
  SESSION_MAX_AGE_MS,
} from '@/lib/recording/persistence/gc'
import type { PersistedSession } from '@/lib/recording/persistence/types'
import { DEFAULT_TRANSCRIPTION_OPTIONS } from '@/contracts/transcription-options'

afterEach(() => vi.useRealTimers())

function makeSession(
  sessionId: string,
  createdAt: number
): PersistedSession {
  return {
    sessionId,
    userId: null,
    uploadIntentId: null,
    projectId: null,
    title: null,
    generatedTitle: null,
    keyTerms: [],
    transcriptionOptions: DEFAULT_TRANSCRIPTION_OPTIONS,
    codecMime: 'audio/webm',
    codecExtension: 'webm',
    deviceId: null,
    createdAt,
    startedAt: createdAt,
    lastResumeAt: createdAt,
    pausedAccumulatedMs: 0,
    bytesSoFar: 0,
    lastChunkSeq: null,
    lastChunkReceivedAt: null,
    phase: 'capturing',
    armed: true,
    failureReason: null,
  }
}

describe('sweepExpiredSessions', () => {
  const NOW = 1_000_000_000_000

  test('deletes sessions older than the max age and their chunks', async () => {
    const store = new InMemorySessionPersistence()
    const old = makeSession('old', NOW - SESSION_MAX_AGE_MS - 1)
    const fresh = makeSession('fresh', NOW - 1_000)
    await store.putSession(old)
    await store.putSession(fresh)
    await store.putChunk('old', 0, new Blob([new Uint8Array(10)]))

    const { deleted } = await sweepExpiredSessions(store, new FakeSessionLock(), await store.listSessions(), 'someone-else', NOW)

    expect(deleted).toBe(1)
    expect(await store.getSession('old')).toBeNull()
    expect(await store.listChunkSeqs('old')).toEqual([])
    expect(await store.getSession('fresh')).not.toBeNull()
  })

  test.each([null, 'foreign-user', { corrupt: true }])('expires incompatible rows with owner %p', async (userId) => {
    const store = new InMemorySessionPersistence()
    await store.putSession({ ...makeSession('old', NOW - SESSION_MAX_AGE_MS), userId,
      transcriptionOptions: { engine: 'retired' },
    } as unknown as PersistedSession)
    await sweepExpiredSessions(store, new FakeSessionLock(), await store.listSessions(), 'someone-else', NOW)
    expect(await store.getSession('old')).toBeNull()
  })

  test("keeps the signed-in person's own row however old it is", async () => {
    const store = new InMemorySessionPersistence()
    await store.putSession({ ...makeSession('mine', NOW - 10 * SESSION_MAX_AGE_MS), userId: 'me' })
    await store.putChunk('mine', 0, new Blob([new Uint8Array(10)]))
    const { deleted, survivors } = await sweepExpiredSessions(store, new FakeSessionLock(), await store.listSessions(), 'me', NOW)
    expect(deleted).toBe(0)
    expect(survivors.map((row) => row.sessionId)).toEqual(['mine'])
    expect(await store.listChunkSeqs('mine')).toEqual([0])
  })

  test.each([undefined, null, 'invalid', NaN, Infinity, NOW + 1])('retains unknown or future age %p', async (createdAt) => {
    const store = new InMemorySessionPersistence()
    await store.putSession({ ...makeSession('unknown', NOW), createdAt } as unknown as PersistedSession)
    await sweepExpiredSessions(store, new FakeSessionLock(), await store.listSessions(), 'someone-else', NOW)
    expect(await store.getSession('unknown')).not.toBeNull()
  })

  test.each(['userId', 'createdAt'] as const)('does not delete if %s changed under the claim', async (field) => {
    const store = new InMemorySessionPersistence()
    await store.putSession(makeSession('changed', NOW - SESSION_MAX_AGE_MS))
    const rows = await store.listSessions()
    if (field === 'userId') await store.patchSession('changed', { userId: 'known-owner' })
    else await store.putSession(makeSession('changed', NOW - SESSION_MAX_AGE_MS - 1))
    await sweepExpiredSessions(store, new FakeSessionLock(), rows, 'someone-else', NOW)
    expect(await store.getSession('changed')).not.toBeNull()
  })

  test('expiry continues at readiness before the three-second cap', async () => {
    vi.useFakeTimers()
    const store = new InMemorySessionPersistence()
    await store.putSession(makeSession('old', NOW - SESSION_MAX_AGE_MS))
    const began = Promise.withResolvers<void>()
    const first = Promise.withResolvers<void>()
    const finish = Promise.withResolvers<void>()
    vi.spyOn(store, 'deleteSession').mockImplementationOnce(() => { began.resolve(); return finish.promise })
    Object.assign(store, { deletionReady: () => first.promise })
    const lock = new FakeSessionLock()
    let done = false
    const sweep = sweepExpiredSessions(store, lock, await store.listSessions(), 'someone-else', NOW).then((result) => {
      done = true
      return result
    })
    try {
      await began.promise
      first.resolve()
      await vi.advanceTimersByTimeAsync(0)
      expect(done).toBe(true)
      expect(await lock.isHeld('old')).toBe(false)
      expect(await store.getSession('old')).not.toBeNull()
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      finish.resolve()
      await sweep
      vi.useRealTimers()
    }
  })

  test('keeps a session exactly at the boundary minus one ms', async () => {
    const store = new InMemorySessionPersistence()
    await store.putSession(makeSession('edge', NOW - SESSION_MAX_AGE_MS + 1))

    const { deleted } = await sweepExpiredSessions(store, new FakeSessionLock(), await store.listSessions(), 'someone-else', NOW)

    expect(deleted).toBe(0)
    expect(await store.getSession('edge')).not.toBeNull()
  })

  test('deletes a session exactly at the boundary', async () => {
    const store = new InMemorySessionPersistence()
    await store.putSession(makeSession('edge', NOW - SESSION_MAX_AGE_MS))

    const { deleted } = await sweepExpiredSessions(store, new FakeSessionLock(), await store.listSessions(), 'someone-else', NOW)

    expect(deleted).toBe(1)
  })

  test('leaves an expired row intact while a different claim is held', async () => {
    const store = new InMemorySessionPersistence()
    const old = makeSession('old', NOW - SESSION_MAX_AGE_MS)
    await store.putSession(old)
    const lock = new FakeSessionLock()
    const claim = await lock.acquire('active')
    const result = await sweepExpiredSessions(store, lock, [old], 'someone-else', NOW)
    expect(result.deleted).toBe(0)
    expect(await store.getSession('old')).not.toBeNull()
    expect(await lock.isHeld('active')).toBe(true)
    await claim?.release()
  })
})
