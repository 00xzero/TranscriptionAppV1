/** @vitest-environment node */
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { z } from 'zod'

vi.mock('@/lib/capture/upload', () => ({ runCaptureUpload: vi.fn() }))

import { DEFAULT_TRANSCRIPTION_OPTIONS } from '@/contracts/transcription-options'
import { createFakeStream, installMediaRecorderMock } from '@/__mocks__/MediaRecorder'
import { cleanUpConfirmedHandoff, hasConfirmedHandoffInPage } from '@/lib/recording/confirmedHandoff'
import {
  FakeOwnerLock,
  FakeSessionLock,
  __setOwnerLockForTesting,
  __setSessionLockForTesting,
} from '@/lib/recording/lock'
import {
  IndexedDBSessionPersistence,
  __setPersistenceForTesting,
  type PersistedSession,
} from '@/lib/recording/persistence'
import { probeRecoverableSessions } from '@/lib/recording/recovery'
import { __resetForTesting, attachAndStart, getSnapshot } from '@/lib/recording/session'
import { setIdentity } from '@/lib/recording/sessionIdentity'
import { store } from '@/lib/recording/sessionStore'

const USER = 'integrity-owner'
const audio = () => new Blob([new Uint8Array(8192)])

function session(sessionId: string, overrides: Partial<PersistedSession> = {}): PersistedSession {
  return {
    sessionId,
    userId: USER,
    uploadIntentId: `intent-${sessionId}`,
    projectId: null,
    title: 'Integrity fixture',
    generatedTitle: null,
    keyTerms: [],
    transcriptionOptions: DEFAULT_TRANSCRIPTION_OPTIONS,
    codecMime: 'audio/webm',
    codecExtension: 'webm',
    deviceId: null,
    createdAt: Date.now() - 1000,
    startedAt: null,
    lastResumeAt: null,
    pausedAccumulatedMs: 0,
    bytesSoFar: 0,
    lastChunkSeq: 1,
    lastChunkReceivedAt: null,
    phase: 'capturing',
    armed: true,
    failureReason: null,
    ...overrides,
  }
}

/** Model altered persisted data without passing it through the Blob-only writer. */
async function putRawChunk(sessionId: string, seq: number, value: unknown): Promise<void> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('olivetti-recording', 1)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('chunks', 'readwrite')
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error)
      tx.objectStore('chunks').put(value, [sessionId, seq])
    })
  } finally {
    db.close()
  }
}

async function within<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Recording recovery did not settle')), 1000)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

function failSecondDeleteBatch() {
  const transaction = IDBDatabase.prototype.transaction
  let batches = 0
  return vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (this: IDBDatabase, ...args) {
    if (args[0] === 'chunks' && args[1] === 'readwrite' && ++batches === 2) {
      throw new DOMException('Later delete batch failed', 'QuotaExceededError')
    }
    return transaction.apply(this, args)
  })
}

let persistence: IndexedDBSessionPersistence

beforeEach(() => {
  __resetForTesting()
  indexedDB = new IDBFactory()
  persistence = new IndexedDBSessionPersistence()
})

afterEach(() => {
  __resetForTesting()
  vi.restoreAllMocks()
})

test('a confirmed handoff fences old recovery readers before any audio deletion commits', async () => {
  // The pre-feature reader only accepts these phases and ignores unknown fields.
  const olderReader = z.object({ phase: z.enum(['capturing', 'uploading']) })
  const id = 'handoff-before-delete'
  await persistence.putSession(session(id, { bytesSoFar: 8192, lastChunkSeq: 0 }))
  await persistence.putChunk(id, 0, audio())
  expect(olderReader.safeParse(await persistence.getSession(id)).success).toBe(true)
  vi.spyOn(persistence, 'deleteSession').mockRejectedValue(new Error('Deletion unavailable'))

  await cleanUpConfirmedHandoff(persistence, id, USER, 'started').completion

  const saved = await persistence.getSession(id)
  expect(saved).toMatchObject({ phase: 'cleanup', cleanupOnly: 'started' })
  expect(hasConfirmedHandoffInPage(id, USER)).toBe(false)
  expect(await persistence.listChunkSeqs(id)).toEqual([0])
  expect(olderReader.safeParse(saved).success).toBe(false)
  expect(await within(probeRecoverableSessions(persistence, new FakeSessionLock(), USER))).toBeNull()
})

