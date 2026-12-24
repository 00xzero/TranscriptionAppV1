"use client"
import { savedCaptureMessage } from '@/lib/capture/outcomeMessages'
import { Suspense, useState, useCallback, useEffect } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { useTranscriptsData } from '@/lib/projects/ProjectsProvider'
import { useProjectsLoadState } from '@/lib/projects/useProjectsLoadState'
import { useStartTranscript } from '@/lib/transcripts/useStartTranscript'
import { useTranscriptErrors } from '@/lib/transcripts/useTranscriptErrors'
import { TranscriptActionDialogs } from '@/components/TranscriptActionDialogs'
import { EmptyState } from '@/components/EmptyState'
import { ErrorFallback } from '@/components/ErrorFallback'
import { LoadingStatus } from '@/components/ui/loading-status'
import { useModal } from '@/lib/ModalContext'
import { useTranscriptActions } from '@/lib/transcripts/useTranscriptActions'
import { TagFilteredTranscripts } from '@/components/Tags/TagFilteredTranscripts'
import { useTags } from '@/lib/tags/TagsProvider'
import { TranscriptListItem } from './TranscriptListItem'

export default function TranscriptsPage() {
  return (
    <Suspense fallback={
      <LoadingStatus message="Loading transcripts…" className="text-muted">
        <span aria-hidden="true">Loading transcripts…</span>
      </LoadingStatus>
    }>
      <TranscriptsPageContent />
    </Suspense>
  )
}

function TranscriptsPageContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const { openCaptureModal } = useModal()
  const {
    transcripts,
    transcriptsLoading: isLoading,
    transcriptError,
    transcriptConnectionStatus: connectionStatus,
    refetchTranscripts: refetch,
  } = useTranscriptsData()
  const { retry: retryLoad } = useProjectsLoadState()
  const { errorOf, retry: retryErrorDetails } = useTranscriptErrors(transcripts)
  const { starting, startTranscript, startError, dismissStartError } = useStartTranscript(refetch)
  const transcriptActions = useTranscriptActions()
  const tags = useTags()
  const [captureOutcome, setCaptureOutcome] = useState<string | null>(null)
  const [captureTranscriptId, setCaptureTranscriptId] = useState<string | null>(null)

  useEffect(() => {
    setCaptureOutcome(searchParams.get('capture'))
    setCaptureTranscriptId(searchParams.get('transcriptId'))
  }, [searchParams])

  useEffect(() => {
    if (searchParams.get('capture') !== 'recording_session_not_found') return

    openCaptureModal({
      initialTab: 'record',
      message: 'Recording session not found. Please start a new recording.',
    })

    const params = new URLSearchParams(searchParams.toString())
    params.delete('capture')
    const nextQuery = params.toString()
    router.replace(nextQuery ? `/transcripts?${nextQuery}` : '/transcripts')
  }, [openCaptureModal, router, searchParams])

  const defaultCaptureMessage = savedCaptureMessage(captureOutcome)
  const captureMessage = defaultCaptureMessage
    ? searchParams.get('captureMessage') ?? defaultCaptureMessage
    : null

  const dismissCaptureMessage = useCallback(() => {
    const params = new URLSearchParams(searchParams.toString())
    params.delete('capture')
    params.delete('transcriptId')
    params.delete('captureMessage')
    const nextQuery = params.toString()
    setCaptureOutcome(null)
    setCaptureTranscriptId(null)
    router.replace(nextQuery ? `/transcripts?${nextQuery}` : '/transcripts')
  }, [router, searchParams])

  // A list that never loaded isn't an empty one.
  const loadFailed = !isLoading && Boolean(transcriptError) && transcripts.length === 0

  // Connection status indicator
  const statusColor = connectionStatus === 'connected' ? 'bg-green-500' :
    connectionStatus === 'connecting' ? 'bg-amber-500' : 'bg-red-500'

  return (
    <>
      <div className="space-y-4 pt-[80px] px-6 md:px-10">
      {!loadFailed && (
        <div className="flex items-center justify-between border-b border-border pb-2">
          <h1 className="font-serif text-2xl text-foreground">Transcripts</h1>
          {transcripts.length > 0 && (
            <div className="flex items-center gap-2 text-xs text-muted">
              <span className={`w-2 h-2 rounded-full ${statusColor}`}></span>
              <span>{connectionStatus === 'connected' ? 'Live' : connectionStatus}</span>
            </div>
          )}
        </div>
      )}
      {startError && (
        <div className="rounded-sm border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          <div className="flex items-center justify-between gap-3">
            <span>{startError}</span>
            <button
              className="text-xs font-medium text-red-700 hover:underline"
              onClick={dismissStartError}
              title="Dismiss"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}
      {captureMessage && (
        <div
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className="rounded-sm border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800"
        >
          <div className="flex items-center justify-between gap-3">
            <span>
              {captureMessage}
              {captureTranscriptId ? ` Transcript ID: ${captureTranscriptId}.` : ''}
            </span>
            <button
              className="text-xs font-medium text-amber-800 hover:underline"
              onClick={dismissCaptureMessage}
              title="Dismiss"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}
      {isLoading && (
        <LoadingStatus message="Loading transcripts…" className="text-muted">
          <span aria-hidden="true">Loading transcripts…</span>
        </LoadingStatus>
      )}
      {loadFailed && (
        <ErrorFallback
          title="We couldn't load your transcripts"
          description="The transcript list is temporarily unavailable. Try loading it again."
          primary={{ kind: 'button', label: 'Try again', onClick: retryLoad }}
          secondary={{ kind: 'link', label: 'Go home', href: '/' }}
        />
      )}
      {!isLoading && !loadFailed && transcripts.length === 0 && (
        <EmptyState
          figure="typewriter"
          eyebrow="Transcripts"
          title="A page waiting for a voice"
          description="Record a conversation or upload a file. When it’s transcribed, it lands here, ready to edit."
          action={{ label: 'Capture', onClick: () => openCaptureModal() }}
        />
      )}
      {transcripts.length > 0 && (
        <TagFilteredTranscripts transcripts={transcripts}>
          {(shown) => (
            <ul className="divide-y divide-border rounded-sm border border-border bg-panel">
              {shown.map((transcript) => (
                <TranscriptListItem
                  key={transcript.id}
                  transcript={transcript}
                  tags={tags.tagsOf(transcript.id)}
                  error={errorOf(transcript)}
                  starting={!!starting[transcript.id]}
                  onStart={startTranscript}
                  onRetryErrorDetails={retryErrorDetails}
                  onMove={transcriptActions.openMove}
                  onDelete={transcriptActions.openDelete}
                />
              ))}
            </ul>
          )}
        </TagFilteredTranscripts>
      )}

      </div>
      <TranscriptActionDialogs actions={transcriptActions} />
    </>
  )
}
