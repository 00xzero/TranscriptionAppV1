import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { VirtuosoHandle, ListRange } from 'react-virtuoso'
import type { SegmentLayout } from '../types'
import {
  DEFAULT_EXPANDED_WAVEFORM_HEIGHT_PX,
  SYNC_OFFSET_MS,
  ACTIVE_CARD_VISIBILITY_MARGIN_PX,
  getNextWaveformCollapsed,
  shouldCollapseWaveform,
} from '../utils'
import { useScrollSyncMachine } from './useScrollSyncMachine'
import { useUserScrollDetection } from './useUserScrollDetection'

export function useTranscriptSync({
  segments,
  editingId,
  speakerPopover,
  followAudio,
}: {
  segments: readonly SegmentLayout[]
  editingId: string | null
  speakerPopover: unknown
  /** The person's setting: whether to follow the audio without being asked. */
  followAudio: boolean
}) {
  const [syncDirection, setSyncDirection] = useState<'up' | 'down'>('down')
  const [scrollParent, setScrollParent] = useState<HTMLElement | null>(null)
  const [listStarted, setListStarted] = useState(false)
  const [listDrawn, setListDrawn] = useState(false)
  const [waveformCollapsed, setWaveformCollapsed] = useState(false)
  const [expandedWaveformHeight, setExpandedWaveformHeight] = useState(DEFAULT_EXPANDED_WAVEFORM_HEIGHT_PX)

  const virtuosoRef = useRef<VirtuosoHandle>(null)
  const transcriptScrollRef = useRef<HTMLDivElement | null>(null)
  const expandedWaveformRef = useRef<HTMLDivElement | null>(null)
  const expandedWaveformHeightRef = useRef(DEFAULT_EXPANDED_WAVEFORM_HEIGHT_PX)
  const waveformCollapsedRef = useRef(waveformCollapsed)
  const waveformInitializedRef = useRef(false)
  const waveformTransitioningRef = useRef(false)
  const waveformTransitionTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const visibleRangeRef = useRef<ListRange>({ startIndex: 0, endIndex: 0 })
  const rangeUpdatePending = useRef(false)
  const segmentsRef = useRef(segments)
  const prevEditingBlockedRef = useRef<boolean>(false)
  const prevPopoverBlockedRef = useRef<boolean>(false)

  useLayoutEffect(() => { segmentsRef.current = segments }, [segments])

  const scrollContainerRef = useCallback((el: HTMLDivElement | null) => {
    transcriptScrollRef.current = el
    setScrollParent(el)
  }, [])

  const measureExpandedWaveform = useCallback(() => {
    if (waveformCollapsedRef.current || waveformTransitioningRef.current) return
    const el = expandedWaveformRef.current
    if (!el) return
    const rectHeight = el.getBoundingClientRect().height
    const nextHeight = rectHeight > 0 ? rectHeight : el.offsetHeight
    if (!Number.isFinite(nextHeight) || nextHeight <= 0) return
    expandedWaveformHeightRef.current = nextHeight
    setExpandedWaveformHeight((currentHeight) =>
      Math.abs(currentHeight - nextHeight) > 1 ? nextHeight : currentHeight
    )
  }, [])

  const expandedWaveformContainerRef = useCallback((el: HTMLDivElement | null) => {
    expandedWaveformRef.current = el
    measureExpandedWaveform()
  }, [measureExpandedWaveform])

  useEffect(() => {
    measureExpandedWaveform()
    const el = expandedWaveformRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => measureExpandedWaveform())
    observer.observe(el)
    return () => observer.disconnect()
  }, [measureExpandedWaveform])

  useLayoutEffect(() => {
    if (!waveformInitializedRef.current) {
      waveformInitializedRef.current = true
      waveformCollapsedRef.current = waveformCollapsed
      if (!waveformCollapsed) {
        measureExpandedWaveform()
      }
      return
    }

    if (waveformTransitionTimeoutRef.current) {
      clearTimeout(waveformTransitionTimeoutRef.current)
    }
    waveformTransitioningRef.current = true
    waveformCollapsedRef.current = waveformCollapsed
    if (!waveformCollapsed) {
      measureExpandedWaveform()
    }
    waveformTransitionTimeoutRef.current = setTimeout(() => {
      waveformTransitioningRef.current = false
      if (!waveformCollapsedRef.current) {
        measureExpandedWaveform()
      }
    }, 350)
    return () => {
      if (waveformTransitionTimeoutRef.current) {
        clearTimeout(waveformTransitionTimeoutRef.current)
      }
    }
  }, [measureExpandedWaveform, waveformCollapsed])

  const shouldCollapseForCurrentScroll = useCallback(() => {
    const container = transcriptScrollRef.current
    if (!container) return false
    return shouldCollapseWaveform(container.scrollTop, expandedWaveformHeightRef.current)
  }, [])

  const refreshWaveformCollapse = useCallback(() => {
    const container = transcriptScrollRef.current
    if (!container) return
    setWaveformCollapsed((currentCollapsed) =>
      getNextWaveformCollapsed(
        currentCollapsed,
        container.scrollTop,
        expandedWaveformHeightRef.current,
      )
    )
  }, [])

  const findActiveSegmentId = useCallback((tMs: number) => {
    if (segmentsRef.current.length === 0) return undefined
    const tAdj = Math.max(0, tMs - SYNC_OFFSET_MS)
    for (const seg of segmentsRef.current) {
      if (seg.start_ms > tAdj) break
      if (tAdj <= seg.end_ms) return seg.id
    }
    return undefined
  }, [])

  const scrollToSegmentIndexImpl = useCallback((idx: number, { smooth = false }: { smooth?: boolean } = {}) => {
    const range = visibleRangeRef.current
    const buffer = 10
    const isNearby = idx >= range.startIndex - buffer && idx <= range.endIndex + buffer
    virtuosoRef.current?.scrollToIndex({
      index: idx,
      align: 'center',
      behavior: smooth && isNearby ? 'smooth' : 'auto',
    })
  }, [])

  const isActiveSegmentSafelyVisible = useCallback((segId?: string) => {
    if (!segId) return false
    const container = transcriptScrollRef.current
    if (!container) return false
    const card = container.querySelector<HTMLElement>(`[data-segment-id="${segId}"]`)
    if (!card) return false
    const containerRect = container.getBoundingClientRect()
    const cardRect = card.getBoundingClientRect()
    const topBound = containerRect.top + ACTIVE_CARD_VISIBILITY_MARGIN_PX
    const bottomBound = containerRect.bottom - ACTIVE_CARD_VISIBILITY_MARGIN_PX
    return cardRect.top >= topBound && cardRect.bottom <= bottomBound
  }, [])

  const ensureActiveSegmentVisible = useCallback((segId?: string) => {
    if (!segId) return
    const idx = segmentsRef.current.findIndex((s) => s.id === segId)
    if (idx < 0) return
    if (isActiveSegmentSafelyVisible(segId)) return
    scrollToSegmentIndexImpl(idx, { smooth: false })
  }, [isActiveSegmentSafelyVisible, scrollToSegmentIndexImpl])

  const centerActiveSegment = useCallback((segId?: string, behavior: ScrollBehavior = 'smooth') => {
    if (!segId) return
    const idx = segmentsRef.current.findIndex((s) => s.id === segId)
    if (idx < 0) return
    scrollToSegmentIndexImpl(idx, { smooth: behavior === 'smooth' })
  }, [scrollToSegmentIndexImpl])

  const machine = useScrollSyncMachine({
    onScrollToActive: (state, behavior) => centerActiveSegment(state.activeSegId, behavior),
    onEnsureActiveVisible: (state) => ensureActiveSegmentVisible(state.activeSegId),
    onScrollToTop: (_state, behavior) => {
      transcriptScrollRef.current?.scrollTo({ top: 0, behavior })
    },
  })
  const {
    state: machineState,
    stateRef: machineStateRef,
    flags,
    send: sendMachine,
    markProgrammaticScroll,
    isProgrammaticScrollActive,
    resumeFollow,
    suspendFollow,
    startSeek,
    previewSeek: previewMachineSeek,
    commitSeek: commitMachineSeek,
    onWordSeek: markWordSeek,
    onSegmentSeek: markSegmentSeek,
    onSegmentJump,
    handleReturnToTop: returnToTop,
  } = machine

  const activeIds = {
    segId: machineState.activeSegId,
    wordKey: undefined,
  }

  const scrollToSegmentIndex = useCallback((idx: number, opts?: { smooth?: boolean }) => {
    markProgrammaticScroll()
    scrollToSegmentIndexImpl(idx, opts)
  }, [markProgrammaticScroll, scrollToSegmentIndexImpl])

  const updateSyncDirection = useCallback(() => {
    const range = visibleRangeRef.current
    const { activeSegId } = machineStateRef.current
    if (!activeSegId) return
    const activeIdx = segmentsRef.current.findIndex((segment) => segment.id === activeSegId)
    if (activeIdx < 0) return
    if (activeIdx < range.startIndex) setSyncDirection('up')
    else if (activeIdx > range.endIndex) setSyncDirection('down')
  }, [machineStateRef])

  const handleRangeChanged = useCallback((range: ListRange) => {
    visibleRangeRef.current = range
    setListStarted(true)
    if (rangeUpdatePending.current) return
    rangeUpdatePending.current = true
    // Virtuoso can report from a child layout effect before segmentsRef has
    // the committed rows. Keep the range immediately but defer the comparison.
    void Promise.resolve().then(() => {
      rangeUpdatePending.current = false
      updateSyncDirection()
    })
  }, [updateSyncDirection])

  // Virtuoso first draws one row to measure it, on a page still one screen
  // tall, and only later makes room for the rest: padding for the rows not drawn.
  useEffect(() => {
    if (!listStarted || listDrawn) return
    const list = transcriptScrollRef.current?.querySelector<HTMLElement>('[data-testid="virtuoso-item-list"]')
    if (!list) return
    const check = () => {
      if (list.childElementCount >= segmentsRef.current.length || parseFloat(list.style.paddingBottom) > 0) setListDrawn(true)
    }
    check()
    const changes = new MutationObserver(check)
    changes.observe(list, { attributes: true, attributeFilter: ['style'], childList: true })
    return () => changes.disconnect()
  }, [listStarted, listDrawn])

  useEffect(() => {
    updateSyncDirection()
  }, [updateSyncDirection, machineState.activeSegId, segments])

  // Collapse waveform once most of the in-flow player has scrolled away.
  useEffect(() => {
    const container = transcriptScrollRef.current
    if (!container) return
    const handleScroll = () => {
      if (machineStateRef.current.mode === 'seeking') return
      refreshWaveformCollapse()
    }
    container.addEventListener('scroll', handleScroll, { passive: true })
    return () => container.removeEventListener('scroll', handleScroll)
  }, [machineStateRef, refreshWaveformCollapse])

  useEffect(() => {
    const isBlocked = !!editingId
    if (prevEditingBlockedRef.current === isBlocked) return
    prevEditingBlockedRef.current = isBlocked
    sendMachine({ type: isBlocked ? 'EDIT_BLOCKED' : 'EDIT_UNBLOCKED', now: Date.now() })
  }, [editingId, sendMachine])

  useEffect(() => {
    const isBlocked = !!speakerPopover
    if (prevPopoverBlockedRef.current === isBlocked) return
    prevPopoverBlockedRef.current = isBlocked
    sendMachine({ type: isBlocked ? 'POPOVER_BLOCKED' : 'POPOVER_UNBLOCKED', now: Date.now() })
  }, [speakerPopover, sendMachine])

  useEffect(() => {
    // Only a change of the setting counts, so it never undoes a scroll or a
    // press of Sync to audio.
    if (machineStateRef.current.autoFollow === followAudio) return
    sendMachine({ type: 'AUTO_FOLLOW_SET', now: Date.now(), on: followAudio })
  }, [followAudio, machineStateRef, sendMachine])

  // Stable, so a re-render between a wheel turn and its scroll doesn't
  // re-attach the detector and forget the turn.
  const onUserScroll = useCallback(() => {
    sendMachine({ type: 'USER_SCROLL', now: Date.now() })
  }, [sendMachine])

  useUserScrollDetection({
    container: scrollParent,
    disabled: !!speakerPopover,
    isProgrammaticScrollActive,
    onUserScroll,
  })

  const onAudioTick = useCallback((tMs: number) => {
    const segId = findActiveSegmentId(tMs)
    sendMachine({ type: 'AUDIO_TICK', now: Date.now(), segId })
    return segId
  }, [findActiveSegmentId, sendMachine])

  const previewSeek = useCallback((tMs: number) => {
    const segId = findActiveSegmentId(tMs)
    previewMachineSeek(segId)
    return segId
  }, [findActiveSegmentId, previewMachineSeek])

  const commitSeek = useCallback((tMs: number, opts?: { lockSeek?: boolean }) => {
    const segId = findActiveSegmentId(tMs)
    const nextState = commitMachineSeek(segId, opts)
    return segId ?? nextState.activeSegId
  }, [commitMachineSeek, findActiveSegmentId])

  const onWordSeek = useCallback((segId: string) => {
    markWordSeek(segId)
  }, [markWordSeek])

  const onSegmentSeek = markSegmentSeek

  const handleReturnToTop = useCallback(() => {
    setWaveformCollapsed(false)
    returnToTop()
  }, [returnToTop])

  return {
    mode: machineState.mode,
    syncDirection,
    isFollowMode: flags.isFollowMode,
    hasUserScrolled: machineState.hasUserScrolled,
    activeIds,
    resumeFollow,
    suspendFollow,
    scrollParent,
    /** Whether the list has its full height. A scroll asked for before that can be lost. */
    listDrawn,
    waveformCollapsed, setWaveformCollapsed,
    expandedWaveformContainerRef,
    expandedWaveformHeight,
    shouldCollapseForCurrentScroll,
    virtuosoRef,
    transcriptScrollRef,
    scrollContainerRef,
    findActiveSegmentId,
    handleRangeChanged,
    scrollToSegmentIndex,
    isSegmentSafelyVisible: isActiveSegmentSafelyVisible,
    markProgrammaticScroll,
    handleReturnToTop,
    onAudioTick,
    startSeek,
    previewSeek,
    commitSeek,
    onWordSeek,
    onSegmentSeek,
    onSegmentJump,
  }
}
