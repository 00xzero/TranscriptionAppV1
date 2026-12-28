import { useEffect, useRef, useSyncExternalStore } from 'react'
import { AccountChangedError } from '@/lib/auth/account-boundary'
import { withinLimit } from '@/lib/withinLimit'
import { deleteTranscriptRequest } from './delete-client'
import { deleteRefusal } from './deleteErrors'

/** Longer than a delete may wait for a save that is running (55 s), so that a slow answer is still heard. */
export const ANSWER_LIMIT_MS = 90_000
/** Waits before asking again about one whose answer never came. After the last try the queue pauses. */
export const ASK_AGAIN_MS = [1_000, 3_000] as const

export type DeleteTarget = { id: string; title: string }
/** One that is still there, or may be. `reason` is why, null when no answer says whether it is deleted. */
export type DeleteTrouble = DeleteTarget & { reason: string | null }

export type DeleteRun = {
  current: DeleteTarget
  /** Which one `current` is, of `total`. */
  position: number
  total: number
  /** How many haven't been started. */
  waiting: number
  /**
   * `asking-again`: an answer never came, and the same delete is being asked
   * for again, which is safe. `paused`: nor did the ones after it.
   * `stopping`: Stop was pressed, with `current` already under way.
   */
  phase: 'asking' | 'asking-again' | 'paused' | 'stopping'
}

export type DeletesState = {
  /** Those under way or waiting. Nothing else may be done with one. The same set until one joins or leaves. */
  deleting: ReadonlySet<string>
  /** Those confirmed deleted from this tab. An older read of a list may still hold them. */
  deleted: ReadonlySet<string>
  /** Null when there is nothing to delete. */
  run: DeleteRun | null
  troubles: readonly DeleteTrouble[]
}

/** What a run came to: those deleted, and how many Stop kept from being started. */
export type DeletesDone = { deleted: readonly DeleteTarget[]; kept: number }

const NONE: ReadonlySet<string> = new Set()
const IDLE: DeletesState = { deleting: NONE, deleted: NONE, run: null, troubles: [] }

/**
 * Deletes transcripts one at a time, for as long as the page lives. It keeps
 * its state apart from the lists, which go on following other changes.
 *
 * What it says of a transcript is only ever what the server answered. One
 * whose answer never came is asked about again; the queue doesn't go on
 * without knowing, so at most one at a time is in doubt.
 */
