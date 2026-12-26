'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { SEARCH_PAGE, type SearchAnswer, type SearchLine, type SearchMeaning, type SearchRequest } from '@/contracts/search'
import { searchTranscripts } from '@/lib/supabase/queries'
import { lineKey } from './rows'

const TYPING_PAUSE_MS = 200
/** Closest spellings are slow to find, so they wait until typing has really stopped. */
const SPELLING_PAUSE_MS = 500
/** One that never answers counts as failed, so it can be tried again. */
const READ_LIMIT_MS = 30_000

export type SearchResults = {
  /** The search these answer: its key, and what was typed. */
  asked: string
  typed: string
  request: SearchRequest
  answer: SearchAnswer
  /** Matching lines in order, as far as they have been read, by transcript. The answer itself holds each one's best few. */
  lines: Readonly<Record<string, readonly SearchLine[]>>
}

export type SearchPhase = 'idle' | 'searching' | 'spelling' | 'ready' | 'failed'

/** The database looks for near spellings of words of four letters or more. */
const mayBeMisspelt = (meaning: SearchMeaning) =>
  'word' in meaning && !meaning.found && (meaning.word.match(/\p{L}/gu)?.length ?? 0) >= 4

const withLimit = (signal: AbortSignal) => AbortSignal.any([signal, AbortSignal.timeout(READ_LIMIT_MS)])

function withPage(answer: SearchAnswer, page: SearchAnswer): SearchAnswer {
  const have = new Set(answer.transcripts.map(({ id }) => id))
  const added = page.transcripts.filter(({ id }) => !have.has(id))
  const speakers = new Set(answer.speakers.map(({ id }) => id))
  const transcripts = [...answer.transcripts, ...added]
  return {
    ...answer,
    // Transcripts deleted since leave fewer than were counted: a page with nothing new is the last.
    transcript_count: added.length ? page.transcript_count : transcripts.length,
    transcripts,
    speakers: [...answer.speakers, ...page.speakers.filter(({ id }) => !speakers.has(id))],
  }
}

function withLines(results: SearchResults, transcriptId: string, from: number, read: readonly SearchLine[]): SearchResults {
  const before = (results.lines[transcriptId] ?? []).slice(0, from)
  const have = new Set(before.map(({ id }) => id))
  const lines = [...before, ...read.filter(({ id }) => !have.has(id))]
  const settle = lines.length > before.length
  return {
    ...results,
    lines: { ...results.lines, [transcriptId]: lines },
    answer: settle ? results.answer : {
      ...results.answer,
      transcripts: results.answer.transcripts.map((transcript) =>
        transcript.id === transcriptId ? { ...transcript, line_count: lines.length } : transcript),
    },
  }
}

const NO_READS: Readonly<Record<string, 'reading' | 'failed'>> = {}
const linesOf = (answer: SearchAnswer) => answer.transcripts[0]?.lines ?? []

/**
 * Asks for a search once typing pauses, and holds the last answer. The answer
 * to an earlier search stays until the next one arrives, so check `phase`
 * before acting on it: only `ready` means it answers what is asked now. Each
 * `visit` (search being opened) asks again for as much as was loaded.
 */
