import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_PREFERENCES } from '@/contracts/preferences'
import { defaultTranscriptionOptions } from '@/core/transcription/default-options'
import { hasUnsaved, preferencesKey, readPreferences, subscribeToPreferences, updatePreferences } from '@/lib/settings/preferences'

// The store keeps what a page couldn't save, so each test uses an account of its own.
let person = 0
let me = ''
const stored = () => JSON.parse(localStorage.getItem(preferencesKey(me)) ?? 'null')
/** Another tab's change, which this one only sees in storage. */
const otherTab = (change: object) => localStorage.setItem(preferencesKey(me), JSON.stringify({ ...stored(), ...change }))
const refuseWrites = () => vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full') })

describe('preferences', () => {
  beforeEach(() => {
    localStorage.clear()
    me = `person-${++person}`
  })
  afterEach(() => { vi.restoreAllMocks() })

  it('starts as the app has always behaved', () => {
    expect(readPreferences(me)).toEqual({
      textSize: 'normal', textFont: 'sans', textWidth: 'normal', startingSpeed: 1, skipSeconds: 2, followAudio: true, keyTerms: [],
      dateFormat: 'automatic', timeFormat: 'automatic', rememberLastOptions: true, defaultEngine: 'deepgram', defaultModel: null, defaultLanguage: 'en',
      defaultDetectSpeakers: true, defaultKeepFillerWords: true, defaultMaskProfanity: false, defaultProjectId: null,
      closedSubprojects: [],
      transcriptColumns: ['date', 'project', 'duration', 'tags', 'added'].map((id) => ({ id, shown: id !== 'added' })),
    })
  })

  it('keeps each account apart', () => {
    expect(updatePreferences(me, { keyTerms: ['Client name'] })).toBe(true)
    expect(readPreferences(me).keyTerms).toEqual(['Client name'])
    expect(readPreferences('someone-else').keyTerms).toEqual([])
  })

  it('loses only the value that cannot be read', () => {
    localStorage.setItem(preferencesKey(me), JSON.stringify({ textSize: 'huge', startingSpeed: 3, skipSeconds: 10, keyTerms: ['Acme'] }))
    expect(readPreferences(me)).toEqual({ ...DEFAULT_PREFERENCES, skipSeconds: 10, keyTerms: ['Acme'] })
    localStorage.setItem(preferencesKey(me), '{not json')
    expect(readPreferences(me)).toEqual(DEFAULT_PREFERENCES)
  })

  it('takes a choice of columns only whole: each one once', () => {
    const { transcriptColumns } = DEFAULT_PREFERENCES
    const turned = [...transcriptColumns].reverse()
    updatePreferences(me, { transcriptColumns: turned })
    expect(readPreferences(me).transcriptColumns).toEqual(turned)
    for (const broken of [turned.slice(1), [...turned.slice(1), turned[1]], [...turned.slice(1), { id: 'speakers', shown: true }], 'date']) {
      otherTab({ transcriptColumns: broken })
      expect(readPreferences(me).transcriptColumns).toEqual(transcriptColumns)
    }
  })

  it('gives the same object until something changes', () => {
    updatePreferences(me, { skipSeconds: 5 })
    const before = readPreferences(me)
    expect(readPreferences(me)).toBe(before)
    updatePreferences(me, { skipSeconds: 10 })
    expect(readPreferences(me)).not.toBe(before)
  })

  it('keeps what another tab changed when this one changes something else', () => {
    updatePreferences(me, { textSize: 'large' })
    otherTab({ keyTerms: ['Acme'] })
    updatePreferences(me, { skipSeconds: 5 })
    expect(stored()).toMatchObject({ textSize: 'large', keyTerms: ['Acme'], skipSeconds: 5 })
  })

  it('gives new transcripts a language their model can follow, whatever two tabs saved', () => {
    otherTab({ defaultModel: 'nova-3-pharma' })
    updatePreferences(me, { defaultLanguage: 'fr' })
    expect(stored()).toMatchObject({ defaultModel: 'nova-3-pharma', defaultLanguage: 'fr' })
    expect(defaultTranscriptionOptions(readPreferences(me))).toMatchObject({ model: 'nova-3-pharma', language: 'en' })
    otherTab({ defaultModel: 'whisper-large' })
    expect(defaultTranscriptionOptions(readPreferences(me))).toMatchObject({ model: 'whisper-large', language: 'fr' })
  })

  it('holds a refused change for this page, and never brings back what another tab removed since', () => {
    updatePreferences(me, { keyTerms: ['Client name'] })
    const refused = refuseWrites()
    expect(updatePreferences(me, { textFont: 'serif' })).toBe(false)
    expect(readPreferences(me)).toMatchObject({ textFont: 'serif', keyTerms: ['Client name'] })
    refused.mockRestore()

    otherTab({ keyTerms: [] })
    expect(readPreferences(me)).toMatchObject({ textFont: 'serif', keyTerms: [] })
    expect(updatePreferences(me, { startingSpeed: 1.5 })).toBe(true)
    expect(stored()).toMatchObject({ textFont: 'serif', keyTerms: [], startingSpeed: 1.5 })
  })

  it('stores a refused list of key terms whole, once a write works', () => {
    updatePreferences(me, { keyTerms: ['Acme'] })
    const refused = refuseWrites()
    updatePreferences(me, { keyTerms: ['Acme', 'Priya'] })
    refused.mockRestore()
    otherTab({ textSize: 'large' })
    updatePreferences(me, { skipSeconds: 5 })
    expect(stored()).toMatchObject({ keyTerms: ['Acme', 'Priya'], textSize: 'large', skipSeconds: 5 })
  })

  it('drops a refused change once another tab stores a newer value for that setting', () => {
    updatePreferences(me, { keyTerms: ['Acme', 'Priya'] })
    const refused = refuseWrites()
    updatePreferences(me, { keyTerms: ['Acme', 'Priya', 'Chen'], textFont: 'serif' })
    refused.mockRestore()

    otherTab({ keyTerms: ['Acme'] })
    updatePreferences(me, { skipSeconds: 5 })
    expect(stored()).toMatchObject({ keyTerms: ['Acme'], textFont: 'serif', skipSeconds: 5 })
    expect(readPreferences(me).keyTerms).toEqual(['Acme'])
  })

  it('keeps the latest of two refused changes to one setting', () => {
    updatePreferences(me, { skipSeconds: 5 })
    const refused = refuseWrites()
    updatePreferences(me, { skipSeconds: 10 })
    updatePreferences(me, { skipSeconds: 15 })
    expect(readPreferences(me).skipSeconds).toBe(15)
    refused.mockRestore()
    updatePreferences(me, { textSize: 'large' })
    expect(stored()).toMatchObject({ skipSeconds: 15, textSize: 'large' })
  })

  it('does not take a read that failed for another tab\'s change', () => {
    updatePreferences(me, { keyTerms: ['Acme'] })
    const refused = refuseWrites()
    updatePreferences(me, { keyTerms: ['Acme', 'Priya'] })
    const unreadable = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') })
    expect(readPreferences(me).keyTerms).toEqual(['Acme', 'Priya'])
    unreadable.mockRestore()
    refused.mockRestore()
    expect(readPreferences(me).keyTerms).toEqual(['Acme', 'Priya'])
  })

  it('has nothing left unsaved once another tab has replaced all of it', () => {
    const refused = refuseWrites()
    updatePreferences(me, { skipSeconds: 5 })
    refused.mockRestore()
    expect(hasUnsaved(me)).toBe(true)

    otherTab({ skipSeconds: 10 })
    expect(hasUnsaved(me)).toBe(false)
    expect(readPreferences(me).skipSeconds).toBe(10)
  })

  it('works on the defaults when the browser blocks storage', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') })
    refuseWrites()
    expect(readPreferences(me)).toEqual(DEFAULT_PREFERENCES)
    expect(updatePreferences(me, { skipSeconds: 15 })).toBe(false)
    expect(readPreferences(me).skipSeconds).toBe(15)
  })

  it('tells the page about its own changes and other tabs\'', () => {
    const heard = vi.fn()
    const stop = subscribeToPreferences(heard)
    updatePreferences(me, { skipSeconds: 5 })
    expect(heard).toHaveBeenCalledTimes(1)
    window.dispatchEvent(new StorageEvent('storage', { key: preferencesKey(me) }))
    window.dispatchEvent(new StorageEvent('storage', { key: null }))
    window.dispatchEvent(new StorageEvent('storage', { key: 'app-theme' }))
    expect(heard).toHaveBeenCalledTimes(3)
    stop()
    updatePreferences(me, { skipSeconds: 10 })
    expect(heard).toHaveBeenCalledTimes(3)
  })
})
