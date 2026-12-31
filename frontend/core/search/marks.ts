/**
 * Which parts of a line to mark: the words that made it a result, as the
 * database took them. A phrase is marked only where its words stand together.
 */
import type { SearchMeaning } from '@/contracts/search'
import { isCommonWord } from './query'

export type Span = { start: number; end: number }
export type LineMarks = {
  /** In order, never overlapping. */
  spans: Span[]
  /** One stretch holding every term, for the editor's Find: only words too common to be searched for may come between. Null when they are apart. */
  together: Span | null
}

type Token = Span & { text: string }

/** Lower case as the database has it: İ is i, not the two characters that would move every place after it. */
function lowerInPlace(text: string): string {
  return text.replace(/\p{L}/gu, (letter) => letter.toLowerCase().slice(0, letter.length))
}

/** Splits as the database does: "Q3/Q4" is two words and "3.5" is one. */
function tokens(text: string): Token[] {
  return [...text.matchAll(/\p{N}+(?:\.\p{N}+)+|[\p{L}\p{N}\p{M}]+/gu)]
    .map((match) => ({ text: lowerInPlace(match[0]), start: match.index, end: match.index + match[0].length }))
}

function wordsAt(line: Token[], words: string[], prefix: boolean): Span[] {
  if (!words.length) return []
  return line.flatMap((first, at) => {
    const last = line[at + words.length - 1]
    const matches = last && words.every((word, i) =>
      prefix && i === words.length - 1 ? line[at + i].text.startsWith(word) : line[at + i].text === word)
    return matches ? [{ start: first.start, end: last.end }] : []
  })
}


function textAt(line: string, wanted: string): Span[] {
  const [where, what] = [lowerInPlace(line), lowerInPlace(wanted)]
  const spans: Span[] = []
  for (let at = where.indexOf(what); at !== -1; at = where.indexOf(what, at + what.length)) {
    spans.push({ start: at, end: at + what.length })
  }
  return spans
}

export const words = (text: string) => tokens(text).map((token) => token.text)

function spansOf(meaning: SearchMeaning, line: string, lineTokens: Token[]): Span[] {
  if ('plain' in meaning) return textAt(line, meaning.plain)
  if ('phrase' in meaning) return wordsAt(lineTokens, words(meaning.phrase), false)
  if ('words' in meaning) return meaning.words.flatMap((word) => wordsAt(lineTokens, words(word), false))
  if ('prefix' in meaning) return wordsAt(lineTokens, words(meaning.prefix), true)
  return []
}

/** Joins spans that touch, or have only what `gap` allows between them. */
function joined(spans: Span[], gap: (between: string) => boolean, line: string): Span[] {
  const result: Span[] = []
  for (const span of [...spans].sort((a, b) => a.start - b.start || a.end - b.end)) {
    const last = result.at(-1)
    if (last && (span.start <= last.end || gap(line.slice(last.end, span.start)))) last.end = Math.max(last.end, span.end)
    else result.push({ ...span })
  }
  return result
}

export function markLine(line: string, meanings: readonly SearchMeaning[]): LineMarks {
  const lineTokens = tokens(line)
  // Punctuation alone asks for nothing, so it needs no place in the line.
  const perTerm = meanings.filter((meaning) => 'plain' in meaning || 'phrase' in meaning || 'words' in meaning || 'prefix' in meaning)
    .map((meaning) => spansOf(meaning, line, lineTokens))
  const all = perTerm.flat()
  const holdingAll = (gap: (between: string) => boolean) => joined(all, gap, line)
    .find((stretch) => perTerm.every((spans) => spans.some((span) => span.start >= stretch.start && span.end <= stretch.end)))
  const together = holdingAll((between) => !words(between).length)
    ?? holdingAll((between) => words(between).every(isCommonWord))
  return { spans: joined(all, () => false, line), together: together ?? null }
}
