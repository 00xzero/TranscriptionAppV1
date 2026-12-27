/** @vitest-environment node */
import { describe, expect, test } from 'vitest'

/**
 * ElevenLabs results → our words and segments. The fixtures are real ElevenLabs
 * answers (Scribe v3, 2026-12-27) to made-up speech, with their ids replaced:
 * two English speakers, Japanese, which comes a character at a time with no
 * spaces listed, and silence.
 */

import { readFileSync } from 'fs'
import { join } from 'path'
import { elevenlabsResultToWords } from '@/core/transcription/engines/elevenlabs-words'
import type { NormalizedWord } from '@/core/transcript/segment-builder'
import { buildRpcPayload } from '@/lib/transcription/segments-payload'

const fixture = (name: string) => readFileSync(join(__dirname, 'fixtures', 'elevenlabs', `${name}.json`), 'utf8')

/** The words written back out the way they say they join. */
const rejoin = (words: NormalizedWord[]) =>
  words.map((word, index) => (index === 0 || word.joinsPrevious ? '' : ' ') + word.punctuatedText).join('')

const word = (text: string, over: object = {}) => ({ text, type: 'word', start: 1, end: 1.5, speaker_id: 'speaker_0', logprob: 0, ...over })
const space = { text: ' ', type: 'spacing', start: 1.5, end: 1.6, speaker_id: 'speaker_0', logprob: 0 }
const read = (...words: object[]) => elevenlabsResultToWords(JSON.stringify({ text: 'Text.', words })).words

describe('elevenlabsResultToWords', () => {
  test.each(['two-speakers', 'japanese'])('%s: the words write back out to exactly the text ElevenLabs wrote', (name) => {
    expect(rejoin(elevenlabsResultToWords(fixture(name)).words)).toBe(JSON.parse(fixture(name)).text)
  })

  test('two speakers: fillers kept, times in milliseconds, speakers numbered', () => {
    const { words, model } = elevenlabsResultToWords(fixture('two-speakers'))
    expect(model).toBeNull()
    expect(words[1]).toEqual({
      text: 'morning', punctuatedText: 'morning.', startMs: 240, endMs: 600, confidence: 1,
      speaker: 0, speakerConfidence: null, paragraphIndex: null, sentenceEnd: true,
    })
    expect(words[2].punctuatedText).toBe('Um,')
    expect(new Set(words.map(({ speaker }) => speaker))).toEqual(new Set([0, 1]))
  })

  test('silence is an empty transcript, not a failure', () => {
    const silence = elevenlabsResultToWords(fixture('silence'))
    expect(silence.words).toEqual([])
    expect(buildRpcPayload(silence).segments).toEqual([expect.objectContaining({ text: '', words: [] })])
  })

  test('the confidence is ElevenLabs\' own probability', () => {
    expect(read(word('sure'), space, word('perhaps', { logprob: -0.66 })).map(({ confidence }) => confidence))
      .toEqual([1, expect.closeTo(0.517, 3)])
  })

  test('sounds are left out, and part the words around them', () => {
    const words = read(word('Well'), { ...space, text: '(laughter)', type: 'audio_event' }, word('yes'))
    expect(words.map(({ punctuatedText, joinsPrevious }) => [punctuatedText, joinsPrevious])).toEqual([['Well', undefined], ['yes', undefined]])
  })

  test('without speakers asked for, words have none', () => {
    expect(read(word('Hello', { speaker_id: undefined }))[0].speaker).toBeNull()
  })

  test('a word without a time is kept where the last one ended', () => {
    expect(read(word('One'), space, word('two', { start: null, end: null }))[1]).toMatchObject({ startMs: 1500, endMs: 1500 })
  })

  test('refuses what is not an ElevenLabs result', () => {
    expect(() => elevenlabsResultToWords('{"text":"Hello"}')).toThrow('Invalid ElevenLabs result structure')
  })
})
