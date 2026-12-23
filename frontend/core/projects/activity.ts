import type { Project, TranscriptSummary } from '@/contracts/db'
import {
  activeBranchIds,
  transcriptCountsByProject,
  type ProjectTree,
} from './tree'

type TranscriptActivity = Pick<TranscriptSummary, 'project_id' | 'updated_at'>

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
  const transcriptCounts = transcriptCountsByProject(transcripts)

  return tree.roots
    .filter((project) => !project.deleting_at)
    .map((project) => {
      const branch = activeBranchIds(tree, project.id)
      let lastActivityAt = project.updated_at
      let transcriptCount = 0

      for (const id of branch) {
        const node = tree.byId.get(id)
        if (node) lastActivityAt = newest(lastActivityAt, node.updated_at)

        transcriptCount += transcriptCounts.get(id) ?? 0
        const transcriptActivity = latestTranscriptActivity.get(id)
        if (transcriptActivity) lastActivityAt = newest(lastActivityAt, transcriptActivity)
      }

      return {
        project,
        lastActivityAt,
        transcriptCount,
        nestedProjectCount: Math.max(0, branch.length - 1),
      }
    })
    .sort(byActivityThenId)
    .slice(0, limit)
}
