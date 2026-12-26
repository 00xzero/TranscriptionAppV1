'use client'

import { useMemo } from 'react'
import type { DirectoryPerson } from '@/contracts/db'
import type { SearchAnswer, SearchSpeaker } from '@/contracts/search'
import type { SearchFilter } from '@/core/search/filters'
import { resolveSpeakerPresentation } from '@/core/speakers/labels'
import { meetingDay } from '@/core/transcripts/meeting-date'
import { formatDuration, transcriptProjectLabel } from '@/components/Projects/format'
import { useProjectsData, useTranscriptsData } from '@/lib/projects/ProjectsProvider'
import { buildSpeakerDisplay, type SpeakerDisplay } from '@/lib/speakers/display'
import { useDates } from '@/lib/settings/DateFormats'
import type { RowTranscript } from '@/lib/search/rows'

export type SpeakerOf = (speakerId: string | null | undefined) => SpeakerDisplay

export type SearchDetails = {
  /** "Halden / Board · Oct 13, 2026 · 38 mins" */
  about: (transcript: RowTranscript) => string
  /** Who said a line of this transcript, as the editor names them. */
  speakersIn: (transcriptId: string) => SpeakerOf
  /** The same for all of a transcript's voices read some other way, in the order they first speak. */
  nameVoices: (voices: readonly SearchSpeaker[]) => SpeakerOf
  /** Its voices, whoever spoke most first. Empty when the answer doesn't hold them. */
  voicesOf: (transcriptId: string) => readonly SearchSpeaker[]
  /** Whether a voice is one the filters ask for. Every one is without such a filter. */
  isAskedFor: (speaker: SearchSpeaker) => boolean
  /** Whether a person or an organisation is chosen. */
  bySpeaker: boolean
}

const NO_SPEAKERS: readonly SearchSpeaker[] = []

/** What the list and the preview say about a transcript, from the lists the app already has. */
export function useSearchDetails(
  answer: SearchAnswer | undefined,
  people: readonly DirectoryPerson[],
  filters: readonly SearchFilter[]
): SearchDetails {
  const { tree } = useProjectsData()
  const { transcripts } = useTranscriptsData()
  const dates = useDates()

  const about = useMemo(() => {
    const listed = new Map(transcripts.map((transcript) => [transcript.id, transcript]))
    return (transcript: RowTranscript) => {
      const known = listed.get(transcript.id)
      return [
        known && transcriptProjectLabel(tree, known.project_id)?.label,
        dates.calendarDay(meetingDay(transcript)),
        formatDuration(transcript.duration_seconds ?? known?.duration_seconds ?? null),
      ].filter(Boolean).join(' · ')
    }
  }, [dates, transcripts, tree])

  const speakers = useMemo(() => {
    const byTranscript = new Map<string, SearchSpeaker[]>()
    for (const speaker of answer?.speakers ?? []) {
      const voices = byTranscript.get(speaker.transcript_id)
      if (voices) voices.push(speaker)
      else byTranscript.set(speaker.transcript_id, [speaker])
    }
    // Worked out for a transcript the first time it is drawn.
    const displays = new Map<string, SpeakerOf>()
    // They come in the order they first speak, which is all the labels need from the lines.
    const nameVoices = (voices: readonly SearchSpeaker[]): SpeakerOf => buildSpeakerDisplay(
      voices, resolveSpeakerPresentation(voices, voices.map(({ id }) => ({ speaker_id: id })), people), people
    )
    return {
      nameVoices,
      speakersIn: (transcriptId: string): SpeakerOf => {
        const held = displays.get(transcriptId)
        if (held) return held
        const display = nameVoices(byTranscript.get(transcriptId) ?? NO_SPEAKERS)
        displays.set(transcriptId, display)
        return display
      },
      voicesOf: (transcriptId: string) =>
        [...(byTranscript.get(transcriptId) ?? NO_SPEAKERS)].sort((a, b) => b.talk_ms - a.talk_ms),
    }
  }, [answer?.speakers, people])

  const asked = useMemo(() => {
    const chosen = new Set(filters.flatMap((filter) => ('id' in filter ? [filter.id] : [])))
    const organisationOf = new Map(people.map((person) => [person.id, person.organisation_id]))
    const bySpeaker = filters.some(({ kind }) => kind === 'person' || kind === 'organisation')
    const unnamed = filters.some(({ kind }) => kind === 'unnamed')
    return {
      bySpeaker,
      isAskedFor: ({ person_id, custom_label }: SearchSpeaker) => !bySpeaker
        || (unnamed && !person_id && !custom_label)
        || (!!person_id && (chosen.has(person_id) || chosen.has(organisationOf.get(person_id) ?? ''))),
    }
  }, [filters, people])

  return useMemo(() => ({ about, ...speakers, ...asked }), [about, asked, speakers])
}
