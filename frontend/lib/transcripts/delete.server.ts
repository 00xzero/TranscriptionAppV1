import 'server-only'

import { errorCode } from '@/core/db-errors'
import type { DbClient } from '@/infra/supabase/types'
import { sweepTranscriptFolders } from '@/lib/transcripts/folder-cleanup'

// The database refuses to delete a transcript while its folder holds a file
// that was not there when it was swept; each attempt sweeps again.
const MAX_ATTEMPTS = 3

/**
 * How many transcripts of a project go at once. delete_project_transcripts
 * refuses more: change its limit with this.
 */
export const PROJECT_DELETE_BATCH = 4

export type DeleteOutcome =
  | { kind: 'deleted' }
  /** Already deleted by someone else, or by an earlier request. */
  | { kind: 'gone' }
  /** Files could not be removed or listed. The rows are still there. */
  | { kind: 'files-remain' }
  /** A file kept landing before the delete, until the last try. */
  | { kind: 'files-landed' }
  /** The database refused for any other reason, or gave no answer. */
  | { kind: 'failed'; error: unknown }

type Clients = {
  supabase: DbClient
  /** The service-role client, which checks that files are really gone. */
  trusted: DbClient
  userId: string
  transcriptIds: string[]
}

const namesOf = (ids: string[]) =>
  ids.length > PROJECT_DELETE_BATCH ? `${ids.length} transcripts` : ids.join(', ')

/**
 * Removes files that landed in the folders of transcripts already deleted. An
 * upload under way when its transcript went can still finish. Best effort: the
 * rows are gone, so a failure only logs.
 */
export async function sweepDeletedTranscripts({ supabase, trusted, userId, transcriptIds }: Clients) {
  const names = namesOf(transcriptIds)
  try {
    const { failed } = await sweepTranscriptFolders(supabase, trusted, userId, transcriptIds)
    if (failed.length > 0) {
      console.error(`[transcripts] Post-delete sweep left files for ${names}:`, failed)
    }
  } catch (error) {
    console.error(`[transcripts] Post-delete sweep failed for ${names}:`, error)
  }
}

/**
 * Deletes transcripts with their files: sweeps their folders, deletes the rows
 * and sweeps once more, starting again when a file landed in between.
 */
export async function deleteTranscriptsWithFiles({
  deleteRows,
  mayRetry = () => true,
  ...clients
}: Clients & {
  deleteRows: () => PromiseLike<{ error: unknown }>
  /** Asked before each try after the first. */
  mayRetry?: () => boolean
}): Promise<DeleteOutcome> {
  const { supabase, trusted, userId, transcriptIds } = clients

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    if (attempt > 1 && !mayRetry()) break
    // The rows must outlive their files: never delete them while a sweep is unconfirmed.
    try {
      const { failed } = await sweepTranscriptFolders(supabase, trusted, userId, transcriptIds)
      if (failed.length > 0) return { kind: 'files-remain' }
    } catch (error) {
      console.error(`[transcripts] Could not read the folder of ${namesOf(transcriptIds)}:`, error)
      return { kind: 'files-remain' }
    }

    const { error } = await deleteRows()
    if (!error) {
      // A file can land between the database's folder check and its commit.
      await sweepDeletedTranscripts(clients)
      return { kind: 'deleted' }
    }

    switch (errorCode(error)) {
      case 'TR001':
      case 'PJ001':
        // Already deleted. A file can land between this attempt's sweep and the
        // check, just as on success, so sweep once more before reporting gone.
        await sweepDeletedTranscripts(clients)
        return { kind: 'gone' }
      case 'TR002':
      case 'PJ005':
        // A file landed after the sweep; only another sweep can change the outcome.
        continue
      default:
        return { kind: 'failed', error }
    }
  }

  return { kind: 'files-landed' }
}
