import { NextResponse } from 'next/server'
import type { DbClient } from '@/infra/supabase/types'
import {
  DeleteTranscriptErrorSchema,
  DeleteTranscriptResponseSchema,
  type DeleteTranscriptError,
} from '@/contracts/api'
import { UuidSchema } from '@/contracts/primitives'
import { createClient } from '@/infra/supabase/server'
import { getCurrentUser } from '@/lib/auth/current-user.server'
import { createAdminClient } from '@/infra/supabase/admin'
import { errorCode, isUncertainOutcome } from '@/core/db-errors'
import { deleteTranscriptsWithFiles } from '@/lib/transcripts/delete.server'
import { getAccountChangeError } from '@/lib/auth/account-boundary.server'

// delete_transcript alone may wait 55 s for a save that is running.
export const maxDuration = 300

// Other files may be gone already, so it must not say that nothing was deleted.
const FILES_REMAIN_MESSAGE =
  'Some files could not be removed, so the transcript is still in your library. Try again to finish deleting it.'
const PROJECT_DELETING_MESSAGE = "This transcript's project is being deleted."
const CHANGED_MESSAGE = 'The transcript changed while it was being deleted. Try again.'
const GENERIC_MESSAGE = 'The transcript could not be deleted. Try again.'
const UNCONFIRMED_MESSAGE = 'We couldn’t confirm that the transcript was deleted. Try again to make sure.'

function errorResponse(body: DeleteTranscriptError, status: number) {
  return NextResponse.json(DeleteTranscriptErrorSchema.parse(body), { status })
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  await using supabase = await createClient({ refreshSession: true })
  const user = await getCurrentUser(supabase)
  if (!user) {
    return errorResponse({ error: 'Unauthorized' }, 401)
  }

  const accountError = getAccountChangeError(request, user.id)
  if (accountError) return errorResponse(accountError, 409)

  const parsedId = UuidSchema.safeParse((await params).id)
  if (!parsedId.success) {
    return errorResponse({ error: 'Invalid transcript id' }, 400)
  }
  const transcriptId = parsedId.data

  /**
   * Refuses, once it is certain that the transcript is there to be tried
   * again: an earlier request, whose answer was lost, may have deleted it.
   */
  const refuse = async (error: string, status: number) => {
    const { data, error: unread } = await supabase.from('transcripts').select('id').eq('id', transcriptId).maybeSingle()
    if (unread) return errorResponse({ error: UNCONFIRMED_MESSAGE, unconfirmed: true }, 502)
    return data ? errorResponse({ error }, status) : errorResponse({ error: 'Transcript not found', gone: true }, 404)
  }

  let trusted: DbClient
  try {
    trusted = createAdminClient()
  } catch (error) {
    console.error('[transcripts] Trusted storage verification is unavailable:', error)
    return refuse(FILES_REMAIN_MESSAGE, 502)
  }

  const outcome = await deleteTranscriptsWithFiles({
    supabase,
    trusted,
    userId: user.id,
    transcriptIds: [transcriptId],
    deleteRows: () => supabase.rpc('delete_transcript', { p_id: transcriptId }),
  })

  switch (outcome.kind) {
    case 'deleted':
      return NextResponse.json(DeleteTranscriptResponseSchema.parse({ deleted: true }))
    case 'gone':
      return errorResponse({ error: 'Transcript not found', gone: true }, 404)
    case 'files-remain':
      return refuse(FILES_REMAIN_MESSAGE, 502)
    case 'files-landed':
      return errorResponse({ error: CHANGED_MESSAGE }, 409)
    case 'failed':
      if (errorCode(outcome.error) === 'PJ002') {
        return errorResponse({ error: PROJECT_DELETING_MESSAGE }, 409)
      }
      console.error(`[transcripts] Delete failed for ${transcriptId}:`, outcome.error)
      return isUncertainOutcome(outcome.error)
        ? errorResponse({ error: UNCONFIRMED_MESSAGE, unconfirmed: true }, 502)
        : refuse(GENERIC_MESSAGE, 500)
  }
}
