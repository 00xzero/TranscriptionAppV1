"use client"
import { savedCaptureMessage } from '@/lib/capture/outcomeMessages'
import { Suspense, useState, useCallback, useEffect, type ReactNode } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { useTranscriptsData } from '@/lib/projects/ProjectsProvider'
import { useRetry } from '@/lib/projects/useProjectsLoadState'
import { TranscriptActionDialogs } from '@/components/TranscriptActionDialogs'
import { TranscriptList, TranscriptListSkeleton } from '@/components/TranscriptTable/TranscriptList'
import { EmptyState } from '@/components/EmptyState'
import { ErrorFallback } from '@/components/ErrorFallback'
import { LoadingStatus } from '@/components/ui/loading-status'
import { useModal } from '@/lib/ModalContext'
import { useTranscriptActions } from '@/lib/transcripts/useTranscriptActions'
import { useTranscriptSelection } from '@/lib/transcripts/useTranscriptSelection'

const COLUMNS = ['date', 'project', 'duration', 'tags', 'added'] as const

const loading = (
  <LoadingStatus message="Loading transcripts…">
    <TranscriptListSkeleton />
  </LoadingStatus>
)

export default function TranscriptsPage() {
  return (
    <Suspense fallback={<Page>{loading}</Page>}>
      <TranscriptsPageContent />
    </Suspense>
  )
}

function Page({ children }: { children: ReactNode }) {
  return <div className="space-y-4 px-3.5 pb-10 pt-(--page-top) md:px-6 xl:px-10">{children}</div>
}

function TranscriptsPageContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const { openCaptureModal } = useModal()
  const {
    transcripts,
    transcriptsLoading: isLoading,
    transcriptError,
    refetchTranscripts: refetch,
  } = useTranscriptsData()
  const retryLoad = useRetry(refetch)
  const actions = useTranscriptActions()
  const selection = useTranscriptSelection()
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

  return (
    <Page>
      {/* The header above shows the same name; a failed load has its own heading. */}
      {!loadFailed && <h1 className="sr-only">All Transcripts</h1>}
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
      {isLoading && loading}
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
      {transcripts.length > 0 && <TranscriptList transcripts={transcripts} columns={COLUMNS} actions={actions} selection={selection} name="All Transcripts" />}
      <TranscriptActionDialogs actions={actions} />
    </Page>
  )
}
