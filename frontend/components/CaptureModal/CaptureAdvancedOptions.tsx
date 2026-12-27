import { useRef } from 'react'
import {
  TRANSCRIPTION_ENGINE_BRANDS,
  TRANSCRIPTION_LANGUAGE_LABELS,
  TranscriptionLanguageSchema,
  type TranscriptionOptions,
} from '@/contracts/transcription-options'
import { formatLabel, isFormat, statedFormat } from '@/core/media/formats'
import {
  ENGINE_CHOICES,
  canRecordWith,
  capabilitiesOf,
  choiceLabel,
  choiceName,
  engineChoice,
  engineOfChoice,
  fillerWordsAlwaysKept,
  fillerWordsApply,
  keyTermsApply,
  keyTermsUsed,
  profanityMaskingApplies,
  speakersApply,
  withChoice,
} from '@/core/transcription/engines/capabilities'
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'

const engineSelectId = 'capture-engine'
const languageSelectId = 'capture-language'
// Just past the content's 150ms opening animation.
const OPEN_SETTLE_MS = 170

interface CaptureAdvancedOptionsProps {
  options: TranscriptionOptions
  onOptionsChange: (options: TranscriptionOptions) => void
  /** Greys out the engines that take only uploads. */
  forRecording?: boolean
  /** Said under the engine. */
  engineHint?: string
  disabled: boolean
}

/** Why some engines can't be picked for a recording. */
export const UPLOADS_ONLY_HINT = "Speechmatics can't read what most browsers record, so it is for uploads only."

/** The closed row's one line: the engine, language and speakers, then anything else changed. */
export function summarizeTranscriptionOptions(options: TranscriptionOptions): string {
  const parts = [
    choiceLabel(engineChoice(options)),
    TRANSCRIPTION_LANGUAGE_LABELS[options.language],
    options.detect_speakers && speakersApply(options) ? 'speakers on' : 'speakers off',
  ]
  if (fillerWordsApply(options) && !options.keep_filler_words) parts.push('no um/uh')
  if (profanityMaskingApplies(options) && options.mask_profanity) parts.push('profanity masked')
  return parts.join(' · ')
}

/** The hint a switch shows when the chosen engine can't do what it does. */
function unavailableHint(options: TranscriptionOptions): string {
  return `Not available with ${choiceName(engineChoice(options))}`
}

/** What the filler words switch says under its label. */
function fillerWordsHint(options: TranscriptionOptions): string {
  const { fillerWordLanguages } = capabilitiesOf(options)
  if (fillerWordsAlwaysKept(options)) {
    const where = fillerWordLanguages.length > 0 ? ` in ${TRANSCRIPTION_LANGUAGE_LABELS[options.language]}` : ''
    return `Always kept${where} with ${choiceName(engineChoice(options))}`
  }
  // ElevenLabs tidies away more than the others when they aren't kept.
  if (fillerWordsApply(options)) return options.engine === 'elevenlabs' ? 'Keep "um", "uh" and false starts like "I, I mean"' : 'Keep "um" and "uh"'
  return fillerWordLanguages.length > 0 ? 'English only' : unavailableHint(options)
}

const DETECT_SPEAKERS_HINT = "Split the transcript by who's talking"

const OUR_LANGUAGES = 'English, Spanish, French, German, Portuguese, Italian, Dutch, Japanese, Hindi and Russian'

/** Mixed languages: which ones each engine follows. */
const MULTI_LANGUAGE_HINTS: Record<TranscriptionOptions['engine'], string> = {
  deepgram: `For audio that switches between ${OUR_LANGUAGES}.`,
  soniox: 'For audio that switches between languages. Each passage is transcribed in the language spoken.',
  assemblyai: `For audio that switches between ${OUR_LANGUAGES}.`,
  elevenlabs: 'For audio that switches between languages. Each passage is transcribed in the language spoken.',
  speechmatics: 'For audio that switches between languages. For just one, choose Speechmatics Enhanced.',
}

