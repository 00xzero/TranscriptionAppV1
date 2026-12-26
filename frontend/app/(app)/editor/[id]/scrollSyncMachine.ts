export type ScrollSyncMode = 'following' | 'userScrolling' | 'seeking' | 'idle'

export type ScrollSyncCommand =
  | { type: 'SCROLL_TO_ACTIVE'; behavior: ScrollBehavior }
  | { type: 'ENSURE_ACTIVE_VISIBLE' }
  | { type: 'SCROLL_TO_TOP'; behavior: ScrollBehavior }
  | { type: 'CLEAR_USER_SCROLLED' }

export type ScrollSyncState = {
  mode: ScrollSyncMode
  /** The person's setting: whether to follow the audio without being asked. */
  autoFollow: boolean
  activeSegId?: string
  hasUserScrolled: boolean
  resumeModeAfterSeek: ScrollSyncMode | null
  seekLockUntil: number | null
  programmaticScrollUntil: number | null
  editBlocked: boolean
  popoverBlocked: boolean
}

export type ScrollSyncEvent =
  | { type: 'AUDIO_TICK'; now: number; segId?: string }
  | { type: 'USER_SCROLL'; now: number }
  | { type: 'PROGRAMMATIC_SCROLL_STARTED'; now: number; until: number }
  | { type: 'SEEK_STARTED'; now: number }
  | { type: 'SEEK_PREVIEW'; now: number; segId?: string }
  | { type: 'SEEK_COMMITTED'; now: number; segId?: string; lockSeekUntil?: number | null }
  | { type: 'SEGMENT_SEEK'; now: number; segId: string; lockSeekUntil: number }
  | { type: 'WORD_SEEK'; now: number; segId: string; lockSeekUntil: number }
  | { type: 'SEGMENT_JUMP'; now: number; segId: string; lockSeekUntil: number; behavior?: ScrollBehavior }
  | { type: 'AUTO_FOLLOW_SET'; now: number; on: boolean }
  | { type: 'FOLLOW_REQUESTED'; now: number }
  | { type: 'FOLLOW_SUSPENDED'; now: number; reason?: 'search' | 'ui' }
  | { type: 'EDIT_BLOCKED'; now: number }
  | { type: 'EDIT_UNBLOCKED'; now: number }
  | { type: 'POPOVER_BLOCKED'; now: number }
  | { type: 'POPOVER_UNBLOCKED'; now: number }
  | { type: 'RETURN_TO_TOP'; now: number }

export const createInitialScrollSyncState = (): ScrollSyncState => ({
  mode: 'following',
  autoFollow: true,
  activeSegId: undefined,
  hasUserScrolled: false,
  resumeModeAfterSeek: null,
  seekLockUntil: null,
  programmaticScrollUntil: null,
  editBlocked: false,
  popoverBlocked: false,
})

const clearExpiredLocks = (state: ScrollSyncState, now: number): ScrollSyncState => ({
  ...state,
  seekLockUntil: state.seekLockUntil !== null && state.seekLockUntil <= now ? null : state.seekLockUntil,
  programmaticScrollUntil:
    state.programmaticScrollUntil !== null && state.programmaticScrollUntil <= now
      ? null
      : state.programmaticScrollUntil,
})

export const isBlocked = (state: ScrollSyncState) => state.editBlocked || state.popoverBlocked

/** Following now, or as soon as the seek under way ends. */
const isFollowing = (state: ScrollSyncState) =>
  state.mode === 'following' || (state.mode === 'seeking' && state.resumeModeAfterSeek === 'following')

export const deriveScrollSyncFlags = (state: ScrollSyncState) => ({
  isFollowMode: state.mode === 'following' && !isBlocked(state),
  isSeeking: state.mode === 'seeking',
})

