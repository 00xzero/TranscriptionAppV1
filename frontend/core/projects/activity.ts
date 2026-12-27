import type { Project, TranscriptSummary } from '@/contracts/db'
import {
  activeBranchIds,
  branchTotals,
  type ProjectTree,
} from './tree'

type TranscriptActivity = Pick<TranscriptSummary, 'project_id' | 'meeting_date' | 'created_at' | 'updated_at'>

export type RecentProjectCardData = {
  project: Project
  /** The newest change anywhere in the project's branch, as the counts below cover it. */
  lastActivityAt: string
  transcriptCount: number
  nestedProjectCount: number
}

const newest = (a: string, b: string) => (Date.parse(b) > Date.parse(a) ? b : a)

function latestTranscriptActivityByProject(transcripts: TranscriptActivity[]): Map<string, string> {
  const latest = new Map<string, string>()
  for (const transcript of transcripts) {
    if (!transcript.project_id) continue
    const current = latest.get(transcript.project_id)
    latest.set(
      transcript.project_id,
      current ? newest(current, transcript.updated_at) : transcript.updated_at
    )
  }
  return latest
}

const byActivityThenId = (a: RecentProjectCardData, b: RecentProjectCardData) => {
  const byActivity = Date.parse(b.lastActivityAt) - Date.parse(a.lastActivityAt)
  return byActivity || a.project.id.localeCompare(b.project.id)
}

/**
 * Ranks ground-level projects by the newest activity anywhere in their active branch.
 *
 * Candidates come from `tree.roots` rather than a `parent_id === null` test so the
 * dashboard agrees with the Projects page about what counts as ground level: a project
 * whose parent is absent from the fetched set is a root in both views.
 */
export function selectRecentProjects({ tree, transcripts, limit }: {
  tree: ProjectTree
  transcripts: TranscriptActivity[]
  limit: number
}): RecentProjectCardData[] {
  if (limit <= 0) return []

  const latestTranscriptActivity = latestTranscriptActivityByProject(transcripts)
  const totals = branchTotals(tree, transcripts)

  return tree.roots
    .filter((project) => !project.deleting_at)
    .map((project) => {
      let lastActivityAt = project.updated_at

      for (const id of activeBranchIds(tree, project.id)) {
        const node = tree.byId.get(id)
        if (node) lastActivityAt = newest(lastActivityAt, node.updated_at)

        const transcriptActivity = latestTranscriptActivity.get(id)
        if (transcriptActivity) lastActivityAt = newest(lastActivityAt, transcriptActivity)
      }

      return {
        project,
        lastActivityAt,
        transcriptCount: totals.get(project.id)?.transcripts ?? 0,
        nestedProjectCount: totals.get(project.id)?.projects ?? 0,
      }
    })
    .sort(byActivityThenId)
    .slice(0, limit)
}