test.each([
  ['null', null],
  ['string', 'unreadable'],
  ['ArrayBuffer', new ArrayBuffer(8192)],
])('an unreadable %s chunk retains its row and lets recovery offer the next recording', async (_name, value) => {
  await persistence.putSession(session('unreadable'))
  await putRawChunk('unreadable', 0, value)
  await persistence.putChunk('unreadable', 1, audio())
  await persistence.putSession(session('next', { createdAt: Date.now() - 5000, bytesSoFar: 8192 }))
  await persistence.putChunk('next', 0, audio())
  const remove = vi.spyOn(persistence, 'deleteSession')

  const result = await within(probeRecoverableSessions(persistence, new FakeSessionLock(), USER))
  try {
    expect(result?.info.sessionId).toBe('next')
    expect(await persistence.getSession('unreadable')).not.toBeNull()
    expect(await persistence.listChunkSeqs('unreadable')).toEqual([0, 1])
    expect(remove).not.toHaveBeenCalled()
  } finally {
    await result?.claim.release()
  }
})

test('a new recording starts while an unreadable null chunk remains saved', async () => {
  await persistence.putSession(session('unreadable-start'))
  await putRawChunk('unreadable-start', 0, null)
  installMediaRecorderMock()
  setIdentity({ userId: USER, ready: true })
  __setPersistenceForTesting(persistence)
  __setSessionLockForTesting(new FakeSessionLock())
  __setOwnerLockForTesting(new FakeOwnerLock(false))

  await within(attachAndStart({
    stream: createFakeStream(),
    codec: { mime: 'audio/webm', extension: 'webm' },
    title: 'New recording',
    keyTerms: [],
    transcriptionOptions: DEFAULT_TRANSCRIPTION_OPTIONS,
    projectId: null,
    deviceId: null,
    maxBytes: 1024 * 1024,
  }))
  await store.runtime.writeQueue?.whenSettled()
  expect(getSnapshot().state).toBe('recording')
  expect(await persistence.getSession('unreadable-start')).not.toBeNull()
  expect(await persistence.listChunkSeqs('unreadable-start')).toEqual([0])
})

test.each([false, true])('negative keys cannot leave recoverable audio after readiness and a later failure (confirmed handoff: %s)', async (handoff) => {
  const id = handoff ? 'negative-handoff' : 'negative-delete'
  await persistence.putSession(session(id, { bytesSoFar: 6 * 8192 }))
  for (const seq of [-5, -4, -3, -2, -1, 0]) await putRawChunk(id, seq, audio())
  const failure = failSecondDeleteBatch()
  let completion: Promise<void> | undefined
  if (handoff) {
    vi.spyOn(persistence, 'patchSession').mockRejectedValueOnce(new Error('Cleanup marker write failed'))
    const remove = persistence.deleteSession.bind(persistence)
    vi.spyOn(persistence, 'deleteSession').mockImplementation((...args) => {
      completion = remove(...args)
      return completion
    })
    await cleanUpConfirmedHandoff(persistence, id, USER, 'started').completion
    expect(hasConfirmedHandoffInPage(id, USER)).toBe(false)
  } else {
    completion = persistence.deleteSession(id)
  }
  if (!completion) throw new Error('Deletion did not start')
  const rejected = expect(completion).rejects.toThrow('Later delete batch failed')
  await persistence.deletionReady(id)
  await rejected
  failure.mockRestore()

  expect(await persistence.getSession(id)).not.toBeNull()
  expect(await persistence.listChunkSeqs(id)).toEqual([])
  const result = await within(probeRecoverableSessions(persistence, new FakeSessionLock(), USER))
  try {
    expect(result).toBeNull()
  } finally {
    await result?.claim.release()
  }
})
