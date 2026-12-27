import { useMemo } from 'react'
import { usePreferences } from '@/lib/settings/usePreferences'
import type { TranscriptColumn } from './fit'

/**
 * Of the columns that belong on a page, the ones this person shows, in their
 * order. The same array until that changes.
 */
export function useTranscriptColumns(available: readonly TranscriptColumn[]): readonly TranscriptColumn[] {
  const { transcriptColumns } = usePreferences().preferences
  const chosen = transcriptColumns.filter(({ id, shown }) => shown && available.includes(id)).map(({ id }) => id).join()
  return useMemo(() => (chosen ? chosen.split(',') as TranscriptColumn[] : []), [chosen])
}
