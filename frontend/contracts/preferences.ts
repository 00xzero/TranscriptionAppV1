import { z } from 'zod'
import { KeyTermSchema, MAX_KEY_TERMS } from '@/contracts/api'

/** The speeds the player offers, and the ones a transcript can start at. */
export const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const
/** How far the J and L keys may move, in seconds. */
export const SKIP_SECONDS = [2, 5, 10, 15] as const

const oneOf = <const T extends readonly number[]>(values: T) =>
  z.number().refine((value): value is T[number] => values.includes(value))

/**
 * What a person chose in Settings. A value that can't be read falls back on its
 * own, so one bad value never loses the others.
 */
export const PreferencesSchema = z.object({
  textSize: z.enum(['small', 'normal', 'large', 'extra-large']).catch('normal'),
  textFont: z.enum(['sans', 'serif']).catch('sans'),
  textWidth: z.enum(['narrow', 'normal', 'wide']).catch('normal'),
  startingSpeed: oneOf(PLAYBACK_RATES).catch(1),
  skipSeconds: oneOf(SKIP_SECONDS).catch(2),
  followAudio: z.boolean().catch(true),
  /** Filled in whenever something is captured. */
  keyTerms: z.array(KeyTermSchema).max(MAX_KEY_TERMS).catch([]),
})

export type Preferences = z.infer<typeof PreferencesSchema>

export const DEFAULT_PREFERENCES: Preferences = PreferencesSchema.parse({})
