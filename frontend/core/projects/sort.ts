import type { Project } from '@/contracts/db'
import { compareProjects, type BranchTotals } from './tree'

/** What a list of projects can be ordered by. All but the name count what is in its sub-projects too. */
export type ProjectSortKey = 'name' | 'transcripts' | 'projects' | 'latest'
export type ProjectSort = { id: ProjectSortKey; desc: boolean }

export const BY_NAME: ProjectSort = { id: 'name', desc: false }

/**
 * The projects in order. Equal ones go by name, and one with no transcripts has
 * no latest date, so it comes last by that in either direction.
 */
export function sortProjects(
  projects: readonly Project[],
  sort: ProjectSort,
  totals: ReadonlyMap<string, BranchTotals>
): Project[] {
  const direction = sort.desc ? -1 : 1
  return [...projects].sort((a, b) => {
    if (sort.id === 'name') return direction * compareProjects(a, b)
    if (sort.id === 'latest') {
      const [first, second] = [totals.get(a.id)?.latestDay ?? null, totals.get(b.id)?.latestDay ?? null]
      if (first === second) return compareProjects(a, b)
      if (first === null || second === null) return first === null ? 1 : -1
      return direction * (first < second ? -1 : 1)
    }
    const { id } = sort
    return direction * ((totals.get(a.id)?.[id] ?? 0) - (totals.get(b.id)?.[id] ?? 0)) || compareProjects(a, b)
  })
}
