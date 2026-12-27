import { useCallback, useMemo, useState } from 'react'
import { CalendarDays, CircleDashed, Folder, Tag as TagIcon } from 'lucide-react'
import type { FilterChoice, FilterKind } from '@/components/FilterMenu'
import { useManageTags } from '@/components/Tags/ManageTags'
import type { TranscriptSummary } from '@/contracts/db'
import { isProjectAvailable, type ProjectTree } from '@/core/projects/tree'
import {
  DATE_FILTERS, filterCounts, NO_FILTERS, STATUS_FILTERS, UNFILED, type FilterContext, type TranscriptFilterKind, type TranscriptFilters,
} from '@/core/transcripts/filter'
import { calendarDay } from '@/core/transcripts/meeting-date'
import { useClockText } from '@/lib/clock'
import { useProjectsData } from '@/lib/projects/ProjectsProvider'
import { useTags } from '@/lib/tags/TagsProvider'

/** Unfiled, then every project under the one it is in. */
function projectChoices(tree: ProjectTree): FilterChoice[] {
  const choices: FilterChoice[] = [{ value: UNFILED, label: 'Unfiled' }]
  const visit = (projects: ProjectTree['roots'], depth: number) => {
    for (const { id, name, deleting_at } of projects) {
      if (deleting_at) continue
      choices.push({ value: id, label: name, depth })
      visit(tree.childrenOf.get(id) ?? [], depth + 1)
    }
  }
  visit(tree.roots, 0)
  return choices
}

/**
 * What a list of transcripts can be filtered by, and what is chosen. A tag or
 * a project that is deleted drops out of the choice.
 */
export function useTranscriptFilters({ transcripts, byProject, returnFocus }: {
  transcripts: readonly TranscriptSummary[]
  /** Whether the list holds more than one project's. */
  byProject: boolean
  /** Where focus goes after Manage tags. A stable function. */
  returnFocus: () => HTMLElement | null
}) {
  const store = useTags()
  const { tags, tag, tagsOf, loaded, error } = store
  const { tree } = useProjectsData()
  const manageTags = useManageTags()
  const today = useClockText(() => calendarDay(Date.now()), '')
  const [chosen, setChosen] = useState(NO_FILTERS)

  const selected = useMemo<TranscriptFilters>(() => ({
    ...chosen,
    tag: chosen.tag.filter((id) => tag(id)),
    project: chosen.project.filter((id) => id === UNFILED || isProjectAvailable(tree, id)),
  }), [chosen, tag, tree])
  const context = useMemo<FilterContext>(() => ({ tree, tagsOf, today }), [tree, tagsOf, today])

  const kinds = useMemo(() => {
    const counted = (kind: TranscriptFilterKind) => () => filterCounts(kind, transcripts, context)
    const all: FilterKind<TranscriptFilterKind>[] = [
      {
        kind: 'tag', label: 'Tag', icon: TagIcon, counts: counted('tag'),
        choices: tags.map(({ id, name, color }) => ({ value: id, label: name, color })),
        none: loaded ? 'No tags yet. Add them from a transcript’s menu.' : error ? 'Couldn’t load your tags.' : 'Loading tags…',
        manage: manageTags ? {
          label: 'Manage tags…',
          onSelect: () => manageTags({
            returnFocus,
            // The list goes on showing the same transcripts, under the tag they have now.
            onMerge: (from, into) => setChosen((current) => (
              current.tag.includes(from.id) && !current.tag.includes(into.id) ? { ...current, tag: [...current.tag, into.id] } : current)),
          }),
        } : undefined,
      },
      { kind: 'project', label: 'Project', icon: Folder, counts: counted('project'), choices: projectChoices(tree) },
      { kind: 'status', label: 'Status', icon: CircleDashed, counts: counted('status'), choices: STATUS_FILTERS },
      { kind: 'date', label: 'Date', icon: CalendarDays, counts: counted('date'), choices: DATE_FILTERS, single: true },
    ]
    return all.filter(({ kind }) => kind !== 'project' || byProject)
  }, [transcripts, context, tags, loaded, error, manageTags, returnFocus, tree, byProject])

  const change = useCallback((kind: TranscriptFilterKind, values: readonly string[]) =>
    setChosen((current) => ({ ...current, [kind]: values })), [])
  const clear = useCallback(() => setChosen(NO_FILTERS), [])
  return { kinds, selected, context, change, clear, active: kinds.some(({ kind }) => selected[kind].length > 0) }
}