export function createDeleteQueue(request = deleteTranscriptRequest) {
  type Item = DeleteTarget & { userId: string }

  let state = IDLE
  const listeners = new Set<() => void>()

  let waiting: Item[] = []
  let current: Item | null = null
  let phase: 'asking' | 'asking-again' | 'paused' = 'asking'
  /** Stop was pressed while `current` was under way: it isn't asked about again. */
  let lastTry = false
  let deletedNow: DeleteTarget[] = []
  let total = 0
  /** Those Stop kept from being started. */
  let kept = new Set<string>()
  /** Ends the wait before asking again, or the pause. */
  let wake = () => {}
  /** A new one for each `close`, so that an answer still on its way then finds nothing to change. */
  let life = {}
  let onDone: (done: DeletesDone) => void = () => {}

  const publish = (change: Partial<DeletesState> = {}) => {
    state = {
      ...state,
      ...change,
      run: current && {
        current,
        position: total - waiting.length,
        total,
        waiting: waiting.length,
        phase: lastTry && waiting.length === 0 ? 'stopping' : phase,
      },
    }
    for (const listener of listeners) listener()
  }
  const reserved = () => new Set([...(current ? [current.id] : []), ...waiting.map(({ id }) => id)])

  /** Waits for `ms`, or without it until `wake` is called. */
  const wait = (ms?: number) => new Promise<void>((resolve) => {
    const timer = ms === undefined ? undefined : setTimeout(() => wake(), ms)
    wake = () => {
      clearTimeout(timer)
      wake = () => {}
      resolve()
    }
  })

  /** Asks until there is an answer: null once it is deleted, else why not, as a trouble's `reason`. */
  const settle = async ({ id, userId }: Item, alive: () => boolean): Promise<{ reason: string | null } | null> => {
    for (let tries = 0; ; tries++) {
      phase = tries === 0 ? 'asking' : 'asking-again'
      publish()
      try {
        await withinLimit(ANSWER_LIMIT_MS, () => new Error('The delete took too long to answer.'),
          (signal) => request(id, userId, signal))
        return null
      } catch (error) {
        if (!alive()) return null
        if (error instanceof AccountChangedError) throw error
        console.error('[transcripts] Failed to delete a transcript:', error)
        const reason = deleteRefusal(error)
        if (reason !== null || lastTry) return { reason }
      }
      if (tries < ASK_AGAIN_MS.length) {
        phase = 'asking-again'
        publish()
        await wait(ASK_AGAIN_MS[tries])
      } else {
        phase = 'paused'
        publish()
        await wait()
        tries = -1
      }
      if (!alive()) return null
      if (lastTry) return { reason: null }
    }
  }

  const work = async () => {
    const mine = life
    const alive = () => life === mine
    while (waiting.length > 0) {
      const item = waiting.shift()!
      current = item
      lastTry = false
      let trouble: { reason: string | null } | null
      try {
        trouble = await settle(item, alive)
      } catch {
        // The page belongs to an account that is no longer signed in: nothing more is sent for it.
        if (alive()) close()
        return
      }
      if (!alive()) return
      const { id, title } = item
      if (trouble) {
        state = { ...state, troubles: [...state.troubles, { id, title, ...trouble }] }
      } else {
        deletedNow.push({ id, title })
        state = { ...state, deleted: new Set(state.deleted).add(id) }
      }
      current = null
      state = { ...state, deleting: reserved() }
    }
    const done = { deleted: deletedNow, kept: kept.size }
    reset()
    publish()
    onDone(done)
  }

  const reset = () => {
    waiting = []
    current = null
    lastTry = false
    deletedNow = []
    total = 0
    kept = new Set()
  }

  /** Stops for good, with whatever wasn't started left as it is. For the page's account going. */
  const close = () => {
    life = {}
    wake()
    reset()
    publish(IDLE)
  }

  return {
    getState: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    /** Every one is reserved at once, though they are deleted one after another. */
    add(targets: readonly DeleteTarget[], userId: string) {
      const taken = new Set([...state.deleting, ...state.deleted])
      const added = targets.filter(({ id }) => !taken.has(id) && taken.add(id))
      if (added.length === 0) return
      const ids = new Set(added.map(({ id }) => id))
      waiting.push(...added.map(({ id, title }) => ({ id, title, userId })))
      total += added.length
      for (const id of ids) kept.delete(id)
      const troubles = state.troubles.filter(({ id }) => !ids.has(id))
      const idle = current === null
      publish({ deleting: reserved(), troubles })
      if (idle) void work()
    },
    /** Lets go of every one not started. The one under way may still be deleted, and its answer is waited for. */
    stop() {
      if (!current) return
      for (const { id } of waiting) kept.add(id)
      total -= waiting.length
      waiting = []
      lastTry = true
      publish({ deleting: reserved() })
      wake()
    },
    /** Goes on from a pause. */
    resume() {
      if (state.run?.phase === 'paused') wake()
    },
    /** Forgets some troubles: the person has read them. */
    dismiss(troubles: readonly DeleteTrouble[]) {
      publish({ troubles: state.troubles.filter((each) => !troubles.includes(each)) })
    },
    /** `done` hears what each run came to. */
    open(done: (done: DeletesDone) => void) { onDone = done },
    close,
  }
}

/** The page's one queue. A page belongs to one account for its whole life, and closes this when that ends (DeleteNotices). */
export const deleteQueue = createDeleteQueue()

export const useDeletes = (): DeletesState =>
  useSyncExternalStore(deleteQueue.subscribe, deleteQueue.getState, () => IDLE)

/**
 * Whether a transcript is being deleted from this tab, or waits to be. Whatever
 * acts on a transcript asks this as it acts, and not only as it is drawn.
 */
export const isBeingDeleted = (id: string): boolean => deleteQueue.getState().deleting.has(id)

/** Refused here, with nothing sent: a transcript it was for is being deleted from this tab. */
export class BeingDeletedError extends Error {}

/**
 * Runs `after` when the queue comes to rest having deleted something, for a
 * list that nothing else tells of it.
 */
export function useAfterDeletes(after: () => void): void {
  const { deleted, run } = useDeletes()
  const known = useRef(deleted)
  useEffect(() => {
    if (run || known.current === deleted) return
    known.current = deleted
    after()
  }, [deleted, run, after])
}
