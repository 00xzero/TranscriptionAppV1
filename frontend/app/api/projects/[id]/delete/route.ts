import { NextResponse } from 'next/server'
import type { DbClient } from '@/infra/supabase/types'
import {
  DeleteProjectErrorSchema,
  DeleteProjectResponseSchema,
  type DeleteProjectError,
  type DeleteProjectResponse,
} from '@/contracts/api'
import { UuidSchema } from '@/contracts/primitives'
import { createClient } from '@/infra/supabase/server'
import { getCurrentUser } from '@/lib/auth/current-user.server'
import { getAccountChangeError } from '@/lib/auth/account-boundary.server'
import { createAdminClient } from '@/infra/supabase/admin'
import { errorCode, isUncertainOutcome } from '@/core/db-errors'
import {
  deleteTranscriptsWithFiles,
  PROJECT_DELETE_BATCH,
  sweepDeletedTranscripts,
} from '@/lib/transcripts/delete.server'

export const maxDuration = 300

// No batch, and no second try at one, starts after this: a batch may wait 55 s
// for a save and still has its files to remove before maxDuration.
const START_LIMIT_MS = 180_000

// Earlier batches, or some of this one's files, may be gone already, so none of
// these may say that nothing was deleted.
const FILES_REMAIN_MESSAGE =
  'Some files could not be removed. The project is still marked for deletion: try again to finish.'
const FILES_LANDED_MESSAGE =
  'New files appeared while the project was being deleted. Try again to finish.'
const BATCH_FAILED_MESSAGE =
  'Some transcripts could not be deleted. The project is still marked for deletion: try again to finish.'
const CHANGED_MESSAGE = 'The project changed while it was being deleted. Try again to finish.'
const FINISH_FAILED_MESSAGE =
  'The transcripts were deleted, but the project could not be confirmed deleted. Try again to finish.'

function errorResponse(body: DeleteProjectError, status: number) {
  return NextResponse.json(DeleteProjectErrorSchema.parse(body), { status })
}

function answer(body: DeleteProjectResponse) {
  return NextResponse.json(DeleteProjectResponseSchema.parse(body))
}

const goneWhileDeleting = () =>
  errorResponse(
    { error: 'Project not found', stage: 'finish', gone: true, remaining_transcripts: 0 },
    404
  )

/**
 * Marks the project, deletes its transcripts with their files a batch at a
 * time, then the emptied project. Every step can be repeated, so a request cut
 * off anywhere is finished by the next; one that runs out of time says how many
 * transcripts are left.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const startedAt = Date.now()
  const inTime = () => Date.now() - startedAt < START_LIMIT_MS

  await using supabase = await createClient({ refreshSession: true })
  const user = await getCurrentUser(supabase)
  if (!user) {
    return errorResponse({ error: 'Unauthorized', stage: 'begin' }, 401)
  }

  const accountError = getAccountChangeError(request, user.id)
  if (accountError) return errorResponse({ ...accountError, stage: 'begin' }, 409)

  const parsedId = UuidSchema.safeParse((await params).id)
  if (!parsedId.success) {
    return errorResponse({ error: 'Invalid project id', stage: 'begin' }, 400)
  }
  const projectId = parsedId.data

  const { data: marked, error: beginError } = await supabase.rpc('begin_project_delete', {
    p_id: projectId,
  })
  if (errorCode(beginError) === 'PJ001') {
    return errorResponse({ error: 'Project not found', stage: 'begin', gone: true }, 404)
  }
  if (beginError || !marked?.[0]) {
    console.error(`[projects] Could not begin deleting ${projectId}:`, beginError)
    return errorResponse(
      { error: 'The project could not be prepared for deletion.', stage: 'begin' },
      500
    )
  }
  // Nothing can enter a marked project, so this list only shrinks. The file
  // keys that come with it are not used: each batch lists its own.
  const transcriptIds: string[] = marked[0].transcript_ids ?? []

  let trusted: DbClient
  try {
    trusted = createAdminClient()
  } catch (error) {
    console.error('[projects] Trusted storage verification is unavailable:', error)
    return errorResponse(
      { error: FILES_REMAIN_MESSAGE, stage: 'storage', remaining_transcripts: transcriptIds.length },
      502
    )
  }

  // An upload under way when its batch went may have finished during a later one.
  // A project of one batch has just been swept, so it needs nothing more.
  const sweepEarlierBatches = async (deleted: number) => {
    if (deleted === 0 || transcriptIds.length <= PROJECT_DELETE_BATCH) return
    await sweepDeletedTranscripts({
      supabase,
      trusted,
      userId: user.id,
      transcriptIds: transcriptIds.slice(0, deleted),
    })
  }
  const outOfTime = async (deleted: number) => {
    await sweepEarlierBatches(deleted)
    return answer({ done: false, remaining_transcripts: transcriptIds.length - deleted })
  }

  for (let start = 0; start < transcriptIds.length; start += PROJECT_DELETE_BATCH) {
    const remaining = transcriptIds.length - start
    if (!inTime()) return outOfTime(start)

    const batch = transcriptIds.slice(start, start + PROJECT_DELETE_BATCH)
    const outcome = await deleteTranscriptsWithFiles({
      supabase,
      trusted,
      userId: user.id,
      transcriptIds: batch,
      deleteRows: () =>
        supabase.rpc('delete_project_transcripts', { p_id: projectId, p_transcript_ids: batch }),
      mayRetry: inTime,
    })

    switch (outcome.kind) {
      case 'deleted':
        break
      case 'gone':
        return goneWhileDeleting()
      case 'files-remain':
        return errorResponse(
          { error: FILES_REMAIN_MESSAGE, stage: 'storage', remaining_transcripts: remaining },
          502
        )
      case 'files-landed':
        if (!inTime()) return outOfTime(start)
        return errorResponse(
          { error: FILES_LANDED_MESSAGE, stage: 'finish', remaining_transcripts: remaining },
          409
        )
      case 'failed':
        console.error(`[projects] Could not delete a batch of ${projectId}:`, outcome.error)
        return errorResponse(
          {
            error: BATCH_FAILED_MESSAGE,
            stage: 'finish',
            // With no answer the batch may have gone, so the number isn't known.
            remaining_transcripts: isUncertainOutcome(outcome.error) ? undefined : remaining,
          },
          500
        )
    }
  }

  await sweepEarlierBatches(transcriptIds.length)

  // Always in the request that removed the last batch, however long it took. It
  // refuses (PJ004) while the project still holds a transcript.
  const { error: finishError } = await supabase.rpc('finish_project_delete', {
    p_id: projectId,
    p_transcript_ids: [],
  })
  if (!finishError) return answer({ done: true })

  switch (errorCode(finishError)) {
    case 'PJ001':
      return goneWhileDeleting()
    case 'PJ004':
      return errorResponse({ error: CHANGED_MESSAGE, stage: 'finish' }, 409)
    default:
      console.error(`[projects] Could not finish deleting ${projectId}:`, finishError)
      return errorResponse(
        { error: FINISH_FAILED_MESSAGE, stage: 'finish', remaining_transcripts: 0 },
        500
      )
  }
}
