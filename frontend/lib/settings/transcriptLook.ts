import type { CSSProperties } from 'react'
import type { Preferences } from '@/contracts/preferences'

export type TranscriptLook = Pick<Preferences, 'textSize' | 'textFont' | 'textWidth'>

const SIZES: Record<Preferences['textSize'], string> = {
  small: '1rem',
  normal: '1.125rem',
  large: '1.25rem',
  'extra-large': '1.4375rem',
}

const FONTS: Record<Preferences['textFont'], string> = {
  sans: 'var(--font-sans)',
  serif: 'var(--font-serif)',
}

export const TRANSCRIPT_WIDTHS: Record<Preferences['textWidth'], string> = {
  narrow: 'max-w-3xl',
  normal: 'max-w-5xl',
  wide: 'max-w-7xl',
}

/**
 * Transcript text reads its size and font from these two properties, set on
 * whatever surrounds it. A change then restyles the text without drawing any
 * segment again.
 */
export const transcriptTextStyle = ({ textSize, textFont }: Pick<TranscriptLook, 'textSize' | 'textFont'>) =>
  ({ '--transcript-size': SIZES[textSize], '--transcript-font': FONTS[textFont] }) as CSSProperties

export const TRANSCRIPT_TEXT_CLASS =
  'font-[family-name:var(--transcript-font,var(--font-sans))] text-[length:var(--transcript-size,1.125rem)] leading-relaxed'
