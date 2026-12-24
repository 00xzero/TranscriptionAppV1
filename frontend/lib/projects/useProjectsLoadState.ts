'use client'

import { useRef } from 'react'
import { useProjectsData, useTranscriptsData } from '@/lib/projects/ProjectsProvider'
import { isRealtimeScopeAbortError } from '@/lib/supabase/realtime'

/**
 * A Try again for these lists, one at a time: asking again would throw away the
 * read under way. Its promise settles when that read does, and never rejects,
 * so a button can show that it is working.
 */
export function useRetry(...refetches: (() => Promise<void>)[]) {
  const retrying = useRef<Promise<void> | null>(null)
  return (): Promise<void> => {
    retrying.current ??= Promise.allSettled(refetches.map((refetch) => refetch())).then((results) => {
      retrying.current = null
      const failed = results.find((result) => result.status === 'rejected')
      if (!failed || isRealtimeScopeAbortError(failed.reason)) return
      console.error('[projects] Failed to retry project data loading:', failed.reason)
    })
    return retrying.current
  }
}

/** Combined load state for surfaces that need both the project and transcript lists. */
export function useProjectsLoadState() {
  const {
    projectsLoading,
    projectError,
    refetchProjects,
  } = useProjectsData()
  const { transcriptsLoading, transcriptError, refetchTranscripts } = useTranscriptsData()

  const retry = useRetry(refetchProjects, refetchTranscripts)

  return {
    isLoading: projectsLoading || transcriptsLoading,
    loadError: projectError ?? transcriptError,
    retry,
  }
}
