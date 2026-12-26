'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import type { PeopleDirectory } from '@/contracts/db'
import { filterKey, keepFilters, requestFilters, withFilter, withoutFilter, type SearchFilter } from '@/core/search/filters'
import { searchTerms } from '@/core/search/query'
import { calendarDay } from '@/core/transcripts/meeting-date'
import { useClockText } from '@/lib/clock'
import { usePeopleDirectory } from '@/lib/people/usePeopleData'
import { useProjectsData, useTranscriptsData } from '@/lib/projects/ProjectsProvider'
import { projectIdFromPathname } from '@/lib/projects/routes'
import { useTags } from '@/lib/tags/TagsProvider'
import { firstRow, idleSections, knownLines, lineKey, namedRows, openFurther, openThrough, resultSections, type Opened, type SearchRow } from './rows'
import { useSearchAnswer } from './useSearchAnswer'

const RECENT = 5
const NOBODY: PeopleDirectory = { people: [], organisations: [] }

/**
 * Everything search remembers between openings, and what it shows now. Rows
 * are chosen by key, not place, so the choice survives a list that changed.
 */
export function useSearch({ open, visit, returned }: { open: boolean; visit: number; returned: boolean }) {
  const directory = usePeopleDirectory()
  // Someone may have been named since search was last open.
  const { reload: reloadNames } = directory
  useEffect(() => { if (visit > 1) void reloadNames() }, [reloadNames, visit])
  const { tree, projectsLoading, projectError } = useProjectsData()
  const { transcripts } = useTranscriptsData()
  const tags = useTags()
  const pageProject = projectIdFromPathname(usePathname())
  const today = useClockText(() => calendarDay(Date.now()), '')

  const [typed, setTyped] = useState('')
  const [composing, setComposing] = useState(false)
  const [chosenFilters, setChosenFilters] = useState<SearchFilter[]>([])
  const [chosen, setChosen] = useState<string | null>(null)
  const [opened, setOpened] = useState<Opened>(new Map())
  const [recent, setRecent] = useState<readonly string[]>([])

  // A project's page searches that project, set once for each visit to the
  // page: taken off there, it stays off until the reader comes back.
  const [seenVisit, setSeenVisit] = useState(0)
  const [seededProject, setSeededProject] = useState<string | null>(null)
  if (seededProject && seededProject !== pageProject) setSeededProject(null)
  const project = pageProject && tree.byId.get(pageProject)
  // Come back to, the search is as it was left. The page may change only after search opens.
  if (open && returned && pageProject && seededProject !== pageProject) setSeededProject(pageProject)
  // Opened before the projects are in, it waits for them.
  if (open && !returned && seenVisit !== visit && (project || !pageProject || !projectsLoading)) {
    setSeenVisit(visit)
    if (project && !project.deleting_at && seededProject !== project.id) {
      setSeededProject(project.id)
      setChosenFilters(withFilter(chosenFilters, { kind: 'project', id: project.id }))
      setChosen(null)
    }
  }

  // What a filter names may have been deleted or merged since.
  const filters = useMemo(() => {
    const names = directory.data
    return keepFilters(chosenFilters, (filter) => {
      switch (filter.kind) {
        case 'project': return projectsLoading || !!projectError || tree.byId.has(filter.id)
        case 'tag': return !tags.loaded || !!tags.tag(filter.id)
        case 'person': return !names || names.people.some(({ id }) => id === filter.id)
        case 'organisation': return !names || names.organisations.some(({ id }) => id === filter.id)
        default: return true
      }
    })
  }, [chosenFilters, directory.data, projectError, projectsLoading, tags, tree])

  const request = useMemo(() => {
    const asked = {
      terms: searchTerms(typed),
      filters: requestFilters(filters, today),
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    }
    return asked.terms.length || Object.keys(asked.filters).length ? asked : null
  }, [filters, today, typed])

  const answer = useSearchAnswer({ request, typed: typed.trim(), open, visit, composing, chosen })
  const { results, phase, readLines, readMore } = answer

  const reached = results ? openThrough(opened, results, chosen) : opened
  if (reached !== opened) setOpened(reached)

  const targets = useMemo(() => ({ projects: [...tree.byId.values()], ...(directory.data ?? NOBODY) }), [directory.data, tree])
  const sections = useMemo(() => results
    ? resultSections(results, opened, targets)
    : idleSections(recent, transcripts), [opened, recent, results, targets, transcripts])
  const rows = useMemo(() => sections.flatMap((section) => section.rows), [sections])
  const current: SearchRow | undefined = rows.find(({ key }) => key === chosen) ?? firstRow(rows)
  /** The rows answer an earlier search: they are only for looking at. */
  const stale = phase !== 'ready' && phase !== 'idle'

  // What is chosen now, for what was asked for a while ago.
  const asked = JSON.stringify(request)
  const latest = useRef({ row: current?.key, asked })
  useEffect(() => { latest.current = { row: current?.key, asked } })

  const startOver = () => {
    setChosen(null)
    setOpened(new Map())
  }
  const changeFilters = (next: SearchFilter[]) => {
    setChosenFilters(next)
    startOver()
  }

  /** Never less than it was opened already. */
  const openTo = (transcriptId: string, count: number) =>
    setOpened((held) => new Map(held).set(transcriptId, Math.max(count, held.get(transcriptId) ?? 0)))

  /** Lists a few more of a transcript's matching lines, reading on once those read are all listed. */
  const showLines = async (transcriptId: string) => {
    const transcript = results?.answer.transcripts.find(({ id }) => id === transcriptId)
    if (!results || !transcript) return
    const from = opened.get(transcriptId)
    let further = openFurther(transcript, results.lines[transcriptId], from)
    if (further.short) {
      const next = await readLines(transcriptId)
      // Another search may have been asked for meanwhile.
      if (latest.current.asked !== asked) return
      if (next) further = openFurther(transcript, next.lines[transcriptId], from)
    }
    const { first } = further
    if (!first) return
    openTo(transcriptId, further.opened)
    // Carry on from the first line it added.
    setChosen((key) => (key === `more:${transcriptId}` ? lineKey(transcriptId, first.id) : key))
  }

  /** The next page of transcripts, carrying on from the first of them. */
  const showMore = async () => {
    const count = results?.answer.transcripts.length ?? 0
    const next = await readMore()
    const first = next?.answer.transcripts[count]
    if (!first) return
    const key = next.request.terms.length ? `group:${first.id}` : `transcript:${first.id}`
    setChosen((held) => (held === 'more-transcripts' ? key : held))
  }

  /** Chooses the matching line before or after this one, showing it in the list if it isn't there. */
  const stepLine = async (row: SearchRow & { kind: 'line' }, step: -1 | 1) => {
    if (!results) return
    const transcriptId = row.transcript.id
    let known = knownLines(results, row.transcript)
    const at = known.findIndex(({ id }) => id === row.line.id)
    if (at < 0) return
    if (at + step >= known.length && known.length < row.transcript.line_count) {
      const next = await readLines(transcriptId)
      // Something else may have been chosen meanwhile.
      if (!next || latest.current.row !== row.key || latest.current.asked !== asked) return
      known = next.lines[transcriptId] ?? known
    }
    const line = known[at + step]
    if (line) chooseLine(transcriptId, line.id, known)
  }

  const chooseLine = (transcriptId: string, lineId: string, read = results?.lines[transcriptId] ?? []) => {
    const listed = rows.some(({ key }) => key === lineKey(transcriptId, lineId))
    // As far as this line, no further.
    if (!listed) openTo(transcriptId, read.findIndex(({ id }) => id === lineId) + 1)
    setChosen(lineKey(transcriptId, lineId))
  }

  return {
    directory,
    typed,
    today,
    filters,
    /** The project of the page underneath, when it is the one being searched. */
    pageProject: pageProject ?? null,
    answer,
    /** Whether a project, person or organisation matches by name. No filter applies to those, so none is listed while there is one. */
    matchesName: () => !!results && namedRows(results, targets).length > 0,
    sections,
    rows,
    current,
    stale,
    setComposing,
    type: (text: string) => {
      setTyped(text)
      startOver()
    },
    addFilter: (filter: SearchFilter) => changeFilters(withFilter(chosenFilters, filter)),
    removeFilter: (key: string) => changeFilters(withoutFilter(chosenFilters, key)),
    toggleFilter: (filter: SearchFilter) => changeFilters(filters.some((held) => filterKey(held) === filterKey(filter))
      ? withoutFilter(chosenFilters, filterKey(filter))
      : withFilter(chosenFilters, filter)),
    /** One project, or all of them. Either is an answer to the page's own, which may still be loading. */
    chooseProject: (id: string | null) => {
      setSeenVisit(visit)
      setSeededProject(pageProject ?? null)
      // Chosen already: the place in the list stays.
      if (id ? chosenFilters.some((held) => filterKey(held) === `project:${id}`) : !chosenFilters.some(({ kind }) => kind === 'project')) return
      changeFilters(id ? withFilter(chosenFilters, { kind: 'project', id }) : chosenFilters.filter(({ kind }) => kind !== 'project'))
    },
    clearFilters: () => changeFilters([]),
    /** Starts over: the words and every filter, the page's own project too, which may still be loading. */
    clear: () => {
      setSeenVisit(visit)
      setSeededProject(pageProject ?? null)
      setTyped('')
      changeFilters([])
    },
    /** Turns a name that was searched for into the filter it stands for. */
    narrowTo: (filter: SearchFilter) => {
      setTyped('')
      changeFilters(withFilter(chosenFilters, filter))
    },
    choose: setChosen,
    move: (step: -1 | 1) => {
      const at = current ? rows.indexOf(current) : -1
      const next = rows[Math.max(0, Math.min(rows.length - 1, at + step))]
      if (next) setChosen(next.key)
    },
    showLines,
    showMore,
    stepLine,
    chooseLine,
    /** Keeps a search that led somewhere, newest first. */
    remember: () => {
      const text = typed.trim()
      if (searchTerms(text).length) setRecent((held) => [text, ...held.filter((other) => other !== text)].slice(0, RECENT))
    },
  }
}

export type Search = ReturnType<typeof useSearch>
