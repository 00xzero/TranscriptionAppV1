/** @vitest-environment node */
import { describe, expect, test } from 'vitest'

import { TRANSCRIPTION_ENGINES, TRANSCRIPTION_MODELS, TranscriptionOptionsSchema } from '@/contracts/transcription-options'
import {
  ENGINE_CAPABILITIES,
  ENGINE_CHOICES,
  engineChoice,
  engineLabel,
  engineLengthRefusal,
  engineOfChoice,
  fillerWordsAlwaysKept,
  fillerWordsApply,
  keyTermsApply,
  keyTermsUsed,
  languageForChoice,
  profanityMaskingApplies,
  storedDetectSpeakers,
  storedFillerWords,
  storedProfanityMasking,
} from '@/core/transcription/engines/capabilities'
import { getEngine } from '@/lib/transcription/engines.server'

describe('transcription engines', () => {
  test('every engine offered has an implementation and capabilities under its own name', () => {
    for (const id of TRANSCRIPTION_ENGINES) {
      expect(getEngine(id).id).toBe(id)
      expect(ENGINE_CAPABILITIES[id]).toBeDefined()
    }
  })

  test('refuses an engine that is not one of ours', () => {
    expect(() => getEngine('whisper')).toThrow('Unknown transcription engine: whisper')
    expect(() => getEngine(undefined)).toThrow('Unknown transcription engine: undefined')
  })

  test('Deepgram keeps filler words in English only', () => {
    expect(fillerWordsApply({ engine: 'deepgram', language: 'en' })).toBe(true)
    expect(fillerWordsApply({ engine: 'deepgram', language: 'es' })).toBe(false)
    expect(fillerWordsApply({ engine: 'deepgram', language: 'multi' })).toBe(false)
  })

  test('Soniox keeps no filler words and masks no profanity', () => {
    expect(fillerWordsApply({ engine: 'soniox', language: 'en' })).toBe(false)
    expect(fillerWordsAlwaysKept({ engine: 'soniox', language: 'en' })).toBe(false)
    expect(profanityMaskingApplies({ engine: 'soniox', language: 'en' })).toBe(false)
    expect(profanityMaskingApplies({ engine: 'deepgram', language: 'en' })).toBe(true)
    expect(profanityMaskingApplies({ engine: 'deepgram', language: 'ru' })).toBe(true)
  })

  test('AssemblyAI always keeps filler words, and masks profanity in every language but Russian', () => {
    for (const language of ['en', 'es', 'ja', 'ru', 'multi'] as const) {
      expect(fillerWordsAlwaysKept({ engine: 'assemblyai', language })).toBe(true)
      expect(fillerWordsApply({ engine: 'assemblyai', language })).toBe(false)
    }
    expect(profanityMaskingApplies({ engine: 'assemblyai', language: 'en' })).toBe(true)
    expect(profanityMaskingApplies({ engine: 'assemblyai', language: 'multi' })).toBe(true)
    expect(profanityMaskingApplies({ engine: 'assemblyai', language: 'ru' })).toBe(false)
  })

  test('a finished transcript names the model that really made it', () => {
    expect(engineLabel('assemblyai', 'universal-2')).toBe('AssemblyAI Universal-2')
    expect(engineLabel('assemblyai', 'universal-3-5-pro')).toBe('AssemblyAI Universal-3.5 Pro')
    // A model we have no name for, or none recorded yet, shows the label chosen from.
    expect(engineLabel('assemblyai', 'universal-4')).toBe('AssemblyAI STT-3.7')
    expect(engineLabel('assemblyai', null)).toBe('AssemblyAI STT-3.7')
    expect(engineLabel('deepgram', null)).toBe('Deepgram Nova-3')
    expect(engineLabel('deepgram', 'whisper-large')).toBe('Deepgram Whisper Large')
    // Made before v6: it keeps saying so.
    expect(engineLabel('soniox', 'stt-async-v5')).toBe('Soniox v5')
    expect(engineLabel('soniox', undefined)).toBe('Soniox v6')
    expect(engineLabel('deepgram', 'universal-2')).toBe('Deepgram Nova-3')
  })

  test('AssemblyAI takes up to ten hours', () => {
    expect(engineLengthRefusal({ engine: 'assemblyai' }, 10 * 3600)).toBeNull()
    expect(engineLengthRefusal({ engine: 'assemblyai' }, 10 * 3600 + 1)).toBe(
      'AssemblyAI STT-3.7 accepts audio up to 10 h; this file is 10 h 1 min. Upload it again and choose Deepgram Nova-3 or ElevenLabs Scribe v3.'
    )
  })

  test('records filler words and masking as the engine will really do them', () => {
    const base = { detect_speakers: true, keep_filler_words: true, mask_profanity: true } as const
    // Deepgram: a choice in English, off elsewhere.
    expect(storedFillerWords({ ...base, engine: 'deepgram', language: 'en' })).toBe(true)
    expect(storedFillerWords({ ...base, engine: 'deepgram', language: 'en', keep_filler_words: false })).toBe(false)
    expect(storedFillerWords({ ...base, engine: 'deepgram', language: 'es' })).toBe(false)
    expect(storedProfanityMasking({ ...base, engine: 'deepgram', language: 'es' })).toBe(true)
    // Soniox: neither, whatever the switches were left at.
    expect(storedFillerWords({ ...base, engine: 'soniox', language: 'en' })).toBe(false)
    expect(storedProfanityMasking({ ...base, engine: 'soniox', language: 'en' })).toBe(false)
    // AssemblyAI: fillers always, whatever the switch; masking except in Russian.
    expect(storedFillerWords({ ...base, engine: 'assemblyai', language: 'en', keep_filler_words: false })).toBe(true)
    expect(storedFillerWords({ ...base, engine: 'assemblyai', language: 'ru', keep_filler_words: false })).toBe(true)
    expect(storedProfanityMasking({ ...base, engine: 'assemblyai', language: 'en' })).toBe(true)
    expect(storedProfanityMasking({ ...base, engine: 'assemblyai', language: 'ru' })).toBe(false)
  })

  describe('the other models', () => {
    const base = { language: 'en', detect_speakers: true, keep_filler_words: true, mask_profanity: true } as const

    test('every engine and model is offered once, and stands for itself', () => {
      expect([...ENGINE_CHOICES].sort()).toEqual([...TRANSCRIPTION_ENGINES, ...TRANSCRIPTION_MODELS].sort())
      for (const choice of ENGINE_CHOICES) {
        expect(engineChoice(engineOfChoice(choice))).toBe(choice)
        // What a choice falls back to must be there to fall back to.
        expect(ENGINE_CAPABILITIES[choice].languages).toContain('en')
      }
    })

    test('a model is refused with another engine', () => {
      expect(TranscriptionOptionsSchema.safeParse({ ...base, engine: 'deepgram', model: 'whisper-large' }).success).toBe(true)
      expect(TranscriptionOptionsSchema.safeParse({ ...base, engine: 'soniox', model: 'whisper-large' }).success).toBe(false)
    })

    test('a language the model lacks becomes English', () => {
      expect(languageForChoice('nova-3-medical', 'multi')).toBe('multi')
      expect(languageForChoice('nova-3-medical', 'fr')).toBe('en')
      expect(languageForChoice('nova-3-pharma', 'multi')).toBe('en')
      expect(languageForChoice('whisper-large', 'ja')).toBe('ja')
      expect(languageForChoice('whisper-large', 'multi')).toBe('en')
      expect(languageForChoice('universal-2', 'ja')).toBe('en')
    })

    test('Whisper records speakers, filler words and masking off, and takes no key terms', () => {
      const whisper = { ...base, engine: 'deepgram', model: 'whisper-large' } as const
      expect(storedDetectSpeakers(whisper)).toBe(false)
      expect(storedFillerWords(whisper)).toBe(false)
      expect(storedProfanityMasking(whisper)).toBe(false)
      expect(keyTermsApply(whisper)).toBe(false)
      expect(storedDetectSpeakers({ ...base, engine: 'deepgram' })).toBe(true)
    })

    test('Universal-2 takes key terms and a filler words choice in English only', () => {
      const universal2 = { ...base, engine: 'assemblyai', model: 'universal-2' } as const
      expect(keyTermsApply(universal2)).toBe(true)
      expect(keyTermsApply({ ...universal2, language: 'es' })).toBe(false)
      expect(storedFillerWords(universal2)).toBe(true)
      expect(storedFillerWords({ ...universal2, keep_filler_words: false })).toBe(false)
      expect(storedFillerWords({ ...universal2, language: 'es' })).toBe(false)
    })

    // AssemblyAI refuses the whole request at 201 words, and counts them by spaces.
    test('Universal-2 is given only the first key terms that fit in 200 words', () => {
      const universal2 = { ...base, engine: 'assemblyai', model: 'universal-2' } as const
      const names = Array.from({ length: 100 }, (_, i) => `Client-${i} & Sons`)
      expect(keyTermsUsed(universal2, names)).toEqual(names.slice(0, 66))
      const pairs = names.map((name) => name.replace(' &', ''))
      expect(keyTermsUsed(universal2, pairs)).toEqual(pairs)
      expect(keyTermsUsed({ ...base, engine: 'assemblyai' }, names)).toEqual(names)
      expect(keyTermsUsed({ ...universal2, language: 'es' }, pairs)).toEqual([])
    })
  })

  describe('ElevenLabs', () => {
    const eleven = { engine: 'elevenlabs', language: 'en', detect_speakers: true, keep_filler_words: false, mask_profanity: true } as const

    // One it would refuse makes it refuse the whole request.
    test('is given only the key terms it takes', () => {
      const good = ["O'Brien & Sons (UK), 50%", 'one two three four five', 'x'.repeat(50), '日本語', '😀'.repeat(50), `${'x'.repeat(24)}     ${'y'.repeat(25)}`]
      const bad = ['one two three four five six', 'x'.repeat(51), '😀'.repeat(51), 'Smith [Ltd]', 'a<b', 'a>b', 'a{b', 'a}b', 'a\\b']
      expect(keyTermsUsed(eleven, [bad[0], ...good, ...bad])).toEqual(good)
      expect(keyTermsUsed({ ...eleven, engine: 'soniox' }, bad)).toEqual(bad)
    })

    test('leaves out fillers when asked, except in Japanese, and never masks', () => {
      expect(storedFillerWords(eleven)).toBe(false)
      expect(storedFillerWords({ ...eleven, keep_filler_words: true, language: 'multi' })).toBe(true)
      expect(storedFillerWords({ ...eleven, language: 'ja' })).toBe(true)
      expect(storedProfanityMasking(eleven)).toBe(false)
    })
  })

  test('Soniox refuses audio over five hours, with the length in words', () => {
    expect(engineLengthRefusal({ engine: 'soniox' }, 5 * 3600)).toBeNull()
    expect(engineLengthRefusal({ engine: 'soniox' }, 5 * 3600 + 1)).toBe(
      'Soniox v6 accepts audio up to 5 h; this file is 5 h 1 min. Upload it again and choose Deepgram Nova-3, AssemblyAI STT-3.7 or ElevenLabs Scribe v3.'
    )
    expect(engineLengthRefusal({ engine: 'soniox' }, 6 * 3600 + 12 * 60 + 30)).toContain('this file is 6 h 13 min')
    expect(engineLengthRefusal({ engine: 'deepgram' }, 24 * 3600)).toBeNull()
  })
})