/** What the language says under it: what Mixed languages means, or why only a few can be picked. */
export function languageHint(options: TranscriptionOptions): string | undefined {
  if (options.language === 'multi') return MULTI_LANGUAGE_HINTS[options.engine]
  if (options.engine === 'speechmatics') return 'For audio that switches between languages, choose Speechmatics Melia 1.'
  const { languages } = capabilitiesOf(options)
  const name = choiceName(engineChoice(options))
  if (languages.length === 1) return `${name} works only in English.`
  if (languages.length === 2 && languages.includes('multi')) return `${name} works only in English or mixed languages.`
  return undefined
}

/** The languages that can be picked with these options. */
export const languagesOffered = (options: TranscriptionOptions) =>
  capabilitiesOf(options).languages.map((value) => ({ value, label: TRANSCRIPTION_LANGUAGE_LABELS[value] }))

/** The engines and models that can be picked. */
export const ENGINES_OFFERED = ENGINE_CHOICES.map((value) => ({ value, label: choiceLabel(value) }))

/** The options with this engine or model instead, in a language it can follow. */
export function withEngineChoice(options: TranscriptionOptions, value: string): TranscriptionOptions {
  const choice = ENGINE_CHOICES.find((offered) => offered === value)
  return choice ? withChoice(options, choice) : options
}

/** What to say of a picked file of a kind the engine can't read. Not refused here: media preparation converts most videos. */
export function fileFormatHint(options: TranscriptionOptions, file: { name: string; type: string } | null): string | undefined {
  const { acceptedFormats } = capabilitiesOf(options)
  const format = file && statedFormat(file)
  if (!acceptedFormats || !format || isFormat(format, acceptedFormats)) return undefined
  return `${TRANSCRIPTION_ENGINE_BRANDS[options.engine]} can't read ${formatLabel(format)}. We convert most videos and some sound files first, but a recording made in a browser needs another engine.`
}

/** How many key terms are named before the rest are only counted. */
const MAX_TERMS_NAMED = 5

/** What the key terms say instead of their usual line when these options can't use them all. */
export function keyTermsHint(options: TranscriptionOptions, keyTerms: readonly string[]): string | undefined {
  const { keyTermLanguages, maxKeyTermWords, keyTermRules } = capabilitiesOf(options)
  const name = choiceName(engineChoice(options))
  if (!keyTermsApply(options)) {
    return keyTermLanguages.length > 0
      ? `${name} uses key terms only in English, so these won't be used.`
      : `${name} can't use key terms, so these won't be used.`
  }
  const used = new Set(keyTermsUsed(options, keyTerms))
  const unused = keyTerms.filter((term) => !used.has(term))
  const left = unused.length
  if (left === 0) return undefined
  if (keyTermRules) {
    const named = unused.slice(0, MAX_TERMS_NAMED).map((term) => `"${term}"`)
    if (left > named.length) named.push(`${left - named.length} more`)
    const { maxWords, maxCharacters, maxWordCharacters, forbidden } = keyTermRules
    const takes = maxWordCharacters
      ? `words of up to ${maxWordCharacters} characters`
      : `terms of up to ${maxWords} words and ${maxCharacters} characters`
    return `${name} can't use ${new Intl.ListFormat('en-GB').format(named)}. It takes ${takes}${forbidden ? `, without ${[...forbidden].join(' ')}` : '.'}`
  }
  return `${name} takes ${maxKeyTermWords} words of key terms in all, so the last ${left === 1 ? 'one' : left} won't be used.`
}

/** How the switches an engine may not support stand for these options. */
export function engineSwitches(options: TranscriptionOptions) {
  const speakers = speakersApply(options)
  const fillers = fillerWordsApply(options)
  const profanity = profanityMaskingApplies(options)
  return {
    speakers: {
      hint: speakers ? DETECT_SPEAKERS_HINT : unavailableHint(options),
      available: speakers,
      checked: speakers && options.detect_speakers,
    },
    fillerWords: {
      hint: fillerWordsHint(options),
      available: fillers,
      checked: fillerWordsAlwaysKept(options) || (fillers && options.keep_filler_words),
    },
    profanity: {
      hint: profanity ? 'Swear words become ****' : unavailableHint(options),
      available: profanity,
      checked: profanity && options.mask_profanity,
    },
  }
}