export function useSearchAnswer({ request, typed, open, visit, composing, chosen }: {
  /** What to ask, or null for nothing. */
  request: SearchRequest | null
  typed: string
  open: boolean
  visit: number
  /** An input method is still building a word: nothing is asked meanwhile. */
  composing: boolean
  /** The chosen row's key: asked again, a line is read as far as it now stands. */
  chosen: string | null
}) {
  const [results, setResults] = useState<SearchResults | null>(null)
  const [settled, setSettled] = useState<{ turn: string; phase: 'ready' | 'failed' | 'spelling' } | null>(null)
  const [attempt, setAttempt] = useState(0)
  // Pages being read, or that couldn't be: 'transcripts', or a transcript whose lines they are.
  // They belong to one answer, known by its `terms`: a fresh one starts without any.
  const [reads, setReads] = useState<{ of: SearchAnswer['terms'] | null; byKey: Readonly<Record<string, 'reading' | 'failed'>> }>({ of: null, byKey: {} })

  const asked = request && JSON.stringify(request)
  const turn = `${visit}/${attempt}/${asked}`
  const phase: SearchPhase = asked === null ? 'idle' : settled?.turn === turn ? settled.phase : 'searching'
  // An answer to a search that was cleared would come back for a moment under
  // the next one, and the same search typed again would pass for answered.
  if (asked === null && (results || settled)) {
    setResults(null)
    setSettled(null)
  }

  const latest = useRef({ request, typed, results, chosen })
  useEffect(() => { latest.current = { request, typed, results, chosen } })
  const lastAsked = useRef<{ visit: number; terms: string } | null>(null)
  const hurry = useRef(() => {})

  useEffect(() => {
    const { request: wanted, typed: text, results: held, chosen: keep } = latest.current
    if (!open || composing) return
    // Only typing is waited for: a filter, a retry or opening search asks at once.
    const terms = JSON.stringify(wanted?.terms ?? [])
    const typing = lastAsked.current?.visit === visit && lastAsked.current.terms !== terms
    lastAsked.current = { visit, terms }
    if (!wanted || asked === null) return
    const stop = new AbortController()
    const { signal } = stop
    let hurried = () => {}
    const now = new Promise<void>((resolve) => { hurried = resolve })
    hurry.current = hurried
    let timer: ReturnType<typeof setTimeout> | undefined
    const pause = (ms: number) => Promise.race([now, new Promise<void>((resolve) => { timer = setTimeout(resolve, ms) })])

    const refreshing = held?.asked === asked ? held : null

    const run = async () => {
      if (typing) await pause(TYPING_PAUSE_MS)
      if (signal.aborted) return
      let used = wanted
      let answer = await searchTranscripts(used, withLimit(signal))
      if (answer.terms.some(mayBeMisspelt)) {
        if (signal.aborted) return
        setSettled({ turn, phase: 'spelling' })
        if (typing) await pause(SPELLING_PAUSE_MS - TYPING_PAUSE_MS)
        if (signal.aborted) return
        used = { ...wanted, near: true }
        answer = await searchTranscripts(used, withLimit(signal))
      }

      // Opened again: read as far as was read before, so the place in the list is still there.
      const pages = refreshing ? Math.ceil(refreshing.answer.transcripts.length / SEARCH_PAGE) : 1
      const read = refreshing ? Object.entries(refreshing.lines) : []
      const [more, meetings] = await Promise.all([
        Promise.all(Array.from({ length: Math.max(0, pages - 1) }, (_, page) =>
          searchTranscripts({ ...used, transcriptOffset: (page + 1) * SEARCH_PAGE }, withLimit(signal)))),
        Promise.all(read.map(async ([transcriptId, lines]) => {
          const pagesOfLines: SearchLine[] = []
          const isKept = ({ id }: SearchLine) => lineKey(transcriptId, id) === keep
          // Lines before it may match only since then: the chosen one can be on the next page now.
          let seek = lines.some(isKept)
          while (pagesOfLines.length < lines.length || (seek && !pagesOfLines.some(isKept))) {
            if (pagesOfLines.length >= lines.length) seek = false
            const page = linesOf(await searchTranscripts({ ...used, transcriptId, lineOffset: pagesOfLines.length }, withLimit(signal)))
            if (!page.length) break
            pagesOfLines.push(...page)
          }
          return [transcriptId, pagesOfLines] as const
        })),
      ])
      if (signal.aborted) return
      setResults({
        asked, typed: text, request: used,
        answer: more.reduce(withPage, answer),
        lines: Object.fromEntries(meetings.filter(([, lines]) => lines.length > 0)),
      })
      setSettled({ turn, phase: 'ready' })
    }
    run().catch((error: unknown) => {
      if (signal.aborted) return
      // Never what was typed: only the kind of failure.
      console.error('[search] A search failed:', (error as { code?: unknown } | null)?.code ?? 'no code')
      setSettled({ turn, phase: 'failed' })
    })
    return () => { stop.abort(); clearTimeout(timer) }
  }, [asked, attempt, composing, open, turn, visit])

  // One read of each at a time: asked for again meanwhile, it is the same one.
  const reading = useRef(new Map<string, { terms: SearchAnswer['terms']; done: Promise<SearchResults | null> }>())
  const read = useCallback((key: string, ask: Partial<SearchRequest>, add: (held: SearchResults, page: SearchAnswer) => SearchResults) => {
    const held = latest.current.results
    if (!held) return Promise.resolve(null)
    const { terms } = held.answer
    // Another search, or a fresh answer to this one, takes the place of what was held.
    const isHeld = () => latest.current.results?.answer.terms === terms
    const running = reading.current.get(key)
    if (running?.terms === terms) return running.done

    const mark = (state?: 'reading' | 'failed') => setReads((current) => {
      const { [key]: _, ...others } = current.of === terms ? current.byKey : {}
      return { of: terms, byKey: state ? { ...others, [key]: state } : others }
    })
    const run = async () => {
      try {
        const page = await searchTranscripts({ ...held.request, ...ask }, AbortSignal.timeout(READ_LIMIT_MS))
        if (!isHeld()) return null
        const next = add(latest.current.results!, page)
        latest.current.results = next
        setResults(next)
        mark()
        return next
      } catch {
        if (isHeld()) mark('failed')
        return null
      } finally {
        if (reading.current.get(key)?.terms === terms) reading.current.delete(key)
      }
    }
    mark('reading')
    const done = run()
    reading.current.set(key, { terms, done })
    return done
  }, [])

  return {
    results,
    phase,
    /** How a page asked for with `readMore` or `readLines` stands; missing once it is in. */
    reads: results && reads.of === results.answer.terms ? reads.byKey : NO_READS,
    /** Enter: don't wait for a pause in the typing. */
    hurry: useCallback(() => hurry.current(), []),
    retry: useCallback(async () => setAttempt((count) => count + 1), []),
    /** The next transcripts of the list. */
    readMore: useCallback(() => read(
      'transcripts',
      { transcriptOffset: latest.current.results?.answer.transcripts.length ?? 0 },
      (held, page) => ({ ...held, answer: withPage(held.answer, page) })
    ), [read]),
    /** One transcript's next matching lines, in order. */
    readLines: useCallback((transcriptId: string) => {
      const lineOffset = latest.current.results?.lines[transcriptId]?.length ?? 0
      return read(transcriptId, { transcriptId, lineOffset },
        (held, page) => withLines(held, transcriptId, lineOffset, linesOf(page)))
    }, [read]),
  }
}
