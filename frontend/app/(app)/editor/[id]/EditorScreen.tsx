"use client"
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useRouter } from 'next/navigation'
import { useScrubberFocus } from '@/lib/audio/useScrubberFocus'
import AudioPlayer from '@/components/AudioPlayer'
import FindReplaceModal from '@/components/FindReplaceModal'
import CollapsibleWaveform, { MiniWaveformProgress } from '@/components/CollapsibleWaveform'
import FloatingPlayerDeck from '@/components/FloatingPlayerDeck'
import Waveform from '@/components/Waveform'
import { Button } from '@/components/ui/button'
import { LoadingStatus } from '@/components/ui/loading-status'
import { toast } from '@/components/ui/toaster'
import { DeleteTranscriptDialog } from '@/components/DeleteTranscriptDialog'
import ExportModal from '@/components/ExportModal'
import { MoveTranscriptDialog } from '@/components/Projects/MoveTranscriptDialog'
import { useTranscriptsData } from '@/lib/projects/ProjectsProvider'
import { transcriptActionTarget } from '@/lib/transcripts/actions'
import { useTranscriptActions } from '@/lib/transcripts/useTranscriptActions'
import TranscriptList from './components/TranscriptList'
import { TranscriptTextStatus } from './components/TranscriptTextStatus'
import SyncToAudioButton from './components/SyncToAudioButton'
import EditorHeader from './components/EditorHeader'
import { EditorSpeakerPopover } from './components/EditorSpeakerPopover'
import { SpeakerSummaryButton } from './components/SpeakerSummaryButton'
import { SpeakersSidebar, SpeakersSidebarText, type SpeakersSidebarHandle } from './components/SpeakersSidebar'
import { useEditorData, wordTimingsFailedToast } from './hooks/useEditorData'
import { useTranscriptTitleEditing } from './hooks/useTranscriptTitleEditing'
import { useMeetingDateEditing } from './hooks/useMeetingDateEditing'
import { useTranscriptTags } from './hooks/useTranscriptTags'
import { EditorTagRow } from './components/EditorTagRow'
import { useTranscriptMutations } from './hooks/useTranscriptMutations'
import { useSpeakerAssignments } from './hooks/useSpeakerAssignments'
import { useEditorWriteQueue } from './hooks/useEditorWriteQueue'
import { useLiveStore } from './hooks/useLiveStore'
import { useSegmentSplit } from './hooks/useSegmentSplit'
import { useTranscriptSync } from './hooks/useTranscriptSync'
import { useEditorPlayback } from './hooks/useEditorPlayback'
import { useTranscriptSearch } from './hooks/useTranscriptSearch'
import { useOpenAtLine } from './hooks/useOpenAtLine'
import { useEditorKeyboardShortcuts } from './hooks/useEditorKeyboardShortcuts'
import { useSpeakerOverview } from './hooks/useSpeakerOverview'
import { useKeepReadingPosition } from './hooks/useKeepReadingPosition'
import { createSegmentLocator } from './utils'
import { useSegmentHolds } from './hooks/useSegmentHolds'
import { useSegmentLayout } from './hooks/useSegmentLayout'
import { useEditorHistory, type HistoryTarget, type RepairResult } from './hooks/useEditorHistory'
import { useTextHistory } from './hooks/useTextHistory'
import { useLeaveEditor } from './hooks/useLeaveEditor'
import LeaveEditorDialog from './components/LeaveEditorDialog'
import WaveformNotice from './components/WaveformNotice'
import { SendClosed, useUntilAnswered } from '@/lib/editor/untilAnswered'
import { publishUndoControls } from '@/lib/editor/undoControls'
import { usePreferences } from '@/lib/settings/usePreferences'
import { fetchTranscriptById } from '@/lib/supabase/queries'
import { STALE_TOAST } from '@/lib/people/errors'
import { engineLabel } from '@/core/transcription/engines/capabilities'
import type { EditorTranscript } from '@/contracts/editor'
import type { LineAddress } from '@/core/search/line-address'

const noSegmentOnServer = () => undefined
const noPositionOnServer = () => false

