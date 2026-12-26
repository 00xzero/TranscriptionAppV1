import { describe, expect, test } from 'vitest'
import { markLine } from '@/core/search/marks'
import type { SearchMeaning } from '@/contracts/search'

const said = (...words: string[]): SearchMeaning => ({ word: words[0], found: true, words })
const marked = (line: string, ...meanings: SearchMeaning[]) => {
  const { spans, together } = markLine(line, meanings)
  return { spans: spans.map((s) => line.slice(s.start, s.end)), together: together && line.slice(together.start, together.end) }
}

describe('markLine', () => {
  test.each<[string, string, SearchMeaning[], string[], string | null]>([
    ['whole words, any case, every time', 'Sign it. A signal, then signed.', [said('sign', 'signed')], ['Sign', 'signed'], 'Sign'],
    ['half of a joined word', 'For Q3/Q4 only', [said('q3')], ['Q3'], 'Q3'],
    ['a joined word typed whole', 'Q3 and Q3/Q4 only', [said('q3/q4')], ['Q3/Q4'], 'Q3/Q4'],
    ['a decimal, not its parts', 'From 3.5 to 3', [said('3.5')], ['3.5'], '3.5'],
    ['an apostrophe', "I don't. Don", [said("don't")], ["don't"], "don't"],
    ['the start of a word', 'Two contracts', [{ word: 'contr', found: true, prefix: 'contr' }], ['contracts'], 'contracts'],
    ['words with only common ones between', 'And who signs it off?', [{ word: 'signs', found: true, words: ['signs'] }, { word: 'off', found: true, words: ['off'] }], ['signs', 'off'], 'signs it off'],
    ['a phrase only where it stands together', 'Off we sign, then sign-off', [{ phrase: 'sign off', found: true }], ['sign-off'], 'sign-off'],
    ['words side by side', 'The pricing review ran', [said('review'), said('pricing')], ['pricing', 'review'], 'pricing review'],
    ['words apart', 'The pricing team wrote the review', [said('review'), said('pricing')], ['pricing', 'review'], null],
    ['side by side later in the line', 'A review, then a pricing review', [said('review'), said('pricing')], ['review', 'pricing', 'review'], 'pricing review'],
    ['one word of two', 'The budget ran', [said('budget'), said('review')], ['budget'], null],
    ['punctuation, which asks for nothing', 'The budget ran', [said('budget'), { word: '–', found: true }], ['budget'], 'budget'],
    ['Japanese, beside a word', '来期の予算 budget', [{ plain: '予算', found: true }, said('budget')], ['予算', 'budget'], '予算 budget'],
    ['a number however it was written, never inside a word', 'Someone read section one, then 1 and 10', [said('section'), said('1', 'one')], ['section', 'one', '1'], 'section one'],
    ['nothing for a word not found', 'A kestrel', [{ word: 'kestral', found: false }], [], null],
  ])('%s', (_name, line, meanings, spans, together) => {
    expect(marked(line, ...meanings)).toEqual({ spans, together })
  })

  test('marks overlap as one, and stay in place after a letter that grows in lower case', () => {
    expect(marked('sign off now', said('sign'), { phrase: 'sign off', found: true }).spans).toEqual(['sign off'])
    expect(marked('İİ 予算', { plain: '予算', found: true }).spans).toEqual(['予算'])
    expect(marked('İ AI予算', { plain: 'ai予算', found: true }).spans).toEqual(['AI予算'])
    expect(marked('İ予算 İstanbul', { plain: 'i予算', found: true }, said('istanbul')).spans).toEqual(['İ予算', 'İstanbul'])
    expect(marked('ǅ予算', { plain: 'ǆ予算', found: true }).spans).toEqual(['ǅ予算'])
    expect(marked('İİ budget', said('budget')).spans).toEqual(['budget'])
  })
})
