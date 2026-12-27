import { useCallback } from 'react'
import { useFit } from '@/lib/hooks/useFit'
import { fitColumns, type TranscriptColumn } from './fit'

/** How the columns fit the table given `ref`. */
export const useColumnFit = (wanted: readonly TranscriptColumn[]) =>
  useFit(useCallback((width: number) => fitColumns(width, wanted), [wanted]))
