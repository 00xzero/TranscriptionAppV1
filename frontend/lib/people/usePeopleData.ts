'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { PeopleDirectory, PersonAppearance } from '@/contracts/db'
import { fetchPeopleDirectory, fetchPersonAppearances } from '@/lib/supabase/queries'
import { keepUnchanged } from '@/core/keep-unchanged'
import { isGone } from '@/core/db-errors'
import { sortAppearances } from '@/core/people/directory'
import { useAfterDeletes } from '@/lib/transcripts/deleteQueue'

export type ReloadingQuery<T> = {
  /** The latest data, kept while a reload runs or after a reload fails. */
  data: T | null
  /** True until the first load settles. */
  loading: boolean
  /** Only when there is no data to show. */
  error: unknown
  /** Resolves false when the load failed. */
  reload: () => Promise<boolean>
  /** Patch the data in place, ahead of a reload. */
  update: (edit: (data: T) => T) => void
  /** Discard cached data when a confirmed write needs a fresh read. */
  invalidate: () => void
}

/** One that never answers counts as failed, so Try again can be pressed again. The lists wait as long. */
const READ_LIMIT_MS = 30_000

const takeNext = <T,>(_previous: T, next: T): T => next

/**
 * Loads once, then again whenever the window regains focus: the directory has
 * no realtime subscription (spec §7), and another tab may have renamed,
 * merged or linked someone. Only the newest request may write state. `keep`
 * may answer with the data already held, or parts of it, when a reload found
 * the same; without it every reload is new data.
 */
export function useReloadingQuery<T>(
  load: () => Promise<T>,
  keep: (previous: T, next: T) => T = takeNext
): ReloadingQuery<T> {
  const [state, setState] = useState<{ data: T | null; error: unknown; settled: boolean }>(
    { data: null, error: null, settled: false })
  const generationRef = useRef(0)

  const reload = useCallback(async () => {
    const generation = ++generationRef.current
    let limit: ReturnType<typeof setTimeout> | undefined
    try {
      const next = await Promise.race([load(), new Promise<never>((_, reject) => {
        limit = setTimeout(() => reject(new Error('The read took too long.')), READ_LIMIT_MS)
      })])
      if (generationRef.current === generation) {
        setState((current) => {
          const data = current.data === null ? next : keep(current.data, next)
          return data === current.data && current.error === null && current.settled
            ? current
            : { data, error: null, settled: true }
        })
      }
      return true
    } catch (error) {
      console.error('[people] Failed to load:', error)
      if (generationRef.current === generation) setState((current) => ({ ...current, error, settled: true }))
      return false
    } finally {
      clearTimeout(limit)
    }
  }, [load, keep])

  useEffect(() => {
    void reload()
    const onFocus = () => { void reload() }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [reload])

  // The delete queue runs on from page to page, and may end over this one.
  useAfterDeletes(useCallback(() => { void reload() }, [reload]))

  const update = useCallback((edit: (data: T) => T) => {
    setState((current) => (current.data === null ? current : { ...current, data: edit(current.data) }))
  }, [])

  const invalidate = useCallback(() => {
    generationRef.current++
    setState({ data: null, error: null, settled: true })
  }, [])

  return {
    data: state.data,
    loading: !state.settled,
    error: state.data === null ? state.error : null,
    reload,
    update,
    invalidate,
  }
}

const byId = (row: { id: string }) => row.id

function keepDirectory(previous: PeopleDirectory, next: PeopleDirectory): PeopleDirectory {
  const people = keepUnchanged(previous.people, next.people, byId)
  const organisations = keepUnchanged(previous.organisations, next.organisations, byId)
  return people === previous.people && organisations === previous.organisations
    ? previous
    : { people, organisations }
}

/** Every person the user owns, and every organisation. */
export function usePeopleDirectory(): ReloadingQuery<PeopleDirectory> {
  return useReloadingQuery(fetchPeopleDirectory, keepDirectory)
}

const keepAppearances = (previous: PersonAppearance[], next: PersonAppearance[]) =>
  keepUnchanged(previous, next, (row) => row.transcript_id)

/** The transcripts one person appears in, latest meeting first. */
export function usePersonAppearances(personId: string): ReloadingQuery<PersonAppearance[]> {
  const load = useCallback(async () => {
    try {
      return sortAppearances(await fetchPersonAppearances(personId))
    } catch (error) {
      // The directory refresh shows Person not found after a merge or deletion.
      // There is no appearances read to retry for an identity that is gone.
      if (isGone(error)) return []
      throw error
    }
  }, [personId])
  return useReloadingQuery(load, keepAppearances)
}
