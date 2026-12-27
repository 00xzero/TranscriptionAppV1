import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { AccountChangedError } from '@/lib/auth/account-boundary'
import { DeleteTranscriptRequestError } from '@/lib/transcripts/delete-client'
import { ANSWER_LIMIT_MS, createDeleteQueue, type DeletesDone } from '@/lib/transcripts/deleteQueue'

vi.mock('@/infra/workos/access-token', () => ({ getAccessToken: vi.fn(), notifyAccountChanged: vi.fn() }))

const row = (id: string) => ({ id, title: `Title ${id}` })
const LOST = () => new TypeError('Failed to fetch')
const refused = (reason: string) => new DeleteTranscriptRequestError(502, { error: reason })

/** A queue whose answers the test gives, one request at a time. */
function start(ids: string[]) {
  const asked: { id: string; userId: string; signal?: AbortSignal; succeed: () => void; fail: (error: Error) => void }[] = []
  const queue = createDeleteQueue((id, userId, signal) =>
    new Promise<void>((succeed, fail) => asked.push({ id, userId, signal, succeed, fail })))
  const done = vi.fn<(done: DeletesDone) => void>()
  queue.open(done)
  queue.add(ids.map(row), 'person-a')
  const settle = () => vi.advanceTimersByTimeAsync(0)
  return {
    queue, asked, done, settle,
    succeed: async () => { asked.at(-1)!.succeed(); await settle() },
    fail: async (error: Error) => { asked.at(-1)!.fail(error); await settle() },
    /** Loses every answer until the queue pauses. */
    loseAll: async () => {
      for (let i = 0; i < 3; i++) {
        asked.at(-1)!.fail(LOST())
        await vi.advanceTimersByTimeAsync(3_000)
      }
    },
    deleting: () => [...queue.getState().deleting],
    deleted: () => [...queue.getState().deleted],
    run: () => queue.getState().run,
    troubles: () => queue.getState().troubles.map(({ id, reason }) => [id, reason]),
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

test('reserves every one at once, and asks for one at a time, for the account that began', async () => {
  const { asked, deleting, deleted, run, done, succeed } = start(['a', 'b', 'c'])
  expect(deleting()).toEqual(['a', 'b', 'c'])
  expect(asked.map(({ id, userId }) => [id, userId])).toEqual([['a', 'person-a']])
  expect(run()).toMatchObject({ position: 1, total: 3, waiting: 2, phase: 'asking' })

  await succeed()
  expect(deleting()).toEqual(['b', 'c'])
  expect(deleted()).toEqual(['a'])
  expect(run()).toMatchObject({ current: { title: 'Title b' }, position: 2, total: 3 })
  await succeed()
  await succeed()
  expect(asked.map(({ id }) => id)).toEqual(['a', 'b', 'c'])
  expect(run()).toBeNull()
  expect(done).toHaveBeenCalledExactlyOnceWith({ deleted: ['a', 'b', 'c'].map(row), kept: 0 })
})

test('one already in the queue, or already deleted, is not asked for twice', async () => {
  const { queue, asked, run, succeed } = start(['a', 'b'])
  queue.add([row('b'), row('c'), row('c')], 'person-a')
  expect(run()).toMatchObject({ total: 3 })
  await succeed()
  queue.add([row('a')], 'person-a')
  await succeed()
  await succeed()
  expect(asked.map(({ id }) => id)).toEqual(['a', 'b', 'c'])
})

describe('an answer that never comes', () => {
  test('is asked for again, and only the answer that does come counts', async () => {
    const { asked, run, deleting, deleted, troubles, fail, succeed } = start(['a', 'b'])
    await fail(LOST())
    expect(run()).toMatchObject({ phase: 'asking-again', current: { id: 'a' } })
    expect(deleting()).toEqual(['a', 'b'])
    expect(deleted()).toEqual([])
    await vi.advanceTimersByTimeAsync(1_000)
    // It had gone through: the route now answers that it is gone, which the request counts as deleted.
    await succeed()
    expect(asked.map(({ id }) => id)).toEqual(['a', 'a', 'b'])
    expect(deleted()).toEqual(['a'])
    expect(troubles()).toEqual([])
  })

  test('is given up after a time limit, which covers the whole answer', async () => {
    const { asked, run } = start(['a'])
    await vi.advanceTimersByTimeAsync(ANSWER_LIMIT_MS - 1)
    expect(run()).toMatchObject({ phase: 'asking' })
    await vi.advanceTimersByTimeAsync(1)
    expect(asked[0].signal?.aborted).toBe(true)
    expect(run()).toMatchObject({ phase: 'asking-again' })
    await vi.advanceTimersByTimeAsync(1_000)
    expect(asked).toHaveLength(2)
  })

  test('three times pauses the queue, which goes on when asked to', async () => {
    const { queue, asked, run, deleting, deleted, loseAll, succeed } = start(['a', 'b'])
    await loseAll()
    await vi.advanceTimersByTimeAsync(600_000)
    expect(asked.map(({ id }) => id)).toEqual(['a', 'a', 'a'])
    expect(run()).toMatchObject({ phase: 'paused', waiting: 1, current: { id: 'a' } })
    expect(deleting()).toEqual(['a', 'b'])
    queue.resume()
    await vi.advanceTimersByTimeAsync(0)
    await succeed()
    expect(deleted()).toEqual(['a'])
    expect(run()).toMatchObject({ phase: 'asking', current: { id: 'b' } })
  })

  test.each([
    ['a gateway’s page', new DeleteTranscriptRequestError(502, null)],
    ['a route that heard nothing from the database', new DeleteTranscriptRequestError(502, { error: 'Who knows', unconfirmed: true })],
    ['a session the server could not check', new DeleteTranscriptRequestError(401, { error: 'Unauthorized' })],
  ])('includes %s', async (_what, error) => {
    const { run, troubles, fail } = start(['a'])
    await fail(error)
    expect(run()).toMatchObject({ phase: 'asking-again' })
    expect(troubles()).toEqual([])
  })
})

describe('one that is refused', () => {
  test('is let go of with the route’s own reason, and the rest go on', async () => {
    const { queue, asked, done, deleting, troubles, fail, succeed } = start(['a', 'b'])
    // Its files went, and the row could not.
    await fail(refused('Some files could not be removed.'))
    expect(deleting()).toEqual(['b'])
    expect(troubles()).toEqual([['a', 'Some files could not be removed.']])
    await succeed()
    expect(done).toHaveBeenCalledExactlyOnceWith({ deleted: [row('b')], kept: 0 })

    queue.add(queue.getState().troubles, 'person-a')
    expect(troubles()).toEqual([])
    expect(deleting()).toEqual(['a'])
    expect(asked.at(-1)!.id).toBe('a')
  })
})

describe('Stop', () => {
  test('lets go of those not started at once, and still counts the one under way', async () => {
    const { queue, asked, done, run, deleting, deleted, succeed } = start(['a', 'b', 'c'])
    queue.stop()
    expect(deleting()).toEqual(['a'])
    expect(run()).toMatchObject({ phase: 'stopping' })
    await succeed()
    await vi.advanceTimersByTimeAsync(600_000)
    expect(asked.map(({ id }) => id)).toEqual(['a'])
    expect(deleted()).toEqual(['a'])
    expect(done).toHaveBeenCalledExactlyOnceWith({ deleted: [row('a')], kept: 2 })
  })

  test('during an answer that never comes leaves that one not confirmed, and asks no more', async () => {
    const { queue, asked, run, deleting, deleted, troubles } = start(['a', 'b'])
    await vi.advanceTimersByTimeAsync(5_000)
    queue.stop()
    await vi.advanceTimersByTimeAsync(ANSWER_LIMIT_MS + 60_000)
    expect(asked).toHaveLength(1)
    expect(run()).toBeNull()
    expect(deleting()).toEqual([])
    expect(deleted()).toEqual([])
    expect(troubles()).toEqual([['a', null]])
  })

  test('between tries cancels the next one', async () => {
    const { queue, asked, done, troubles, run, fail, settle } = start(['a', 'b'])
    await fail(LOST())
    queue.stop()
    await settle()
    expect(run()).toBeNull()
    expect(troubles()).toEqual([['a', null]])
    expect(done).toHaveBeenCalledExactlyOnceWith({ deleted: [], kept: 1 })
    await vi.advanceTimersByTimeAsync(600_000)
    expect(asked).toHaveLength(1)
  })

  test('from a pause leaves the one in doubt not confirmed', async () => {
    const { queue, troubles, deleting, loseAll, settle } = start(['a', 'b'])
    await loseAll()
    queue.stop()
    await settle()
    expect(troubles()).toEqual([['a', null]])
    expect(deleting()).toEqual([])
  })

  test('while more are added goes on with those only', async () => {
    const { queue, asked, done, run, deleting, succeed } = start(['a', 'b', 'c'])
    queue.stop()
    queue.add([row('c')], 'person-a')
    expect(deleting()).toEqual(['a', 'c'])
    expect(run()).toMatchObject({ phase: 'asking', position: 1, total: 2 })
    await succeed()
    await succeed()
    expect(asked.map(({ id }) => id)).toEqual(['a', 'c'])
    expect(done).toHaveBeenCalledExactlyOnceWith({ deleted: [row('a'), row('c')], kept: 1 })
  })
})

describe('once the account has gone', () => {
  test('a request refused for that sends nothing more and lets go of them all', async () => {
    const { asked, done, run, deleting, troubles, fail } = start(['a', 'b'])
    await fail(new AccountChangedError())
    await vi.advanceTimersByTimeAsync(600_000)
    expect(asked).toHaveLength(1)
    expect(run()).toBeNull()
    expect(deleting()).toEqual([])
    expect(troubles()).toEqual([])
    expect(done).not.toHaveBeenCalled()
  })

  test.each(['while one is under way', 'between tries'])('closing %s starts no other, whatever is answered later', async (when) => {
    const { queue, asked, done, deleting, succeed, fail } = start(['a', 'b'])
    if (when === 'between tries') await fail(LOST())
    queue.close()
    expect(deleting()).toEqual([])
    await succeed()
    await vi.advanceTimersByTimeAsync(600_000)
    expect(asked).toHaveLength(1)
    expect(done).not.toHaveBeenCalled()
  })
})