export default function EditorScreen({ transcriptId, initialMetadata = null, openAt = null }: {
  transcriptId: string
  initialMetadata?: EditorTranscript | null
  /** The line the address asks for. */
  openAt?: LineAddress | null
}) {
  const router = useRouter()
  const { mutateTranscripts } = useTranscriptsData()
  const { preferences, ready: preferencesReady } = usePreferences()

  // 1. Data layer. Words that arrive out of step with the segments shown, or
  // that failed to load, come back with a reload of both, set up below once
  // the write queue and the text drafts exist.
  const reloadContentRef = useRef<(retryWordMismatch: boolean) => void>(() => {})
  const reloadContent = useCallback(() => reloadContentRef.current(true), [])
  const retryWordsAfterMismatch = useCallback(() => reloadContentRef.current(false), [])
  const refreshSpeakersRef = useRef<() => Promise<boolean>>(async () => false)
  const refreshSpeakers = useCallback(() => refreshSpeakersRef.current(), [])
  const readMissingPeopleRef = useRef<() => void>(() => {})
  const readMissingPeople = useCallback(() => readMissingPeopleRef.current(), [])
  const deletedRef = useRef<() => void>(() => {})
  const onDeleted = useCallback(() => deletedRef.current(), [])
  const reportWordLoadFailure = useCallback(() => toast(wordTimingsFailedToast(reloadContent)), [reloadContent])
  const data = useEditorData(transcriptId, reloadContent, refreshSpeakers, initialMetadata)
  const segmentLayout = useSegmentLayout(data.segments)
  const actionTarget = useMemo(() => transcriptActionTarget({
    id: transcriptId,
    title: data.transcriptTitle,
    project_id: data.transcriptProjectId,
    // The editor opens only finished ones.
    status: 'completed',
  }, `Untitled (${transcriptId.slice(0, 8)}...)`), [transcriptId, data.transcriptTitle, data.transcriptProjectId])
  const transcriptActions = useTranscriptActions()

  // 2. Mutation hooks. Every write (text saves, speaker actions, splits,
  // titles) runs through one queue, and reads segments and words from the live
  // stores. Each write is sent until the database answers it; every one
  // recognises its own earlier success, so a resend is always safe.
  const enqueue = useEditorWriteQueue()
  const { send, reconnecting, isReconnecting, close: closeSender } = useUntilAnswered()
  const holds = useSegmentHolds(isReconnecting, reconnecting)
  // The history reveals and refreshes through hooks set up after it.
  const bridge = useRef({
    reveal: (_target: HistoryTarget) => {},
    refresh: async (_historyNotice?: string): Promise<RepairResult> => false,
    hasDrafts: (): boolean => false,
  })
  const reveal = useCallback((target: HistoryTarget) => bridge.current.reveal(target), [])
  const refreshAll = useCallback((historyNotice?: string) => bridge.current.refresh(historyNotice), [])
  const hasDrafts = useCallback(() => bridge.current.hasDrafts(), [])
  const history = useEditorHistory({ enqueue, holds, reveal, refresh: refreshAll, hasDrafts, isReconnecting, reconnecting })
  const { clear: clearHistory } = history
  const externalChange = useCallback((quiet: boolean) => {
    clearHistory(quiet ? undefined : 'This changed elsewhere')
  }, [clearHistory])
  const segmentsStore = useLiveStore(data.segments, data.setSegments)
  const speakersStore = useLiveStore(data.speakers, data.setSpeakers)
  const wordsStore = useLiveStore(data.wordsBySegment, data.setWordsBySegment)
  const editing = useTranscriptMutations({
    transcriptId,
    segments: segmentsStore,
    speakers: speakersStore,
    words: wordsStore,
    enqueue,
    send,
    onExternalChange: externalChange,
    onDeleted,
    onWordLoadFailure: reportWordLoadFailure,
    onWordMismatch: retryWordsAfterMismatch,
    onSpeakersReloaded: readMissingPeople,
  })
  const textHistory = useTextHistory(history, editing)
  const handleTitleSaved = useCallback((newTitle: string | null) => {
    mutateTranscripts((current) =>
      current.map((transcript) =>
        transcript.id === transcriptId
          ? { ...transcript, title: newTitle }
          : transcript
      )
    )
  }, [mutateTranscripts, transcriptId])

  const title = useTranscriptTitleEditing({
    transcriptId,
    transcriptTitle: data.transcriptTitle,
    setTranscriptTitle: data.setTranscriptTitle,
    onTitleSaved: handleTitleSaved,
    send,
    history,
    holds,
  })

  const handleMeetingDateSaved = useCallback((date: string | null) => {
    mutateTranscripts((current) => current.map((transcript) =>
      transcript.id === transcriptId ? { ...transcript, meeting_date: date } : transcript))
  }, [mutateTranscripts, transcriptId])

  const meetingDate = useMeetingDateEditing({
    transcriptId,
    meetingDate: data.transcriptMeetingDate,
    setMeetingDate: data.setTranscriptMeetingDate,
    onSaved: handleMeetingDateSaved,
    send,
    history,
    holds,
  })

  // Leaving waits for what the editor has not saved yet.
  const leaving = useLeaveEditor({ queue: enqueue, editing, unsavedTitle: title.unsavedTitle, reconnecting })
  const { abandon } = leaving
  const finishDeletion = useCallback(() => {
    abandon()
    closeSender()
    router.replace('/transcripts')
  }, [abandon, closeSender, router])
  useEffect(() => { deletedRef.current = finishDeletion }, [finishDeletion])

  const speakerHook = useSpeakerAssignments({
    transcriptId,
    speakers: data.speakers,
    speakersStore,
    segments: data.segments,
    segmentLayout,
    segmentsStore,
    peopleContext: data.peopleContext,
    setPeopleContext: data.setPeopleContext,
    enqueue,
    reloadSegments: editing.reloadSegments,
    refreshDate: meetingDate.refresh,
    isLoaded: data.isLoaded,
    send,
    history,
    holds,
  })

  const { refresh: refreshSpeakersNow, readMissingPeople: readMissingPeopleNow } = speakerHook
  useEffect(() => {
    refreshSpeakersRef.current = () => enqueue(refreshSpeakersNow, 'read')
    readMissingPeopleRef.current = readMissingPeopleNow
  }, [enqueue, refreshSpeakersNow, readMissingPeopleNow])

  const { reloadSegments } = editing
  useEffect(() => {
    reloadContentRef.current = (retryWordMismatch) => {
      void enqueue(async () => {
        if (!(await reloadSegments({ refreshWords: true, retryWordMismatch }))) reportWordLoadFailure()
      }, 'read').catch((error: unknown) => {
        // A closed editor has nothing to show it on; anything else is a bug.
        if (!(error instanceof SendClosed)) console.error('[editor] failed to reload word timings:', error)
      })
    }
  }, [enqueue, reloadSegments, reportWordLoadFailure])

  const splitting = useSegmentSplit({ segments: segmentsStore, words: wordsStore, history, editing, send, holds })

  const transcriptTags = useTranscriptTags({ transcriptId, send, history, holds })

  // 3. Sync
  const sync = useTranscriptSync({
    segments: segmentLayout,
    editingId: editing.editingId,
    speakerPopover: speakerHook.speakerPopover,
    followAudio: preferences.followAudio,
  })

  // Undo and redo show where they changed something: the page scrolls there if
  // it is out of view, and the segments briefly light up.
  const [flashing, setFlashing] = useState<ReadonlySet<string>>(() => new Set())
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (flashTimer.current) clearTimeout(flashTimer.current) }, [])
  const flash = useCallback((ids: readonly string[]) => {
    setFlashing(new Set(ids))
    if (flashTimer.current) clearTimeout(flashTimer.current)
    flashTimer.current = setTimeout(() => setFlashing(new Set()), 1200)
  }, [])
  useEffect(() => {
    bridge.current = {
      hasDrafts: editing.hasDrafts,
      // Runs inside the write queue after a change made elsewhere: segments
      // and speakers, then people alongside the title and the tags, each read
      // until answered (tags once: they are the shared store's).
      refresh: async (historyNotice) => {
        let recovered = false
        if (!(await editing.reloadSegments({ onRecovered: () => { recovered = true }, historyNotice }))) {
          return editing.reportRefreshFailure(historyNotice) ? 'retry offered' : false
        }
        const titleRead = send(() => fetchTranscriptById(transcriptId)).catch((error: unknown) => {
          if (!recovered || error instanceof SendClosed) throw error
          return null
        })
        const [peopleRead, row, tagsRead] = await Promise.all([
          speakerHook.refreshPeople(), titleRead, transcriptTags.reload(),
        ])
        // A title and meeting date that were read are shown even when another read failed.
        if (row) {
          data.setTranscriptTitle(row.title)
          handleTitleSaved(row.title)
          data.setTranscriptMeetingDate(row.meeting_date)
          handleMeetingDateSaved(row.meeting_date)
        }
        const read = peopleRead && !!row && tagsRead
        if (!recovered) return read
        // The recovery toast explains the conflict, not that people, the
        // title or tags may be out of date: say so separately.
        if (!read) toast({ title: STALE_TOAST, variant: 'error' })
        return 'recovered'
      },
      reveal(target) {
        sync.suspendFollow('ui')
        if (target.title) { sync.handleReturnToTop(); return }
        const ids = target.ids ?? []
        const first = ids[0]
        const index = segmentsStore.get().findIndex((s) => s.id === first)
        if (index >= 0 && !sync.isSegmentSafelyVisible(first)) sync.scrollToSegmentIndex(index)
        flash(ids)
        if (first && target.selection) editing.openEditorAt(first, target.selection)
      },
    }
  })
  useEffect(() => {
    publishUndoControls({ canUndo: history.canUndo, canRedo: history.canRedo, undoLabel: history.undoLabel,
      redoLabel: history.redoLabel, version: history.version, undo: history.undo, redo: history.redo, undoNames: history.undoNames,
      undoMany: history.undoMany, reconnecting })
    return () => publishUndoControls(null)
  }, [history.canUndo, history.canRedo, history.undoLabel, history.redoLabel, history.version, history.undo, history.redo,
    history.undoNames, history.undoMany, reconnecting])

  // 4. Playback
  const playback = useEditorPlayback({
    transcriptId,
    audioSrc: data.audioSrc,
    setAudioSrc: data.setAudioSrc,
    retryAudio: data.retryAudio,
    linkState: data.audioFailed ? 'failed' : data.audioRetrying ? 'retrying' : 'available',
    onAudioTick: sync.onAudioTick,
    startSeek: sync.startSeek,
    previewSeek: sync.previewSeek,
    commitSeek: sync.commitSeek,
    onWordSeek: sync.onWordSeek,
    onSegmentSeek: sync.onSegmentSeek,
    setWaveformCollapsed: sync.setWaveformCollapsed,
    shouldCollapseWaveform: sync.shouldCollapseForCurrentScroll,
    startingRate: preferencesReady ? preferences.startingSpeed : null,
  })

  const {
    handleMiniSeekStart, handleMiniSeekEnd, handleExpandedSeekStart, handleFallbackKeyboardSeek, playbackClock, audioState,
  } = playback

  // The current segment, straight from the playback clock. The card highlight
  // and the word highlight both follow it, so they switch in the same frame.
  // The scroll machine's active segment still drives scrolling, but it trails
  // the audio (offset, timeupdate-paced, held after seeks), so it only stands
  // in until the clock has a position. Primitive snapshots mean this screen
  // re-renders only when the current segment changes.
  const locateSegment = useMemo(() => createSegmentLocator(segmentLayout), [segmentLayout])
  const getClockSegId = useCallback(() => {
    const ms = playbackClock.getMs()
    return ms === null ? undefined : locateSegment(ms)
  }, [playbackClock, locateSegment])
  const getClockHasPosition = useCallback(() => playbackClock.getMs() !== null, [playbackClock])
  const clockSegId = useSyncExternalStore(playbackClock.subscribe, getClockSegId, noSegmentOnServer)
  const clockHasPosition = useSyncExternalStore(playbackClock.subscribe, getClockHasPosition, noPositionOnServer)
  const currentSegId = clockHasPosition ? clockSegId : sync.activeIds.segId

  // 5. Search + Export modal
  // Replacing waits while a split or undo is pending, its text would be edited
  // against a shape about to change, and while the editor is reconnecting.
  const canReplace = !holds.any && !reconnecting
  const search = useTranscriptSearch({
    segments: data.segments,
    scheduleSave: editing.scheduleSave,
    scheduleSaves: editing.scheduleSaves,
    setEditingId: editing.setEditingId,
    scrollToSegmentIndex: sync.scrollToSegmentIndex,
    suspendFollow: sync.suspendFollow,
    closeSpeakerPopover: speakerHook.closeSpeakerPopover,
    exportModalOpen: transcriptActions.exportRequest !== null,
    editingText: editing.editingId !== null,
    canReplace, recordReplace: textHistory.recordReplace,
  })

  const { setFindReplaceOpen } = search
  const { setEditingId } = editing
  const { closeSpeakerPopover } = speakerHook
  const { openExportWith } = transcriptActions
  const { saveAll } = leaving
  const openExportModal = useCallback(() => {
    setFindReplaceOpen(false)
    setEditingId(null)
    closeSpeakerPopover('external')
    openExportWith({ transcripts: [actionTarget], saveEdits: saveAll })
  }, [setFindReplaceOpen, setEditingId, closeSpeakerPopover, openExportWith, actionTarget, saveAll])

  // 6. Keyboard shortcuts
  useEditorKeyboardShortcuts({
    togglePlay: playback.togglePlay,
    seekRelative: playback.seekRelative,
    skipSeconds: preferences.skipSeconds,
    openFindReplaceModal: search.openFindReplaceModal,
    openExportModal,
    handleReturnToTop: sync.handleReturnToTop, onHistory: history.press,
  })

  // 7. Speakers sidebar
  const [speakersOpen, setSpeakersOpen] = useState(false)
  const speakerOverview = useSpeakerOverview({
    segments: segmentLayout,
    speakers: data.speakers,
    presentation: speakerHook.presentation,
    displayForSpeaker: speakerHook.displayForSpeaker,
    durationSecs: data.transcriptDurationSecs,
  })
  const speakersSidebarId = useId()
  const speakerButtonRef = useRef<HTMLButtonElement>(null)
  const speakersSidebarRef = useRef<SpeakersSidebarHandle>(null)
  const { keepReadingPosition, releaseReadingPosition } = useKeepReadingPosition({
    scrollRef: sync.transcriptScrollRef,
    virtuosoRef: sync.virtuosoRef,
    segments: data.segments,
    activeSegId: sync.activeIds.segId,
    markProgrammaticScroll: sync.markProgrammaticScroll,
  })
  // The look chosen in Settings, which can change while this is open. It goes
  // through state of its own, so the reader's place is noted before the text rewraps.
  const { textSize, textFont, textWidth } = preferences
  const chosenLook = useMemo(() => ({ textSize, textFont, textWidth }), [textSize, textFont, textWidth])
  const [look, setLook] = useState(chosenLook)
  useLayoutEffect(() => {
    if (look !== chosenLook) keepReadingPosition(() => setLook(chosenLook))
  }, [look, chosenLook, keepReadingPosition])
  const closeSpeakers = useCallback(() => {
    keepReadingPosition(() => setSpeakersOpen(false))
    // The button sits in the transcript scroller; a plain focus() after a long
    // jump would scroll back up to it and lose the reader's place.
    speakerButtonRef.current?.focus({ preventScroll: true })
  }, [keepReadingPosition])
  const toggleSpeakers = useCallback(() => {
    if (speakersOpen) closeSpeakers()
    else keepReadingPosition(() => setSpeakersOpen(true))
  }, [speakersOpen, closeSpeakers, keepReadingPosition])

  const { onSegmentJump } = sync
  const { seekToMs } = playback

  // From the speaker popover: open the sidebar on that speaker's turn. The
  // popover closes first; the transcript stays where it is, already on that turn.
  const showInSpeakers = useCallback(() => {
    const segmentId = speakerHook.speakerPopover?.segmentId
    closeSpeakerPopover('external')
    if (!speakersOpen) keepReadingPosition(() => setSpeakersOpen(true))
    if (segmentId) speakersSidebarRef.current?.reveal(segmentId)
  }, [speakerHook.speakerPopover?.segmentId, closeSpeakerPopover, speakersOpen, keepReadingPosition])

  // A jump from the sidebar or search: one scroll (the machine's), and the audio moves
  // there with play or pause unchanged. An open edit or popover closes first.
  const jumpToSegment = useCallback((segmentId: string, behavior?: ScrollBehavior) => {
    const segment = segmentsStore.get().find((candidate) => candidate.id === segmentId)
    if (!segment) return
    // A jump inside the settling window after the sidebar opens or closes must
    // not be scrolled back to the old reading place.
    releaseReadingPosition()
    closeSpeakerPopover('external')
    setEditingId(null)
    onSegmentJump(segmentId, behavior)
    seekToMs(segment.start_ms)
  }, [segmentsStore, releaseReadingPosition, closeSpeakerPopover, setEditingId, onSegmentJump, seekToMs])

  // A transcript with no speech has no segments either, but its text has loaded.
  const textMissing = data.textState !== 'shown' && data.segments.length === 0

  useOpenAtLine({
    transcriptId, openAt,
    ready: data.textState === 'shown' && (sync.listDrawn || data.segments.length === 0),
    getSegments: segmentsStore.get,
    jumpToSegment, flash,
    findInUse: search.findReplaceOpen || search.findInput !== '',
    selectInFind: search.selectAt,
  })

  // Derived values
  const syncButtonVisible =
    sync.mode !== 'seeking' &&
    !sync.isFollowMode &&
    (!!sync.activeIds.segId || sync.hasUserScrolled) &&
    !speakerHook.speakerPopover &&
    !editing.editingId
  // The status starts as `skipped` until the row is read; a problem is known only after.
  const waveformPlaceKept = data.waveformProblem !== null || (data.waveformStatus !== 'skipped' && data.waveformStatus !== 'error')
  const waveformCollapsed = sync.waveformCollapsed && !playback.expandedPlayerScrubbing
  const { attachExpanded, attachMini, trackExpandedFocus, trackMiniFocus, trackBlur } = useScrubberFocus(waveformCollapsed, data.peaks !== null)
  const { expandedWaveformContainerRef } = sync
  const expandedWaveformRef = useCallback((element: HTMLDivElement | null) => {
    attachExpanded(element)
    expandedWaveformContainerRef(element)
  }, [attachExpanded, expandedWaveformContainerRef])

  return (
    <div className="editor-scroll-shell flex flex-col h-full relative">
      <FindReplaceModal
        open={search.findReplaceOpen}
        onClose={() => search.setFindReplaceOpen(false)}
        findInput={search.findInput}
        setFindInput={search.setFindInput}
        findTerm={search.findTerm}
        replaceTerm={search.replaceTerm}
        setReplaceTerm={search.setReplaceTerm}
        caseSensitive={search.caseSensitive}
        setCaseSensitive={search.setCaseSensitive}
        wholeWord={search.wholeWord}
        setWholeWord={search.setWholeWord}
        onNext={search.handleNext}
        onPrev={search.handlePrev}
        onReplace={search.handleReplace}
        onReplaceAll={search.handleReplaceAll}
        onFindKeyDown={search.onFindKeyDown}
        onClear={search.clearSearch}
        matchSummary={search.matchSummary}
        textState={textMissing ? data.textState : 'shown'}
        onRetryText={data.retryText}
        canNavigate={search.canNavigate}
        canReplace={canReplace}
        matches={search.findReplaceOpen ? search.getMatches() : []}
        segments={data.segments}
        matchIndex={search.matchIndex}
        onMatchClick={search.jumpToMatch}
      />

      <div className="relative flex min-h-0 flex-1">
        {/* The mini scrubber spans the editor, including the Speakers panel. */}
        <div
          className={`absolute top-0 left-0 w-full z-(--z-editor-mini-scrubber) transition-opacity duration-500 ${waveformCollapsed ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
          inert={!waveformCollapsed}
          ref={attachMini}
          onFocusCapture={trackMiniFocus}
          onBlurCapture={trackBlur}
        >
          <MiniWaveformProgress
            audioProgress={playback.audioProgress}
            duration={playback.audioDuration}
            sourceKey={data.audioSrc}
            onSeek={playback.handleMiniSeek}
            onSeekStart={handleMiniSeekStart}
            onSeekEnd={handleMiniSeekEnd}
            interactive={waveformCollapsed}
            onScrub={playback.handleMiniScrub}
            onScrubStart={playback.handleMiniScrubStart}
            onScrubEnd={playback.handleMiniScrubEnd}
          />
        </div>

        {/* The transcript column: the player and sync button centre on it, not the window. */}
        <div className="relative flex min-w-0 flex-1 flex-col">
          <div
            className="flex-1 overflow-auto pb-32 [overflow-anchor:none] [scrollbar-gutter:stable]"
            ref={sync.scrollContainerRef}
          >
            <CollapsibleWaveform
              collapsed={waveformCollapsed}
              contentRef={expandedWaveformRef}
              onFocusCapture={trackExpandedFocus}
              onBlurCapture={trackBlur}
              expandedHeight={sync.expandedWaveformHeight}
              pinned={playback.expandedPlayerScrubbing}
            >
              {/* As tall as the waveform from the start when one is coming or can be
                  asked for, so the text below, often shown first, doesn't move
                  when it arrives. */}
              <div className={`flex flex-col justify-center ${waveformPlaceKept ? 'min-h-50' : ''}`}>
                {data.audioSrc ? (
                  <div className="relative">
                    <AudioPlayer
                      ref={playback.handleAudioPlayerRef}
                      src={data.audioSrc}
                      onReady={playback.handleAudioReady}
                      onPlayingChange={playback.handlePlayingChange}
                      onTimeUpdate={playback.handleTimeUpdate}
                      onSeeked={playback.handleSeeked}
                      onDurationChange={playback.handleAudioDurationChange}
                      onScrubPreview={playback.handleScrubPreview}
                      onScrubPreviewFraction={playback.handleScrubPreviewFraction}
                      onSeekStart={handleExpandedSeekStart}
                      onSeekEnd={handleMiniSeekEnd}
                      onKeyboardSeek={handleFallbackKeyboardSeek}
                      onDragStart={playback.handlePlayerDragStart}
                      onDragEnd={playback.handlePlayerDragEnd}
                      initialPlaybackRate={playback.playbackRate}
                      durationHint={data.transcriptDurationSecs}
                      preferLargerDurationHint={data.waveformDurationSecs !== null}
                      hideControls
                      audioEngineOnly={data.peaks !== null}
                      interactive={!waveformCollapsed}
                    />
                    {data.peaks ? (
                      <Waveform
                        peaks={data.peaks}
                        currentTime={playback.audioCurrentTime}
                        duration={playback.audioDuration}
                        sourceKey={data.audioSrc}
                        interactive={!waveformCollapsed}
                        onSeek={playback.handleMiniSeek}
                        onSeekStart={handleExpandedSeekStart}
                        onSeekEnd={handleMiniSeekEnd}
                        onScrub={playback.handleMiniScrub}
                        onScrubStart={playback.handleExpandedScrubStart}
                        onScrubEnd={playback.handleExpandedScrubEnd}
                      />
                    ) : (
                      <WaveformNotice status={data.waveformStatus} problem={data.waveformProblem} onRetry={data.retryWaveform} />
                    )}
                  </div>
                ) : data.audioFailed ? (
                  <div className="flex h-12 items-center justify-center gap-3 text-sm leading-normal text-muted">
                    <span>Couldn&apos;t load the audio</span>
                    <Button size="sm" variant="secondary" onClick={data.retryAudio}>Retry</Button>
                  </div>
                ) : (
                  <LoadingStatus message="Loading audio..." className="h-12 flex items-center justify-center text-muted">
                    <span aria-hidden="true">Loading audio...</span>
                  </LoadingStatus>
                )}
              </div>
            </CollapsibleWaveform>

            <EditorHeader
              displayTitle={actionTarget.title}
              transcriptCreatedAt={data.transcriptCreatedAt}
              meetingDate={data.transcriptMeetingDate}
              onMeetingDateChange={meetingDate.change}
              meetingDateBlocked={meetingDate.blocked}
              transcriptDurationSecs={data.transcriptDurationSecs}
              engineLabel={data.transcriptEngine ? engineLabel(data.transcriptEngine, data.transcriptEngineModel ?? data.transcriptModel) : null}
              speakerSummary={speakerOverview.rows.length > 0 ? (
          <SpeakerSummaryButton
            ref={speakerButtonRef}
            overview={speakerOverview}
            expanded={speakersOpen}
            controlsId={speakersSidebarId}
            onToggle={toggleSpeakers}
          />
        ) : undefined}
              editingTitle={title.editingTitle}
              titleBusy={holds.locked.has('title')}
              titleInput={title.titleInput}
              setTitleInput={title.setTitleInput}
              titleInputRef={title.titleInputRef}
              titleSaveError={title.titleSaveError}
              startEditingTitle={title.startEditingTitle}
              onTitleKeyDown={title.onTitleKeyDown}
              onTitleBlur={title.onTitleBlur}
              onDeleteClick={() => transcriptActions.openDelete(actionTarget)}
              onMoveClick={() => transcriptActions.openMove(actionTarget)}
              tagRow={(
                <EditorTagRow
                  title={actionTarget.title}
                  tags={transcriptTags.tags}
                  allTags={transcriptTags.allTags}
                  countOf={transcriptTags.countOf}
                  handlers={transcriptTags.handlers}
                  blocked={transcriptTags.blocked}
                  loadState={transcriptTags.loadState}
                  onRetry={transcriptTags.reload}
                />
              )}
            />

            {textMissing ? (
              <TranscriptTextStatus failed={data.textState === 'failed'} onRetry={data.retryText} />
            ) : (
              <TranscriptList
                look={look}
                segments={data.segments}
                wordsBySegment={data.wordsBySegment}
                busy={holds.busy}
                isLocked={holds.isLocked}
                playbackClock={playbackClock}
                scrollParent={sync.scrollParent}
                virtuosoRef={sync.virtuosoRef}
                onRangeChanged={sync.handleRangeChanged}
                activeSegId={currentSegId}
                matchRangesFor={search.matchRangesFor}
                matchIndex={search.currentLocalMatchIndex}
                currentMatchSegId={search.currentMatch?.segId}
                displayForSpeaker={speakerHook.displayForSpeaker}
                editingId={editing.editingId}
                saveStatus={editing.saveStatus}
                onSegmentClick={playback.onSegmentClick}
                onWordClick={playback.onWordClick}
                onSpeakerClick={speakerHook.handleAvatarClick}
                setEditingId={editing.setEditingId}
                getCurrentSegment={editing.getCurrentSegment}
                scheduleSave={editing.scheduleSave}
                onSplit={splitting.split}
                caretHint={editing.caretHint}
                flashing={flashing}
                onTextInput={textHistory.onTextInput}
                sealTyping={textHistory.seal}
                endDrag={textHistory.endDrag}
                onHistory={history.press}
              />
            )}
          </div>

          <SyncToAudioButton
            visible={syncButtonVisible}
            syncDirection={sync.syncDirection}
            onSync={sync.resumeFollow}
          />

          <FloatingPlayerDeck
            currentTime={playback.audioCurrentTime}
            duration={playback.audioDuration}
            playing={playback.playing}
            audioState={audioState}
            playbackRate={playback.playbackRate}
            onTogglePlay={playback.togglePlay}
            onSeekRelative={playback.seekRelative}
            onRateChange={playback.onRateChange}
          />
        </div>

        <SpeakersSidebarText value={speakersOpen ? data.segments : segmentLayout}>
          <SpeakersSidebar
            ref={speakersSidebarRef}
            id={speakersSidebarId}
            open={speakersOpen}
            overview={speakerOverview}
            onJump={jumpToSegment}
            onClose={closeSpeakers}
          />
        </SpeakersSidebarText>
      </div>

      <ExportModal request={transcriptActions.exportRequest} onClose={transcriptActions.closeExport} />
      <MoveTranscriptDialog request={transcriptActions.moveRequest} onClose={transcriptActions.closeMove} />
      <DeleteTranscriptDialog
        target={transcriptActions.deleteRequest?.transcripts[0] ?? null}
        onClose={transcriptActions.closeDelete}
        onDeleted={finishDeletion}
      />

      <LeaveEditorDialog
        phase={leaving.phase}
        hasUnsaved={leaving.hasUnsaved()}
        onStay={leaving.stay}
        onLeave={leaving.leaveAnyway}
        onCopy={() => { void leaving.copyUnsaved() }}
      />

      <EditorSpeakerPopover
        transcriptId={transcriptId}
        peopleContext={data.peopleContext}
        speakerHook={speakerHook}
        showInSpeakers={showInSpeakers}
      />
    </div>
  )
}
