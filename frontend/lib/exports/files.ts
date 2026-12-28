import { calendarDay } from '@/core/transcripts/meeting-date'
import { AccountChangedError } from '@/lib/auth/account-boundary'
import { pageAccountFetch } from '@/lib/auth/account-bound-fetch'
import type { TranscriptActionTarget } from '@/lib/transcripts/actions'
import { isBeingDeleted } from '@/lib/transcripts/deleteQueue'
import { getDownloadFilename, uniqueFilename } from './filename'

export type ExportFormat = 'docx' | 'vtt' | 'txt' | 'md'

/** Why one can't be exported however often it is tried. */
export type SkipReason = 'unfinished' | 'deleting' | 'gone'

export type ExportedFile = { name: string; type: string; content: ArrayBuffer }

export type ExportResults = {
  /** In the order asked for, whichever came first. */
  files: ExportedFile[]
  failed: TranscriptActionTarget[]
  skipped: { transcript: TranscriptActionTarget; reason: SkipReason }[]
}

/** Nothing can be exported until they sign in again. */
export class SignedOutError extends Error {}

const AT_ONCE = 3
/** Longer than the server may take, so that one answer that never comes can't hold up the rest. */
const FILE_LIMIT_MS = 75_000

/**
 * Fetches a file for each transcript, a few at a time. One that fails is
 * reported and the rest go on. Throws once `signal` stops it, and when no
 * further one could succeed: signed out, or the page's account has changed.
 */
export async function fetchExports({ transcripts, format, signal, onProgress }: {
  transcripts: readonly TranscriptActionTarget[]
  format: ExportFormat
  signal: AbortSignal
  /** After each one, whatever became of it. */
  onProgress: (done: number) => void
}): Promise<ExportResults> {
  const results: (ExportedFile | SkipReason | null)[] = []
  const stop = new AbortController()
  const stopped = AbortSignal.any([signal, stop.signal])
  let next = 0
  let done = 0
  const work = async () => {
    while (next < transcripts.length) {
      const index = next++
      results[index] = await fetchExport(transcripts[index].id, format, stopped)
      onProgress(++done)
    }
  }
  try {
    await Promise.all(Array.from({ length: AT_ONCE }, work))
  } finally {
    stop.abort()
  }

  const sorted: ExportResults = { files: [], failed: [], skipped: [] }
  transcripts.forEach((transcript, index) => {
    const result = results[index]
    if (result === null) sorted.failed.push(transcript)
    else if (typeof result === 'string') sorted.skipped.push({ transcript, reason: result })
    else sorted.files.push(result)
  })
  return sorted
}

/** One file, why there is none, or null when it failed and is worth trying again. */
async function fetchExport(id: string, format: ExportFormat, stopped: AbortSignal): Promise<ExportedFile | SkipReason | null> {
  stopped.throwIfAborted()
  if (isBeingDeleted(id)) return 'deleting'
  // Dates in the file are the person's own, which only the browser knows.
  const timeZone = encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone)
  try {
    const response = await pageAccountFetch(`/api/transcripts/${id}/export/${format}?time_zone=${timeZone}`, {
      signal: AbortSignal.any([stopped, AbortSignal.timeout(FILE_LIMIT_MS)]),
    })
    if (response.status === 401) throw new SignedOutError()
    if (response.status === 404) return 'gone'
    if (response.status === 409) return 'unfinished'
    if (!response.ok) throw new Error(`Export answered ${response.status}`)
    return {
      name: getDownloadFilename(response.headers.get('Content-Disposition')) ?? `Transcript.${format}`,
      type: response.headers.get('Content-Type') ?? '',
      content: await response.arrayBuffer(),
    }
  } catch (error) {
    stopped.throwIfAborted()
    if (error instanceof SignedOutError || error instanceof AccountChangedError) throw error
    console.error('Failed to export a transcript:', error)
    return null
  }
}

/**
 * What to download: the file itself when there is only one, else a ZIP of them.
 * `taken` holds the names already given out, and gains these if it succeeds.
 */
export async function packExports(files: readonly ExportedFile[], format: ExportFormat, taken: Set<string>): Promise<File> {
  const names = new Set(taken)
  const named = files.map((file) => ({ ...file, name: uniqueFilename(file.name, names) }))
  const packed = named.length === 1
    ? new File([named[0].content], named[0].name, { type: named[0].type })
    : await zipOf(named, format)
  names.forEach((name) => taken.add(name))
  return packed
}

async function zipOf(files: readonly ExportedFile[], format: ExportFormat): Promise<File> {
  const { default: JSZip } = await import('jszip')
  const zip = new JSZip()
  const now = new Date()
  // JSZip writes the time in UTC, and whatever opens the ZIP reads it as local.
  const date = new Date(now.getTime() - now.getTimezoneOffset() * 60_000)
  for (const { name, content } of files) zip.file(name, content, { date })
  const blob = await zip.generateAsync({
    type: 'blob',
    // A Word file is a ZIP already.
    compression: format === 'docx' ? 'STORE' : 'DEFLATE',
  })
  return new File([blob], `Transcripts_${format.toUpperCase()}_${calendarDay(now)}.zip`, { type: 'application/zip' })
}
