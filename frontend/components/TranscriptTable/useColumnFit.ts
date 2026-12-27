import { useCallback } from 'react'
import { useFit } from '@/lib/hooks/useFit'
import { fitColumns, UNDER_TITLE, type ColumnFit, type TranscriptColumn } from './fit'

/** Whether every row looks the same. Of the columns left out, only those written under the title show in it. */
const sameFit = (a: ColumnFit, b: ColumnFit) =>
  a.template === b.template && (a.tags === b.tags || !b.shown.includes('tags')) && a.compact === b.compact &&
  a.shown.join() === b.shown.join() && UNDER_TITLE.every((column) => a.lost.includes(column) === b.lost.includes(column))

/** How the columns fit the table given `ref`. */
export const useColumnFit = (wanted: readonly TranscriptColumn[], ticks = false) =>
  useFit(useCallback((width: number) => fitColumns(width, wanted, ticks), [wanted, ticks]), sameFit)
