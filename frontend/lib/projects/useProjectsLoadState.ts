'use client'

import { useCallback, useRef } from 'react'
import { useProjectsData, useTranscriptsData } from '@/lib/projects/ProjectsProvider'
import { isRealtimeScopeAbortError } from '@/lib/supabase/realtime'

/** Combined load state for surfaces that need both the project and transcript lists. */
export function useProjectsLoadState() {
  const {
    projectsLoading,
    projectError,
    refetchProjects,
  } = useProjectsData()
  const { transcriptsLoading, transcriptError, refetchTranscripts } = useTranscriptsData()

  const retrying = useRef(false)
  // One retry at a time: asking again would throw away the read under way.
  const retry = useCallback(async () => {
    if (retrying.current) return
    retrying.current = true
    const results = await Promise.allSettled([refetchProjects(), refetchTranscripts()])
    retrying.current = false
    const failed = results.find((result) => result.status === 'rejected')
    if (!failed || isRealtimeScopeAbortError(failed.reason)) return
    console.error('[projects] Failed to retry project data loading:', failed.reason)
  }, [refetchProjects, refetchTranscripts])

  return {
    isLoading: projectsLoading || transcriptsLoading,
    loadError: projectError ?? transcriptError,
    retry: () => { void retry() },
  }
}
