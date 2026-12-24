import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import {
  FakeSessionLock,
  NoWebLocksSessionLock,
  WebLocksSessionLock,
  recordingLockName,
} from '@/lib/recording/lock'
import {
  InMemorySessionPersistence,
  type PersistedSession,
} from '@/lib/recording/persistence'
import { DEFAULT_TRANSCRIPTION_OPTIONS } from '@/contracts/transcription-options'

describe('FakeSessionLock', () => {
  test('acquires a free session and reports it held; releases it', async () => {
    const lock = new FakeSessionLock()
    expect(await lock.isHeld('s1')).toBe(false)
    const claim = await lock.acquire('s1')
    expect(claim?.sessionId).toBe('s1')
    expect(await lock.isHeld('s1')).toBe(true)
    await claim?.release()
    expect(await lock.isHeld('s1')).toBe(false)
  })

  test('refuses to acquire a session owned elsewhere', async () => {
    const lock = new FakeSessionLock(new Set(['s1']))
    expect(await lock.isHeld('s1')).toBe(true)
    expect(await lock.acquire('s1')).toBeNull()
  })

  test('refuses to overwrite a different session it already holds', async () => {
    const lock = new FakeSessionLock()
    expect(await lock.acquire('s1')).not.toBeNull()
    expect(await lock.acquire('s1')).toBeNull()
    expect(await lock.acquire('s2')).toBeNull()
    expect(await lock.isHeld('s1')).toBe(true)
    expect(await lock.isHeld('s2')).toBe(false)
  })
})

describe('NoWebLocksSessionLock (degraded fallback)', () => {
  function rowWith(lastChunkReceivedAt: number | null): PersistedSession {
    return {
      sessionId: 's1',
      userId: 'u1',
      uploadIntentId: 'i1',
      projectId: null,
      title: null,
      generatedTitle: null,
      keyTerms: [],
      transcriptionOptions: DEFAULT_TRANSCRIPTION_OPTIONS,
      codecMime: 'audio/webm',
      codecExtension: 'webm',
      deviceId: null,
      createdAt: 0,
      startedAt: 0,
      lastResumeAt: null,
      pausedAccumulatedMs: 0,
      bytesSoFar: 8192,
      lastChunkSeq: 1,
      lastChunkReceivedAt,
      phase: 'capturing',
      armed: true,
      failureReason: null,
    }
  }

  test('claims one session per tab without cross-tab coordination', async () => {
    const lock = new NoWebLocksSessionLock(new InMemorySessionPersistence(), 30_000, () => 100_000)
    const first = await lock.acquire('s1')
    expect(first).not.toBeNull()
    expect(await lock.acquire('s2')).toBeNull()
    expect(await new NoWebLocksSessionLock(new InMemorySessionPersistence()).acquire('s1')).not.toBeNull()
    await first?.release()
    expect(await lock.acquire('s2')).not.toBeNull()
  })

  test('isHeld is true while chunks are fresh, false once stale', async () => {
    const persistence = new InMemorySessionPersistence()
    await persistence.putSession(rowWith(100_000))

    const fresh = new NoWebLocksSessionLock(persistence, 30_000, () => 110_000)
    expect(await fresh.isHeld('s1')).toBe(true) // 10s < 30s threshold

    const stale = new NoWebLocksSessionLock(persistence, 30_000, () => 200_000)
    expect(await stale.isHeld('s1')).toBe(false) // 100s > 30s threshold
  })

  test('isHeld is false for an unknown session', async () => {
    const lock = new NoWebLocksSessionLock(new InMemorySessionPersistence())
    expect(await lock.isHeld('missing')).toBe(false)
  })
})

describe('WebLocksSessionLock', () => {
  type LockCb = (lock: { name: string } | null) => unknown
  let heldNames: string[]
  let available: boolean
  let originalLocks: unknown

  beforeEach(() => {
    heldNames = []
    available = true
    originalLocks = (navigator as unknown as { locks?: unknown }).locks
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: {
        request: vi.fn((name: string, _opts: unknown, cb: LockCb) => {
          if (!available) return Promise.resolve(cb(null))
          heldNames.push(name)
          // Granted: callback's returned promise stays pending until release.
          return Promise.resolve(cb({ name }))
        }),
        query: vi.fn(async () => ({
          held: heldNames.map((name) => ({ name })),
          pending: [],
        })),
      },
    })
  })

  afterEach(() => {
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: originalLocks,
    })
  })

  test('acquires when available and reports the lock held by name', async () => {
    const lock = new WebLocksSessionLock()
    expect(await lock.acquire('s1')).not.toBeNull()
    expect(heldNames).toContain(recordingLockName('s1'))
    expect(await lock.isHeld('s1')).toBe(true)
  })

  test('releasing an old handle again cannot release a newer claim', async () => {
    const lock = new WebLocksSessionLock()
    const previous = await lock.acquire('s1')
    await previous?.release()
    const current = await lock.acquire('s1')
    expect(current).not.toBeNull()
    await previous?.release()
    expect(await lock.acquire('s2')).toBeNull()
    await current?.release()
    expect(await lock.acquire('s2')).not.toBeNull()
  })

  test('returns null immediately when the lock is not available (ifAvailable)', async () => {
    available = false
    const lock = new WebLocksSessionLock()
    expect(await lock.acquire('s1')).toBeNull()
  })

  test('treats query failures as held so recovery does not claim unknown ownership', async () => {
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: {
        request: vi.fn(),
        query: vi.fn(async () => {
          throw new Error('query failed')
        }),
      },
    })

    const lock = new WebLocksSessionLock()
    expect(await lock.isHeld('s1')).toBe(true)
  })
})

describe('degraded lock tolerant liveness', () => {
  test('holds a persisted row with unknown times', async () => {
    const persistence = new InMemorySessionPersistence()
    vi.spyOn(persistence, 'getSession').mockResolvedValue({
      sessionId: 'unknown-times', createdAt: null, startedAt: null, lastChunkReceivedAt: null,
    } as unknown as Awaited<ReturnType<typeof persistence.getSession>>)
    expect(await new NoWebLocksSessionLock(persistence).isHeld('unknown-times')).toBe(true)
  })

  test('a storage read failure remains held conservatively', async () => {
    const persistence = new InMemorySessionPersistence()
    vi.spyOn(persistence, 'getSession').mockRejectedValue(new Error('Unavailable'))
    const lock = new NoWebLocksSessionLock(persistence)
    expect(await lock.isHeld('unknown')).toBe(true)
  })
})
