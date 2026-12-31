/**
 * What someone typed, as the terms the database looks for. It only separates
 * quotes and spaces and adds simple English endings: the database splits
 * "Q3/Q4" itself, as it does in the lines.
 */
import { MAX_SEARCH_LENGTH, MAX_SEARCH_TERMS, type SearchTerm } from '@/contracts/search'
import { NO_SPACE_CHAR } from '@/core/transcript/text-utils'

const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u

/** Said in nearly every line, so left out unless there is nothing else, or they are quoted. */
const COMMON: ReadonlySet<string> = new Set((
  'a an the and or but of to in on at by for from with as is am are was were be been it its this that these those ' +
  'i you he she we they me him her us them my your his our their do does did have has had not so if then ' +
  'there what which who when where how will would can could should just about'
).split(' '))

/** Engines write a small number either way, "section 5" or "section five", so each finds the other. */
const DIGITS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine']
/** The digit of a word that is one digit alone, whatever punctuation is around it: "5", "#5", "5?". */
export const loneDigit = (word: string) => /^[^\p{L}\p{N}]*([0-9])[^\p{L}\p{N}]*$/u.exec(word)?.[1]

/** Whether this is a number from 0 to 9, as a digit or as its word. */
export const isSmallNumber = (word: string) => /^[0-9]$/.test(word) || DIGITS.includes(word)

/** Whether a word is too common to be searched for beside others, given in lower case. */
export const isCommonWord = (word: string) => COMMON.has(word)

/** The terms of a search, at most as many as the database takes. Empty when there is nothing to look for. */
export const searchTerms = (typed: string): SearchTerm[] => allTerms(typed).slice(0, MAX_SEARCH_TERMS)

/** Whether a search has more terms than are looked for: the last ones are left out. */
export const leavesTermsOut = (typed: string): boolean => allTerms(typed).length > MAX_SEARCH_TERMS

function allTerms(typed: string): SearchTerm[] {
  const text = typed.normalize('NFC').slice(0, MAX_SEARCH_LENGTH)
  const terms: SearchTerm[] = []
  // Typed twice, a word asks for no more than once.
  const seen = new Set<string>()
  // A quote still open is not a phrase yet: its words are looked for one by one.
  const parts = [...text.matchAll(/["“”„«»]([^"“”„«»]*)["“”„«»]|[^\s"“”„«»]+/gu)]
  const stillTyping = /[^\s"“”„«»]$/u.test(text)

  parts.forEach((part, index) => {
    const phrase = part[1]?.trim()
    const word = phrase ?? part[0]
    if (!LETTER_OR_DIGIT.test(word)) return
    const key = `${phrase === undefined ? '' : '"'}${word.toLowerCase()}`
    if (seen.has(key)) return
    seen.add(key)
    // Japanese has no spaces between words, so one can't be looked for as a word.
    if (NO_SPACE_CHAR.test(word)) terms.push({ plain: word })
    else if (phrase !== undefined) terms.push({ phrase })
    // A letter alone says too little, but a number is what tells "phase 1" from "phase 2".
    else if ([...word].length > 1 || /\p{N}/u.test(word)) {
      // One digit is never the start of a longer number: "phase 2" is not "phase 20".
      const unfinished = stillTyping && index === parts.length - 1 && !loneDigit(word)
      terms.push({ word, forms: endings(word), unfinished })
    }
  })

  const telling = terms.filter((term) => !('word' in term) || !COMMON.has(term.word.toLowerCase()))
  return telling.length ? telling : terms
}

/** One syllable ending in a single consonant after a single vowel: "plan" makes "planned". */
const DOUBLES = /^[^aeiou]*[aeiouy][^aeiouwxy]$/
const ENDS_LIKE_IT = /[aeiou][^aeiouwxy]$/

/**
 * The word with its simple English endings, whichever of them it has now:
 * sign, signs, signed, signing. "Decided" doesn't lead to "decision". Some are
 * no real words, which is harmless: nobody has said them. A number from 0 to 9
 * comes as a digit and as a word.
 */
export function endings(word: string): string[] {
  const typed = word.toLowerCase()
  const digit = loneDigit(typed)
  if (digit) return [digit, DIGITS[Number(digit)]]
  if (!/^[a-z]{3,}$/.test(typed)) return [typed]
  const forms = new Set([typed])
  if (DIGITS.includes(typed)) forms.add(String(DIGITS.indexOf(typed)))
  for (const base of bases(typed)) for (const form of inflected(base)) forms.add(form)
  return [...forms]
}

/** The words this one could be a form of, itself among them. */
function bases(word: string): string[] {
  const found = [word]
  const add = (base: string) => { if (base.length >= 3) found.push(base) }

  if (/ies$|ied$/.test(word)) add(word.slice(0, -3) + 'y')
  else if (/(s|x|z|ch|sh)es$/.test(word)) { add(word.slice(0, -2)); add(word.slice(0, -1)) }
  else if (/[^s]s$/.test(word)) add(word.slice(0, -1))
  else {
    const stem = /ing$/.test(word) ? word.slice(0, -3) : /ed$/.test(word) ? word.slice(0, -2) : null
    if (stem && /[aeiouy]/.test(stem)) {
      // "planned" is "plan", "hoped" is "hope" and never "hop", "called" is "call".
      if (/([^aeiou])\1$/.test(stem)) add(stem.slice(0, -1))
      if (!DOUBLES.test(stem)) add(stem)
      add(stem + 'e')
    }
  }
  return found
}

function inflected(base: string): string[] {
  if (/[^aeiou]y$/.test(base)) {
    const stem = base.slice(0, -1)
    return [base, stem + 'ies', stem + 'ied', base + 'ing']
  }
  if (/e$/.test(base)) return [base, base + 's', base + 'd', base.replace(/([^eoy])e$/, '$1') + 'ing']
  const plural = /(s|x|z|ch|sh)$/.test(base) ? base + 'es' : base + 's'
  const doubled = base + base.at(-1)
  return [
    base, plural,
    ...(DOUBLES.test(base) ? [] : [base + 'ed', base + 'ing']),
    ...(ENDS_LIKE_IT.test(base) ? [doubled + 'ed', doubled + 'ing'] : []),
  ]
}