function OptionSwitch({
  label,
  hint,
  checked,
  onCheckedChange,
  disabled,
}: {
  label: string
  hint: string
  checked: boolean
  onCheckedChange: (checked: boolean) => void
  disabled: boolean
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div>
        <p className="text-xs font-medium opacity-80">{label}</p>
        <p className="text-[11px] text-muted dark:text-foreground/40">{hint}</p>
      </div>
      <Switch
        checked={checked}
        onCheckedChange={onCheckedChange}
        disabled={disabled}
        aria-label={label}
        className="data-[state=checked]:bg-ember-red"
      />
    </div>
  )
}

// Closed whenever the dialog opens: the dialog's content mounts afresh each time.
export default function CaptureAdvancedOptions({ options, onOptionsChange, forRecording = false, engineHint, disabled }: CaptureAdvancedOptionsProps) {
  const set = (patch: Partial<TranscriptionOptions>) => onOptionsChange({ ...options, ...patch })
  const { speakers, fillerWords, profanity } = engineSwitches(options)
  const hint = languageHint(options)
  const itemRef = useRef<HTMLDivElement>(null)

  // The section sits at the foot of the dialog's scroll area, so once open it
  // is brought into view rather than left below the fold.
  const revealWhenOpened = (value: string) => {
    if (!value) return
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    window.setTimeout(() => {
      itemRef.current?.scrollIntoView({ block: 'nearest', behavior: reduced ? 'auto' : 'smooth' })
    }, reduced ? 0 : OPEN_SETTLE_MS)
  }

  return (
    <Accordion type="single" collapsible onValueChange={revealWhenOpened} className="border-t border-border">
      <AccordionItem ref={itemRef} value="advanced" className="border-b-0">
        <AccordionTrigger className="mt-2 min-w-0">
          <span className="text-[11px] font-mono uppercase tracking-wider text-muted dark:text-foreground/60">Advanced</span>
          <span className="ml-auto truncate text-[11px] text-muted dark:text-foreground/40">{summarizeTranscriptionOptions(options)}</span>
        </AccordionTrigger>
        <AccordionContent className="space-y-4 pt-2">
          <div className="space-y-1">
            <Label className="text-xs font-medium opacity-80" htmlFor={engineSelectId}>Engine</Label>
            <Select
              value={engineChoice(options)}
              onValueChange={(value) => onOptionsChange(withEngineChoice(options, value))}
              disabled={disabled}
            >
              <SelectTrigger id={engineSelectId} className="w-full bg-field/50 border-border rounded-sm px-3 py-2 text-sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ENGINES_OFFERED.map(({ value, label }) => (
                  <SelectItem key={value} value={value} disabled={forRecording && !canRecordWith(engineOfChoice(value))}>{label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            {engineHint && <p className="text-[11px] text-muted dark:text-foreground/40">{engineHint}</p>}
          </div>

          <div className="space-y-1">
            <Label className="text-xs font-medium opacity-80" htmlFor={languageSelectId}>Language</Label>
            <Select
              value={options.language}
              onValueChange={(value) => {
                const language = TranscriptionLanguageSchema.safeParse(value)
                if (language.success) set({ language: language.data })
              }}
              disabled={disabled}
            >
              <SelectTrigger id={languageSelectId} className="w-full bg-field/50 border-border rounded-sm px-3 py-2 text-sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {languagesOffered(options).map(({ value, label }) => (
                  <SelectItem key={value} value={value}>{label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            {hint && <p className="text-[11px] text-muted dark:text-foreground/40">{hint}</p>}
          </div>

          <OptionSwitch
            label="Detect speakers"
            hint={speakers.hint}
            checked={speakers.checked}
            onCheckedChange={(checked) => set({ detect_speakers: checked })}
            disabled={disabled || !speakers.available}
          />
          <OptionSwitch
            label="Keep filler words"
            hint={fillerWords.hint}
            checked={fillerWords.checked}
            onCheckedChange={(checked) => set({ keep_filler_words: checked })}
            disabled={disabled || !fillerWords.available}
          />
          <OptionSwitch
            label="Mask profanity"
            hint={profanity.hint}
            checked={profanity.checked}
            onCheckedChange={(checked) => set({ mask_profanity: checked })}
            disabled={disabled || !profanity.available}
          />
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  )
}
