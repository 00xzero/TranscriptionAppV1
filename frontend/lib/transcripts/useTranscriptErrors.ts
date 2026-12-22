import { useCallback, useEffect, useRef, useState } from 'react'
import type { TranscriptSummary } from '@/contracts/db'
import { fetchJobErrors, type JobError } from '@/lib/supabase/queries'

/** Why a transcript failed; null when no reason was stored; `failed` when the read failed. */
export type TranscriptErrorAnswer = JobError | null | 'failed'

type Failed = Pick<TranscriptSummary, 'id' | 'updated_at'>

/** One failure: a transcript that fails again has a new `updated_at`, so a new key. */
const keyOf = (transcript: Failed) => `${transcript.id}:${transcript.updated_at}`

/**
 * Why each failed transcript in the list failed, asked once per failure. An
 * answer is kept under the failure it was asked for, so a late one never
 * speaks for a newer attempt. A read that failed is asked again only by
 * `retry`.
 */
export function useTranscriptErrors(transcripts: readonly TranscriptSummary[]) {
  const [answers, setAnswers] = useState<ReadonlyMap<string, TranscriptErrorAnswer>>(new Map())
  const asked = useRef(new Set<string>())

  const ask = useCallback(async (failed: readonly Failed[]) => {
    let answerFor: (id: string) => TranscriptErrorAnswer
    try {
      const errors = await fetchJobErrors(failed.map((transcript) => transcript.id))
      answerFor = (id) => errors.get(id) ?? null
    } catch (error) {
      console.error('Failed to fetch transcript errors:', error)
      answerFor = () => 'failed'
    }
    setAnswers((current) => {
      const next = new Map(current)
      for (const transcript of failed) next.set(keyOf(transcript), answerFor(transcript.id))
      return next
    })
  }, [])

  useEffect(() => {
    const due = transcripts.filter((transcript) =>
      transcript.status === 'error' && !asked.current.has(keyOf(transcript)))
    if (due.length === 0) return
    for (const transcript of due) asked.current.add(keyOf(transcript))
    void ask(due)
  }, [transcripts, ask])

  const retry = useCallback((transcript: Failed) => {
    setAnswers((current) => {
      const next = new Map(current)
      next.delete(keyOf(transcript))
      return next
    })
    void ask([transcript])
  }, [ask])

  /** Undefined until answered, and for a transcript that has not failed. */
  const errorOf = useCallback((transcript: TranscriptSummary) =>
    transcript.status === 'error' ? answers.get(keyOf(transcript)) : undefined, [answers])

  return { errorOf, retry }
}
