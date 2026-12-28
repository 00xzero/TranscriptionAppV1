import type { ProjectSortKey } from '@/core/projects/sort'

/** The columns after the name, which is always there. */
export type ProjectColumn = Exclude<ProjectSortKey, 'name'>

/** How the columns share a width. */
export type ProjectFit = {
  /** The columns with room, in order. A row writes the transcripts and the date under the name instead. */
  shown: readonly ProjectColumn[]
  /** `grid-template-columns` for every row. */
  template: string
}

const WIDTHS: Record<ProjectColumn, number> = { transcripts: 116, projects: 126, latest: 126 }
const ACTIONS = 48

/** Names keep at least 200 pixels. `width` is the whole row's. */
export function fitProjectColumns(width: number): ProjectFit {
  const shown: ProjectColumn[] = width >= 620 ? ['transcripts', 'projects', 'latest'] : width >= 380 ? ['transcripts'] : []
  return {
    shown,
    template: ['minmax(0, 1fr)', ...shown.map((column) => `${WIDTHS[column]}px`), `${ACTIONS}px`].join(' '),
  }
}
