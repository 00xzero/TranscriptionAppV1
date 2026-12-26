import { describe, expect, test } from 'vitest'
import { endings, leavesTermsOut, searchTerms } from '@/core/search/query'

const shape = (typed: string) => searchTerms(typed).map((term) =>
  'word' in term ? term.word + (term.unfinished ? '…' : '') : 'phrase' in term ? `"${term.phrase}"` : `=${term.plain}`)

describe('searchTerms', () => {
  test.each([
    ['kestrel contract', ['kestrel', 'contract…'], 'the last word may be unfinished'],
    ['kestrel contract ', ['kestrel', 'contract'], 'a space finishes it'],
    ['  kestrel\u3000contract ', ['kestrel', 'contract'], 'spaces of any kind'],
    ['"sign off" today ', ['"sign off"', 'today'], 'quotes'],
    ['“sign off”', ['"sign off"'], 'curly ones, as phones and Macs type them'],
    ['"sign off', ['sign', 'off…'], 'a quote not closed yet'],
    ['"sign off"', ['"sign off"'], 'a closed one is finished'],
    ['Q3/Q4 sign-off 3.5 ', ['Q3/Q4', 'sign-off', '3.5'], 'punctuation inside a word is the database’s to split'],
    ['the budget for q3 ', ['budget', 'q3'], 'common words are left out'],
    ['"the budget"', ['"the budget"'], 'but not in quotes'],
    ['what is it ', ['what', 'is', 'it'], 'nor when there is nothing else'],
    ['a b kestrel ', ['kestrel'], 'single letters'],
    ['phase 2', ['phase', '2'], 'but a number counts, and is never the start of a longer one'],
    ['phase 20', ['phase', '20…'], 'one of more digits may be unfinished'],
    ['phase #2?', ['phase', '#2?'], 'punctuation around it changes nothing'],
    ['9', ['9'], 'a number alone'],
    ['budget Budget review "budget" budget', ['budget', 'review', '"budget"'], 'a word typed twice is asked for once'],
    ['kestrel – & ""', ['kestrel'], 'punctuation alone'],
    ['予算', ['=予算'], 'Japanese'],
    ['税 "来期の 予算" AIの議論', ['=税', '=来期の 予算', '=AIの議論'], 'one character of it is enough, in quotes or mixed'],
    ['', [], 'nothing'],
    ['  – ', [], 'nothing to look for'],
  ])('%j', (typed, expected) => expect(shape(typed)).toEqual(expected))

  test('never asks for more than the database takes', () => {
    expect(searchTerms(Array.from({ length: 30 }, (_, i) => `word${i}`).join(' '))).toHaveLength(12)
    const [word] = searchTerms('x'.repeat(5000))
    expect('word' in word && word.word).toHaveLength(200)
  })

  test('tells when terms are left out, counting a phrase as one and common words not at all', () => {
    const twelve = Array.from({ length: 11 }, (_, i) => `word${i}`).join(' ') + ' "sign it off"'
    expect(leavesTermsOut(`the ${twelve} and a word3`)).toBe(false)
    expect(leavesTermsOut(`${twelve} more`)).toBe(true)
  })
})

describe('endings', () => {
  // Whichever form is typed, the others are found.
  test.each([
    ['sign', 'signs', 'signed', 'signing'],
    ['decide', 'decides', 'decided', 'deciding'],
    ['plan', 'plans', 'planned', 'planning'],
    ['call', 'calls', 'called', 'calling'],
    ['study', 'studies', 'studied', 'studying'],
    ['approach', 'approaches', 'approached', 'approaching'],
    ['refer', 'refers', 'referred', 'referring'],
    ['fix', 'fixes', 'fixed', 'fixing'],
    ['agree', 'agrees', 'agreed', 'agreeing'],
  ])('%s, %s, %s, %s', (...family) => {
    for (const form of family) expect(endings(form), form).toEqual(expect.arrayContaining(family))
  })

  test.each([
    ['decided', 'decision'], ['hoping', 'hop'], ['planned', 'plane'], ['thing', 'th'], ['need', 'ne'], ['class', 'clas'],
  ])('%s does not lead to %s', (word, other) => expect(endings(word)).not.toContain(other))

  test('a number from 0 to 9 is found as a digit and as a word', () => {
    expect(endings('5')).toEqual(['5', 'five'])
    expect(endings('#5?')).toEqual(['5', 'five'])
    expect(endings('Five')).toEqual(expect.arrayContaining(['five', '5']))
    expect(endings('3.5')).toEqual(['3.5'])
    expect(endings('15')).toEqual(['15'])
  })

  test('words that are not plain English stay as they are, and none has more forms than the database takes', () => {
    expect(endings('2025')).toEqual(['2025'])
    expect(endings("Don't")).toEqual(["don't"])
    expect(endings('café')).toEqual(['café'])
    for (const word of ['processes', 'referred', 'buzzes', 'studies']) expect(endings(word).length).toBeLessThanOrEqual(40)
  })
})