export function transitionScrollSyncState(
  currentState: ScrollSyncState,
  event: ScrollSyncEvent,
): { state: ScrollSyncState; commands: ScrollSyncCommand[] } {
  const result = transition(currentState, event)
  const next = result.state
  if (currentState.mode === next.mode &&
      currentState.autoFollow === next.autoFollow &&
      currentState.activeSegId === next.activeSegId &&
      currentState.hasUserScrolled === next.hasUserScrolled &&
      currentState.resumeModeAfterSeek === next.resumeModeAfterSeek &&
      currentState.seekLockUntil === next.seekLockUntil &&
      currentState.programmaticScrollUntil === next.programmaticScrollUntil &&
      currentState.editBlocked === next.editBlocked &&
      currentState.popoverBlocked === next.popoverBlocked) {
    return { state: currentState, commands: result.commands }
  }
  return result
}

function transition(
  currentState: ScrollSyncState,
  event: ScrollSyncEvent,
): { state: ScrollSyncState; commands: ScrollSyncCommand[] } {
  const state = clearExpiredLocks(currentState, event.now)
  const commands: ScrollSyncCommand[] = []

  switch (event.type) {
    case 'AUDIO_TICK': {
      if (state.mode === 'seeking') {
        return { state, commands }
      }
      if (state.seekLockUntil !== null && event.now < state.seekLockUntil) {
        return { state, commands }
      }
      if (!event.segId || event.segId === state.activeSegId) {
        return { state, commands }
      }
      const nextState = { ...state, activeSegId: event.segId }
      if (state.mode === 'following' && !isBlocked(nextState)) {
        commands.push({ type: 'SCROLL_TO_ACTIVE', behavior: 'smooth' })
      }
      return { state: nextState, commands }
    }

    case 'USER_SCROLL':
      return {
        state: {
          ...state,
          mode: 'userScrolling',
          hasUserScrolled: true,
          resumeModeAfterSeek: state.mode === 'seeking' ? 'userScrolling' : state.resumeModeAfterSeek,
        },
        commands,
      }

    case 'PROGRAMMATIC_SCROLL_STARTED':
      return {
        state: {
          ...state,
          programmaticScrollUntil: event.until,
        },
        commands,
      }

    case 'SEEK_STARTED':
      return {
        state: {
          ...state,
          mode: 'seeking',
          resumeModeAfterSeek: isBlocked(state) ? 'idle' : state.mode,
          seekLockUntil: null,
        },
        commands,
      }

    case 'SEEK_PREVIEW': {
      const nextState = event.segId && event.segId !== state.activeSegId
        ? { ...state, activeSegId: event.segId }
        : state
      if (
        event.segId &&
        event.segId !== state.activeSegId &&
        state.resumeModeAfterSeek === 'following' &&
        !isBlocked(nextState)
      ) {
        commands.push({ type: 'ENSURE_ACTIVE_VISIBLE' })
      }
      return { state: nextState, commands }
    }

    case 'SEEK_COMMITTED': {
      const nextState = {
        ...state,
        activeSegId: event.segId ?? state.activeSegId,
        mode: state.resumeModeAfterSeek ?? 'idle',
        resumeModeAfterSeek: null,
        seekLockUntil: event.lockSeekUntil === undefined ? state.seekLockUntil : event.lockSeekUntil,
      }
      if (nextState.mode === 'following' && nextState.activeSegId && !isBlocked(nextState)) {
        commands.push({ type: 'ENSURE_ACTIVE_VISIBLE' })
      }
      return { state: nextState, commands }
    }

    case 'SEGMENT_SEEK': {
      const nextState = {
        ...state,
        activeSegId: event.segId,
        seekLockUntil: event.lockSeekUntil,
      }
      if (state.mode === 'following' && !isBlocked(nextState)) {
        commands.push({ type: 'SCROLL_TO_ACTIVE', behavior: 'smooth' })
      }
      return { state: nextState, commands }
    }

    case 'WORD_SEEK': {
      const nextState = {
        ...state,
        activeSegId: event.segId,
        seekLockUntil: event.lockSeekUntil,
      }
      return {
        state: nextState,
        commands,
      }
    }

    // "Take me and the audio there", from the speakers sidebar or search. Unlike a click
    // on a card, the target is usually off screen, so the jump always scrolls,
    // exactly once, and resumes follow from the new spot, unless following is
    // turned off and nobody asked for it here. The caller closes any
    // edit or popover as it jumps; their UNBLOCKED events then change nothing.
    case 'SEGMENT_JUMP': {
      commands.push({ type: 'CLEAR_USER_SCROLLED' }, { type: 'SCROLL_TO_ACTIVE', behavior: event.behavior ?? 'smooth' })
      return {
        state: {
          ...state,
          mode: state.autoFollow || isFollowing(state) ? 'following' : 'idle',
          activeSegId: event.segId,
          seekLockUntil: event.lockSeekUntil,
          hasUserScrolled: false,
          resumeModeAfterSeek: null,
          editBlocked: false,
          popoverBlocked: false,
        },
        commands,
      }
    }

    // The setting changed. An edit or popover keeps its hold: following then
    // comes back as it always does, by asking for it.
    case 'AUTO_FOLLOW_SET': {
      const nextState: ScrollSyncState = { ...state, autoFollow: event.on }
      const from: ScrollSyncMode[] = event.on ? ['idle', 'userScrolling'] : ['following']
      const to: ScrollSyncMode = event.on ? 'following' : 'idle'
      if (event.on && isBlocked(state)) return { state: nextState, commands }
      if (state.mode === 'seeking') {
        if (from.includes(state.resumeModeAfterSeek ?? 'idle')) nextState.resumeModeAfterSeek = to
      } else if (from.includes(state.mode)) {
        nextState.mode = to
        if (event.on && state.activeSegId) commands.push({ type: 'ENSURE_ACTIVE_VISIBLE' })
      }
      return { state: nextState, commands }
    }

    case 'FOLLOW_REQUESTED': {
      const nextState: ScrollSyncState = {
        ...state,
        mode: isBlocked(state) ? 'idle' : 'following',
        hasUserScrolled: false,
        resumeModeAfterSeek: null,
      }
      commands.push({ type: 'CLEAR_USER_SCROLLED' })
      if (!isBlocked(nextState)) {
        if (nextState.activeSegId) commands.push({ type: 'SCROLL_TO_ACTIVE', behavior: 'auto' })
        else commands.push({ type: 'SCROLL_TO_TOP', behavior: 'auto' })
      }
      return { state: nextState, commands }
    }

    case 'FOLLOW_SUSPENDED':
      return {
        state: {
          ...state,
          mode: 'idle',
          resumeModeAfterSeek: state.mode === 'seeking' ? 'idle' : null,
        },
        commands,
      }

    case 'EDIT_BLOCKED': {
      const nextState = {
        ...state,
        editBlocked: true,
      }
      if (nextState.mode === 'following') nextState.mode = 'idle'
      if (nextState.mode === 'seeking' && nextState.resumeModeAfterSeek === 'following') {
        nextState.resumeModeAfterSeek = 'idle'
      }
      return { state: nextState, commands }
    }

    case 'EDIT_UNBLOCKED':
      return {
        state: {
          ...state,
          editBlocked: false,
        },
        commands,
      }

    case 'POPOVER_BLOCKED': {
      const nextState = {
        ...state,
        popoverBlocked: true,
      }
      if (nextState.mode === 'following') nextState.mode = 'idle'
      if (nextState.mode === 'seeking' && nextState.resumeModeAfterSeek === 'following') {
        nextState.resumeModeAfterSeek = 'idle'
      }
      return { state: nextState, commands }
    }

    case 'POPOVER_UNBLOCKED':
      return {
        state: {
          ...state,
          popoverBlocked: false,
        },
        commands,
      }

    case 'RETURN_TO_TOP':
      commands.push({ type: 'CLEAR_USER_SCROLLED' }, { type: 'SCROLL_TO_TOP', behavior: 'auto' })
      return {
        state: {
          ...state,
          mode: 'idle',
          hasUserScrolled: false,
        },
        commands,
      }
  }
}
