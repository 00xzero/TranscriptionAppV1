import { errorCode } from '@/core/db-errors'
import type { DbClient } from '@/infra/supabase/types'
import { TranscriptStatusSchema } from '@/contracts/db'
import { EditorTranscriptSchema } from '@/contracts/editor'

/** Postgres: the text is not a uuid. */
const INVALID_ID = '22P02'

/** Seed editor metadata in the same account-bound read as the route guard. */
export async function fetchEditorPageMetadata(supabase: DbClient, transcriptId: string) {
  const { data, error } = await supabase
    .from('transcripts')
    .select('status, title, project_id, created_at, meeting_date, engine, model, engine_model, duration_seconds, waveform_status')
    .eq('id', transcriptId)
    .maybeSingle()
  return {
    // Deleted, another account's, or an address that is no transcript id at all.
    // Any other failure to read says nothing about whether it is there.
    missing: error ? errorCode(error) === INVALID_ID : data === null,
    status: TranscriptStatusSchema.safeParse(data?.status).data ?? null,
    metadata: EditorTranscriptSchema.safeParse(data).data ?? null,
  }
}
