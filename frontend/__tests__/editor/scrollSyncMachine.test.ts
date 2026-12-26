import { describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { useScrollSyncMachine } from '@/app/(app)/editor/[id]/hooks/useScrollSyncMachine'
import {
  createInitialScrollSyncState,
  type ScrollSyncState,
  transitionScrollSyncState,
} from '@/app/(app)/editor/[id]/scrollSyncMachine'

describe('the setting to follow the audio', () => {
  const shown = { ...createInitialScrollSyncState(), activeSegId: 's1' }
  const set = (state: ScrollSyncState, on: boolean) => transitionScrollSyncState(state, { type: 'AUTO_FOLLOW_SET', now: 10, on })
  const off = set(shown, false).state
  const tick = (state: ScrollSyncState) => transitionScrollSyncState(state, { type: 'AUDIO_TICK', now: 20, segId: 's2' })
  const jump = (state: ScrollSyncState) => transitionScrollSyncState(state, { type: 'SEGMENT_JUMP', now: 20, segId: 's3', lockSeekUntil: 30 })

  it('stops the scrolling when it is turned off, and still scrolls to a jump, once', () => {
    expect(tick(shown).commands).toEqual([{ type: 'SCROLL_TO_ACTIVE', behavior: 'smooth' }])
    expect(tick(off).commands).toEqual([])
    const jumped = jump(off)
    expect(jumped.commands).toContainEqual({ type: 'SCROLL_TO_ACTIVE', behavior: 'smooth' })
    expect(jumped.state.mode).toBe('idle')
  })

  it('leaves Sync to audio working while it is off, through a jump too', () => {
    const asked = transitionScrollSyncState(off, { type: 'FOLLOW_REQUESTED', now: 12 }).state
    expect(tick(asked).commands).toEqual([{ type: 'SCROLL_TO_ACTIVE', behavior: 'smooth' }])
    expect(jump(asked).state.mode).toBe('following')
  })

  it('shows the current passage at once when it is turned on, unless something is being edited', () => {
    const scrolled = transitionScrollSyncState(off, { type: 'USER_SCROLL', now: 11 }).state
    for (const state of [off, scrolled]) {
      const on = set(state, true)
      expect(on.state).toMatchObject({ mode: 'following', autoFollow: true })
      expect(on.commands).toEqual([{ type: 'ENSURE_ACTIVE_VISIBLE' }])
    }
    const editing = transitionScrollSyncState(off, { type: 'EDIT_BLOCKED', now: 11 }).state
    expect(set(editing, true)).toMatchObject({ state: { mode: 'idle', autoFollow: true }, commands: [] })
  })

  it('takes effect once a seek under way ends', () => {
    const start = (state: ScrollSyncState) => transitionScrollSyncState(state, { type: 'SEEK_STARTED', now: 11 }).state
    const end = (state: ScrollSyncState) => transitionScrollSyncState(state, { type: 'SEEK_COMMITTED', now: 12 }).state
    expect(end(set(start(shown), false).state).mode).toBe('idle')
    expect(end(set(start(off), true).state).mode).toBe('following')
    const editing = transitionScrollSyncState(start(off), { type: 'EDIT_BLOCKED', now: 11 }).state
    expect(end(set(editing, true).state).mode).toBe('idle')
  })
})

describe('scrollSyncMachine', () => {
  it('reuses the same state on an unchanged tick or repeated user scroll', () => {
    const following = { ...createInitialScrollSyncState(), activeSegId: 's1' }
    const tick = transitionScrollSyncState(following, { type: 'AUDIO_TICK', now: 10, segId: 's1' })
    expect(tick.state).toBe(following)
    expect(tick.commands).toEqual([])
    const first = transitionScrollSyncState(following, { type: 'USER_SCROLL', now: 11 }).state
    expect(transitionScrollSyncState(first, { type: 'USER_SCROLL', now: 12 }).state).toBe(first)
  })

  it('publishes real lock expiry even when nothing else changes', () => {
    const previous = {
      ...createInitialScrollSyncState(), mode: 'userScrolling' as const, hasUserScrolled: true,
      seekLockUntil: 12, programmaticScrollUntil: 13,
    }
    const first = transitionScrollSyncState(previous, { type: 'USER_SCROLL', now: 12 }).state
    expect(first).not.toBe(previous)
    expect(first).toMatchObject({ seekLockUntil: null, programmaticScrollUntil: 13 })
    const second = transitionScrollSyncState(first, { type: 'USER_SCROLL', now: 13 }).state
    expect(second).not.toBe(first)
    expect(second.programmaticScrollUntil).toBeNull()
    expect(transitionScrollSyncState(second, { type: 'USER_SCROLL', now: 14 }).state).toBe(second)
  })

  it('keeps follow commands when the requested follow state is already in place', () => {
    const previous = { ...createInitialScrollSyncState(), activeSegId: 's1' }
    const next = transitionScrollSyncState(previous, { type: 'FOLLOW_REQUESTED', now: 10 })
    expect(next.state).toBe(previous)
    expect(next.commands).toContainEqual({ type: 'SCROLL_TO_ACTIVE', behavior: 'auto' })
  })

  it('executes the scroll command when Follow is already active', () => {
    const onScrollToActive = vi.fn()
    const { result } = renderHook(() => useScrollSyncMachine({
      onScrollToActive,
      onEnsureActiveVisible: vi.fn(),
      onScrollToTop: vi.fn(),
    }))
    act(() => { result.current.send({ type: 'AUDIO_TICK', now: Date.now(), segId: 's1' }) })
    onScrollToActive.mockClear()
    const before = result.current.state

    act(() => { expect(result.current.resumeFollow()).toBe(before) })
    expect(onScrollToActive).toHaveBeenCalledTimes(1)
    expect(onScrollToActive).toHaveBeenCalledWith(before, 'auto')
  })

  it('moves from following to userScrolling on user scroll', () => {
    const { state } = transitionScrollSyncState(createInitialScrollSyncState(), {
      type: 'USER_SCROLL',
      now: 100,
    })

    expect(state.mode).toBe('userScrolling')
    expect(state.hasUserScrolled).toBe(true)
  })

  it('stores the previous mode when seeking starts from following', () => {
    const { state } = transitionScrollSyncState(createInitialScrollSyncState(), {
      type: 'SEEK_STARTED',
      now: 100,
    })

    expect(state.mode).toBe('seeking')
    expect(state.resumeModeAfterSeek).toBe('following')
  })

  it('stores idle as the previous mode when seeking starts from idle', () => {
    const suspended = transitionScrollSyncState(createInitialScrollSyncState(), {
      type: 'FOLLOW_SUSPENDED',
      now: 100,
    }).state

    const { state } = transitionScrollSyncState(suspended, {
      type: 'SEEK_STARTED',
      now: 120,
    })

    expect(state.mode).toBe('seeking')
    expect(state.resumeModeAfterSeek).toBe('idle')
  })

  it('returns to the previous mode when a seek commits', () => {
    const seeking = transitionScrollSyncState(createInitialScrollSyncState(), {
      type: 'SEEK_STARTED',
      now: 100,
    }).state

    const { state, commands } = transitionScrollSyncState(seeking, {
      type: 'SEEK_COMMITTED',
      now: 150,
      segId: 's1',
      lockSeekUntil: 3150,
    })

    expect(state.mode).toBe('following')
    expect(state.activeSegId).toBe('s1')
    expect(commands).toContainEqual({ type: 'ENSURE_ACTIVE_VISIBLE' })
  })

  it('suspends follow without counting as user scroll', () => {
    const { state } = transitionScrollSyncState(createInitialScrollSyncState(), {
      type: 'FOLLOW_SUSPENDED',
      now: 100,
      reason: 'search',
    })

    expect(state.mode).toBe('idle')
    expect(state.hasUserScrolled).toBe(false)
  })

  it('preserves prior manual-scroll state when follow is suspended for search', () => {
    const scrolled = transitionScrollSyncState(createInitialScrollSyncState(), {
      type: 'USER_SCROLL',
      now: 100,
    }).state

    const { state } = transitionScrollSyncState(scrolled, {
      type: 'FOLLOW_SUSPENDED',
      now: 150,
      reason: 'search',
    })

    expect(state.mode).toBe('idle')
    expect(state.hasUserScrolled).toBe(true)
  })

  it('does not resume follow after a seek commits if follow was suspended mid-seek', () => {
    const seeking = transitionScrollSyncState(createInitialScrollSyncState(), {
      type: 'SEEK_STARTED',
      now: 100,
    }).state

    const suspended = transitionScrollSyncState(seeking, {
      type: 'FOLLOW_SUSPENDED',
      now: 120,
      reason: 'search',
    }).state

    const { state, commands } = transitionScrollSyncState(suspended, {
      type: 'SEEK_COMMITTED',
      now: 150,
      segId: 's1',
      lockSeekUntil: 3150,
    })

    expect(state.mode).toBe('idle')
    expect(commands).not.toContainEqual({ type: 'ENSURE_ACTIVE_VISIBLE' })
  })

  it('returns to idle and emits scroll-to-top on return to top', () => {
    const { state, commands } = transitionScrollSyncState(createInitialScrollSyncState(), {
      type: 'RETURN_TO_TOP',
      now: 100,
    })

    expect(state.mode).toBe('idle')
    expect(commands).toContainEqual({ type: 'SCROLL_TO_TOP', behavior: 'auto' })
  })

  it('suppresses audio tick updates while seek lock is active', () => {
    const locked = transitionScrollSyncState(createInitialScrollSyncState(), {
      type: 'SEGMENT_SEEK',
      now: 100,
      segId: 's1',
      lockSeekUntil: 3100,
    }).state

    const { state } = transitionScrollSyncState(locked, {
      type: 'AUDIO_TICK',
      now: 500,
      segId: 's2',
    })

    expect(state.activeSegId).toBe('s1')
  })

  it('clears an existing seek lock when a committed seek requests lockSeek=false', () => {
    const locked = transitionScrollSyncState(createInitialScrollSyncState(), {
      type: 'SEGMENT_SEEK',
      now: 100,
      segId: 's1',
      lockSeekUntil: 3100,
    }).state

    const { state } = transitionScrollSyncState(locked, {
      type: 'SEEK_COMMITTED',
      now: 150,
      segId: 's2',
      lockSeekUntil: null,
    })

    expect(state.seekLockUntil).toBeNull()
    expect(state.activeSegId).toBe('s2')
  })

  it('does not auto-resume follow mode when edit blocking ends', () => {
    const blocked = transitionScrollSyncState(createInitialScrollSyncState(), {
      type: 'EDIT_BLOCKED',
      now: 100,
    }).state

    expect(blocked.mode).toBe('idle')

    const { state } = transitionScrollSyncState(blocked, {
      type: 'EDIT_UNBLOCKED',
      now: 200,
    })

    expect(state.mode).toBe('idle')
    expect(state.editBlocked).toBe(false)
  })

  it('does not auto-resume follow mode when popover blocking ends', () => {
    const blocked = transitionScrollSyncState(createInitialScrollSyncState(), {
      type: 'POPOVER_BLOCKED',
      now: 100,
    }).state

    expect(blocked.mode).toBe('idle')

    const { state } = transitionScrollSyncState(blocked, {
      type: 'POPOVER_UNBLOCKED',
      now: 200,
    })

    expect(state.mode).toBe('idle')
    expect(state.popoverBlocked).toBe(false)
  })

  it('clears expired programmatic scroll suppression timestamps during later events', () => {
    const suppressed = transitionScrollSyncState(createInitialScrollSyncState(), {
      type: 'PROGRAMMATIC_SCROLL_STARTED',
      now: 100,
      until: 350,
    }).state

    const { state } = transitionScrollSyncState(suppressed, {
      type: 'USER_SCROLL',
      now: 400,
    })

    expect(state.programmaticScrollUntil).toBeNull()
    expect(state.mode).toBe('userScrolling')
  })
})

describe('SEGMENT_JUMP', () => {
  const from = {
    following: createInitialScrollSyncState(),
    idle: transitionScrollSyncState(createInitialScrollSyncState(), { type: 'FOLLOW_SUSPENDED', now: 1 }).state,
    userScrolling: transitionScrollSyncState(createInitialScrollSyncState(), { type: 'USER_SCROLL', now: 1 }).state,
    editBlocked: transitionScrollSyncState(createInitialScrollSyncState(), { type: 'EDIT_BLOCKED', now: 1 }).state,
    popoverBlocked: transitionScrollSyncState(createInitialScrollSyncState(), { type: 'POPOVER_BLOCKED', now: 1 }).state,
  }

  it.each(Object.entries(from))('from %s, scrolls to the target exactly once and follows from there', (_name, start) => {
    const { state, commands } = transitionScrollSyncState(start, {
      type: 'SEGMENT_JUMP',
      now: 100,
      segId: 's9',
      lockSeekUntil: 3100,
    })

    expect(commands.filter((command) => command.type === 'SCROLL_TO_ACTIVE')).toEqual([
      { type: 'SCROLL_TO_ACTIVE', behavior: 'smooth' },
    ])
    expect(state).toMatchObject({
      mode: 'following',
      activeSegId: 's9',
      seekLockUntil: 3100,
      hasUserScrolled: false,
      editBlocked: false,
      popoverBlocked: false,
    })
  })

  it('leaves nothing for the closing edit to undo', () => {
    const jumped = transitionScrollSyncState(from.editBlocked, {
      type: 'SEGMENT_JUMP', now: 100, segId: 's9', lockSeekUntil: 3100,
    }).state
    const { state, commands } = transitionScrollSyncState(jumped, { type: 'EDIT_UNBLOCKED', now: 120 })

    expect(state.mode).toBe('following')
    expect(commands).toEqual([])
  })
})
