/**
 * Projects, people and organisations whose name a search matches. Names are
 * matched here and not by the database, by the words typed, or the spellings
 * the search settled on, so "Kestral" finds Kestrel once someone has said it.
 */
import type { SearchMeaning, SearchTerm } from '@/contracts/search'
import { words } from './marks'
import { isSmallNumber, loneDigit } from './query'

// Greek sigma has a second shape at the end of a word, and capitals lower-cased one letter at a time never give it.
const sigma = (text: string) => text.replaceAll('ς', 'σ')
const wordsOf = (text: string) => words(text).map(sigma)

/** Whether each term is in the name. The start of a word is enough, names being typed to be found, not read; but a digit is a whole number, and a phrase is exactly its words. */
export function nameMatches(name: string, terms: readonly SearchTerm[], meanings: readonly SearchMeaning[]): boolean {
  const lower = name.toLowerCase()
  const inName = wordsOf(name)
  return terms.length > 0 && terms.every((term, index) => {
    if ('plain' in term) return lower.includes(term.plain.toLowerCase())
    if ('phrase' in term) return ` ${inName.join(' ')} `.includes(` ${wordsOf(term.phrase).join(' ')} `)
    // "Q3/Q4" is two words and "2.5" one, as in the lines.
    if (wordsOf(term.word).every((typed) => inName.some((word) => loneDigit(typed) ? word === typed : word.startsWith(typed)))) return true
    // "2" finds "Two" and the other way round, whether or not either was ever said.
    // Only numbers: the other forms of a word are its endings.
    const numbers = term.forms.filter(isSmallNumber)
    if (numbers.length > 1 && numbers.some((number) => inName.includes(number))) return true
    const meaning = meanings[index]
    return !!meaning && 'words' in meaning && meaning.words.some((word) => inName.includes(sigma(word.toLowerCase())))
  })
}

/** Names that start with what was typed come first; otherwise they keep their order. */
export function byNameStart<T extends { name: string }>(entries: readonly T[], typed: string): T[] {
  const start = typed.trim().toLowerCase()
  const startsWith = ({ name }: T) => name.toLowerCase().startsWith(start)
  return [...entries.filter(startsWith), ...entries.filter((entry) => !startsWith(entry))]
}
