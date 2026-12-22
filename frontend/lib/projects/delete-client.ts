import {
  DeleteProjectErrorSchema,
  DeleteProjectResponseSchema,
  type DeleteProjectError,
  type DeleteProjectResponse,
} from '@/contracts/api'
import { accountBoundFetch } from '@/lib/auth/account-bound-fetch'

export class DeleteProjectRequestError extends Error {
  readonly status: number
  readonly stage: DeleteProjectError['stage'] | null
  readonly gone: boolean
  readonly remainingTranscripts?: number

  constructor(status: number, details: DeleteProjectError | null, cause?: unknown) {
    super(
      details?.error ?? `The project delete request returned an invalid response (${status}).`,
      cause === undefined ? undefined : { cause }
    )
    this.name = 'DeleteProjectRequestError'
    this.status = status
    this.stage = details?.stage ?? null
    this.gone = Boolean(details && 'gone' in details && details.gone === true)
    this.remainingTranscripts =
      details?.stage === 'storage' || details?.stage === 'finish'
        ? details.remaining_transcripts
        : undefined
  }
}

/**
 * Delete a project, everything nested in it and all their files. One request
 * deletes what it has time for, so this sends another until the project is
 * gone, always for the account that started. It gives up only when the number
 * of transcripts left has not fallen since the request before; a request that
 * deleted none itself is fine, since another tab may be deleting them.
 */
export async function deleteProjectRequest(id: string, expectedUserId: string): Promise<void> {
  let before = Infinity
  while (true) {
    const answer = await requestDelete(id, expectedUserId)
    if (answer.done) return
    if (answer.remaining_transcripts >= before) {
      throw new DeleteProjectRequestError(200, {
        error: 'Deleting the project has stopped making progress. Try again to finish.',
        stage: 'finish',
        remaining_transcripts: answer.remaining_transcripts,
      })
    }
    before = answer.remaining_transcripts
  }
}

async function requestDelete(id: string, expectedUserId: string): Promise<DeleteProjectResponse> {
  const response = await accountBoundFetch(`/api/projects/${id}/delete`, { method: 'POST' }, expectedUserId)
  let body: unknown
  try {
    body = await response.json()
  } catch (error) {
    throw new DeleteProjectRequestError(response.status, null, error)
  }

  if (response.ok) {
    const parsed = DeleteProjectResponseSchema.safeParse(body)
    if (!parsed.success) {
      throw new DeleteProjectRequestError(response.status, null, parsed.error)
    }
    return parsed.data
  }

  const parsed = DeleteProjectErrorSchema.safeParse(body)
  if (!parsed.success) {
    throw new DeleteProjectRequestError(response.status, null, parsed.error)
  }
  throw new DeleteProjectRequestError(response.status, parsed.data)
}
