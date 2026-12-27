/** @vitest-environment node */
import { describe, expect, test } from 'vitest'

/**
 * Speechmatics results → our words and segments. The fixtures are real
 * Speechmatics answers (2026-12-27) to made-up speech, with their ids replaced:
 * two English speakers and Japanese from Enhanced, Japanese and mixed languages
 * from Melia, and silence.
 */

import { readFileSync } from 'fs'
import { join } from 'path'
import { speechmaticsResultToWords } from '@/core/transcription/engines/speechmatics-words'
import type { NormalizedWord } from '@/core/transcript/segment-builder'
import { buildRpcPayload } from '@/lib/transcription/segments-payload'

const fixture = (name: string) => speechmaticsResultToWords(readFileSync(join(__dirname, 'fixtures', 'speechmatics', `${name}.json`), 'utf8'))

/** The words written back out the way they say they join. */
const rejoin = (words: NormalizedWord[]) =>
  words.map((word, index) => (index === 0 || word.joinsPrevious ? '' : ' ') + word.punctuatedText).join('')

const word = (content: string, said: object = {}) => ({ type: 'word', start_time: 1, end_time: 1.5, alternatives: [{ content, speaker: 'S1', language: 'en', ...said }] })
const mark = (content: string, over: object = {}) => ({ type: 'punctuation', start_time: 1.5, end_time: 1.5, attaches_to: 'previous', alternatives: [{ content, speaker: 'S1' }], ...over })
const read = (results: object[], language_pack_info: object = { word_delimiter: ' ' }) => speechmaticsResultToWords(JSON.stringify({ metadata: { language_pack_info }, results })).words

describe('speechmaticsResultToWords', () => {
  test.each([
    ['two-speakers', /^Good morning\. Um, I wanted to ask about the damn metformin dosage for Mr\. Quintessa\. Good morning\. The dose/],
    // Melia says for each word's own language what goes between words.
    ['japanese', /^おはようございます。今日は天気がいいですね。$/],
    ['melia-japanese', /^おはようございます。今日は天気がいいですね。$/],
    ['melia-mixed', /Quintessa\. Buenos días\. El paciente toma la medicina cada mañana\. Dobroe utro, сегодня хорошая pogoda\.$/],
  ])('%s: the words write back out to the text', (name, text) => {
    expect(rejoin(fixture(name).words)).toMatch(text)
  })

  test('two speakers: marks joined to their words, times in milliseconds, speakers numbered', () => {
    const { words, model } = fixture('two-speakers')
    expect(model).toBe('enhanced')
    expect(words[1]).toEqual({
      text: 'morning', punctuatedText: 'morning.', startMs: 280, endMs: 840, confidence: 1,
      speaker: 0, speakerConfidence: null, paragraphIndex: null, sentenceEnd: true,
    })
    expect(words[2]).toMatchObject({ text: 'um', punctuatedText: 'Um,', sentenceEnd: false })
    expect(new Set(words.map(({ speaker }) => speaker))).toEqual(new Set([0, 1]))
  })

  test('a full stop that ends no sentence, as after "Mr", ends none here', () => {
    expect(read([word('Mr'), mark('.', { is_eos: false }), word('Smith'), mark('.', { is_eos: true })]).map(({ sentenceEnd }) => sentenceEnd)).toEqual([false, true])
  })

  test('a closing quote after the full stop does not undo the end of the sentence', () => {
    const words = read([word('Yes'), mark('.', { is_eos: true }), mark('”', { is_eos: false }), word('Next')])
    expect(words.map(({ punctuatedText, sentenceEnd }) => [punctuatedText, sentenceEnd])).toEqual([['Yes.”', true], ['Next', false]])
  })

  test('silence is an empty transcript, not a failure', () => {
    const silence = fixture('silence')
    expect(silence.words).toEqual([])
    expect(buildRpcPayload(silence).segments).toEqual([expect.objectContaining({ text: '', words: [] })])
  })

  test('each mark is written on the side it belongs to', () => {
    const words = read([
      mark('¿', { attaches_to: 'next' }), word('well'), mark('-', { attaches_to: 'both' }), word('known'), mark('?'),
      mark('–', { attaches_to: 'none' }), word('yes'), mark('(', { attaches_to: 'next' }),
    ])
    expect(rejoin(words)).toBe('¿well-known? – yes(')
    expect(buildRpcPayload({ words, fallbackText: '', model: null }).segments.map(({ text }) => text).join(' ')).toBe('¿well-known? – yes(')
    expect(words.map(({ text }) => text)).toEqual(['well', 'known', 'yes'])
  })

  test('in mixed languages, only a language written without spaces has none', () => {
    const words = read([word('Hello'), word('今日', { language: 'ja' }), word('は', { language: 'ja' }), word('there')], {
      word_delimiter: ' ', per_language_word_delimiters: { en: ' ', ja: '' },
    })
    expect(rejoin(words)).toBe('Hello今日は there')
    expect(rejoin(read([word('甲'), mark('—', { attaches_to: 'none' }), word('乙')], { word_delimiter: '' }))).toBe('甲—乙')
  })

  test('a word it gives no speaker or confidence for has none', () => {
    const [{ speaker, confidence }] = read([word('Hello', { speaker: 'UU' })])
    expect([speaker, confidence]).toEqual([null, null])
  })

  test('refuses what is not its shape', () => {
    expect(() => speechmaticsResultToWords('{"results":[]}')).toThrow('Invalid Speechmatics result structure')
  })
})
