import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { TranscriptSummary } from '@/contracts/db'
import { fetchJobErrors, type JobError } from '@/lib/supabase/queries'
import { useTranscriptErrors } from '@/lib/transcripts/useTranscriptErrors'
import { makeTranscript } from '../projects/fixtures'

const read = vi.mocked(fetchJobErrors)
const failed = (id: string, updated_at = '2026-12-01T00:00:00Z') => makeTranscript({ id, status: 'error', updated_at })
const reason = (error: string): JobError => ({ error, error_type: 'transcription_error' })

/** Reads that settle when told to, in the order they were asked. */
function heldReads() {
  const reads: { ids: readonly string[]; answer: (errors: Map<string, JobError>) => void; fail: () => void }[] = []
  read.mockImplementation((ids) => new Promise((resolve, reject) => {
    reads.push({ ids, answer: resolve, fail: () => reject(new Error('offline')) })
  }))
  return reads
}

function renderErrors(initial: TranscriptSummary[]) {
  return renderHook(({ transcripts }) => useTranscriptErrors(transcripts), { initialProps: { transcripts: initial } })
}

beforeEach(() => {
  read.mockReset()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => { vi.mocked(console.error).mockRestore() })

test('asks once for each failure, whatever order answers arrive in', async () => {
  const reads = heldReads()
  const [a, b, c] = [failed('a'), failed('b'), failed('c')]
  const { result, rerender } = renderErrors([a, b, makeTranscript({ id: 'fine' })])
  rerender({ transcripts: [a, b, c] })
  expect(reads.map((entry) => entry.ids)).toEqual([['a', 'b'], ['c']])

  await act(async () => reads[1].answer(new Map([['c', reason('C broke')]])))
  expect(result.current.errorOf(a)).toBeUndefined()
  await act(async () => reads[0].answer(new Map([['a', reason('A broke')]])))

  expect(result.current.errorOf(a)).toEqual(reason('A broke'))
  // No stored message is an answer too, and is remembered.
  expect(result.current.errorOf(b)).toBeNull()
  expect(result.current.errorOf(c)).toEqual(reason('C broke'))
  rerender({ transcripts: [{ ...a }, { ...b }, { ...c }] })
  expect(read).toHaveBeenCalledTimes(2)
})

test('a failed read is kept until Retry asks for that transcript again', async () => {
  read.mockRejectedValueOnce(new Error('offline'))
  const [a, b] = [failed('a'), failed('b')]
  const { result, rerender } = renderErrors([a, b])
  await waitFor(() => expect(result.current.errorOf(a)).toBe('failed'))
  rerender({ transcripts: [{ ...a }, { ...b }] })
  expect(read).toHaveBeenCalledTimes(1)

  read.mockResolvedValueOnce(new Map([['a', reason('A broke')]]))
  await act(async () => result.current.retry(a))
  expect(read).toHaveBeenLastCalledWith(['a'])
  expect(result.current.errorOf(a)).toEqual(reason('A broke'))
  expect(result.current.errorOf(b)).toBe('failed')
})

test('a batch that fails leaves the answers of the others alone', async () => {
  const reads = heldReads()
  const transcripts = Array.from({ length: 101 }, (_, index) => failed(`t${index}`))
  const last = transcripts[100]
  const { result } = renderErrors(transcripts)
  expect(reads.map((entry) => entry.ids.length)).toEqual([100, 1])

  await act(async () => reads[1].fail())
  expect(result.current.errorOf(last)).toBe('failed')
  expect(result.current.errorOf(transcripts[0])).toBeUndefined()
  await act(async () => reads[0].answer(new Map(reads[0].ids.map((id) => [id, reason(`${id} broke`)]))))
  for (const transcript of transcripts.slice(0, 100)) {
    expect(result.current.errorOf(transcript)).toEqual(reason(`${transcript.id} broke`))
  }
  expect(result.current.errorOf(last)).toBe('failed')

  await act(async () => result.current.retry(last))
  expect(reads[2].ids).toEqual(['t100'])
  await act(async () => reads[2].answer(new Map([['t100', reason('t100 broke')]])))
  expect(result.current.errorOf(last)).toEqual(reason('t100 broke'))
})

test('a late answer or failure for an earlier attempt changes nothing', async () => {
  const reads = heldReads()
  const first = failed('a')
  const again = failed('a', '2026-12-02T00:00:00Z')
  const third = failed('a', '2026-12-03T00:00:00Z')
  const { result, rerender } = renderErrors([first])
  rerender({ transcripts: [again] })
  rerender({ transcripts: [third] })
  expect(reads).toHaveLength(3)

  await act(async () => reads[2].fail())
  expect(result.current.errorOf(third)).toBe('failed')
  await act(async () => reads[0].answer(new Map([['a', reason('Old reason')]])))
  await act(async () => reads[1].fail())
  // The newest attempt still offers its own Retry.
  expect(result.current.errorOf(third)).toBe('failed')

  await act(async () => result.current.retry(third))
  await act(async () => reads[3].answer(new Map([['a', reason('New reason')]])))
  expect(result.current.errorOf(third)).toEqual(reason('New reason'))
  // Working again, it has no error to show.
  expect(result.current.errorOf({ ...third, status: 'completed' })).toBeUndefined()
})
