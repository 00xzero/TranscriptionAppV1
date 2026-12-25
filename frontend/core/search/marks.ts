/**
 * Which parts of a line to mark: the words that made it a result, as the
 * database took them. A phrase is marked only where its words stand together.
 */
import type { SearchMeaning } from '@/contracts/search'

export type Span = { start: number; end: number }
export type LineMarks = {
  /** In order, never overlapping. */
  spans: Span[]
  /** One unbroken stretch holding every term, for the editor's Find. Null when they are apart. */
  together: Span | null
}

type Token = Span & { text: string }

/** Splits as the database does: "Q3/Q4" is two words and "3.5" is one. */
function tokens(text: string): Token[] {
  return [...text.matchAll(/\p{N}+(?:\.\p{N}+)+|[\p{L}\p{N}\p{M}]+/gu)]
    .map((match) => ({ text: match[0].toLowerCase(), start: match.index, end: match.index + match[0].length }))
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

/** Leaves a letter alone if lower case would lengthen it (İ), which would move every place after it. */
function lowerInPlace(text: string): string {
  return text.replace(/\p{Lu}/gu, (letter) => {
    const lower = letter.toLowerCase()
    return lower.length === letter.length ? lower : letter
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

const words = (text: string) => tokens(text).map((token) => token.text)

function spansOf(meaning: SearchMeaning, line: string, lineTokens: Token[]): Span[] {
  if ('plain' in meaning) return textAt(line, meaning.plain)
  if ('phrase' in meaning) return wordsAt(lineTokens, words(meaning.phrase), false)
  if ('words' in meaning) return meaning.words.flatMap((word) => wordsAt(lineTokens, words(word), false))
  if ('prefix' in meaning) return wordsAt(lineTokens, words(meaning.prefix), true)
  return []
}

/** Joins spans that touch, or have less than a word between them if `gap` says so. */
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
  const perTerm = meanings.map((meaning) => spansOf(meaning, line, lineTokens)).filter((spans) => spans.length)
  const all = perTerm.flat()
  const together = joined(all, (between) => !/[\p{L}\p{N}]/u.test(between), line)
    .find((stretch) => perTerm.every((spans) => spans.some((span) => span.start >= stretch.start && span.end <= stretch.end)))
  return { spans: joined(all, () => false, line), together: together ?? null }
}
