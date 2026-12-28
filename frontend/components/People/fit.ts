import type { TableFit } from '@/components/SortedTable'
import type { AppearanceSortKey, PersonSortKey } from '@/core/people/directory'

export type PersonColumn = Exclude<PersonSortKey, 'name'>
export type AppearanceColumn = Exclude<AppearanceSortKey, 'title'>

const template = (widths: readonly number[]) => ['minmax(0, 1fr)', ...widths.map((width) => `${width}px`)].join(' ')

/** The columns of the People table. What has none is written under the name. `width` is the whole row's. */
export function fitPersonColumns(width: number): TableFit<PersonColumn> {
  const widths = { organisation: width > 900 ? 260 : 210, transcripts: 116, lastSeen: 126 }
  const shown: PersonColumn[] = width >= 700 ? ['organisation', 'transcripts', 'lastSeen']
    : width >= 520 ? ['transcripts', 'lastSeen']
    : width >= 390 ? ['lastSeen'] : []
  return { shown, template: template(shown.map((column) => widths[column])) }
}

const APPEARANCE_WIDTHS: Record<AppearanceColumn, number> = { project: 150, date: 112, speaking: 160 }
/** The button at the end of a row. */
const ACTION = 48

/** The columns of the transcripts someone appears in. What has none is written under the title. */
export function fitAppearanceColumns(width: number, has: { project: boolean; actions: boolean }): TableFit<AppearanceColumn> {
  const room: AppearanceColumn[] = width >= 640 ? ['project', 'date', 'speaking'] : width >= 440 ? ['date'] : []
  const shown = room.filter((column) => column !== 'project' || has.project)
  return { shown, template: template([...shown.map((column) => APPEARANCE_WIDTHS[column]), ...(has.actions ? [ACTION] : [])]) }
}
