'use client'

import { memo, type ReactNode } from 'react'
import { Folder } from 'lucide-react'
import { countLabel } from '@/components/Projects/format'
import { ProjectActionsMenu } from '@/components/Projects/ProjectActionsMenu'
import { CompactLine, NothingHere, ROW_LINK, ROW_NAME, TableCell, TableRow } from '@/components/ui/table'
import type { Project } from '@/contracts/db'
import { GuardedLink as Link } from '@/lib/recording/guardedNavigation'
import { useDates } from '@/lib/settings/DateFormats'
import { cn } from '@/lib/utils'
import type { ProjectColumn, ProjectFit } from './fit'

/** A project in a table. Redraws only when one of its props is a new value. */
export const ProjectTableRow = memo(function ProjectTableRow({
  project, path, transcripts, projects, latestDay, fit, onRename, onDelete,
}: {
  project: Project
  /** The projects it is in, or nothing to say. */
  path: string
  /** These three count everything inside it, at any depth. */
  transcripts: number
  projects: number
  latestDay: string | null
  fit: ProjectFit
  onRename: (project: Project) => void
  onDelete: (project: Project) => void
}) {
  const dates = useDates()
  // Two projects may share a name, so the whole path tells them apart.
  const place = path ? `${path} / ${project.name}` : project.name
  // Beside the count and the date there is no room for it: then it has a line of its own.
  const inOwnLine = fit.shown.length === 0
  const pathText = path && <span className="truncate">{path}</span>
  const cells: Record<ProjectColumn, ReactNode> = {
    transcripts,
    projects: projects || null,
    latest: latestDay && dates.calendarDay(latestDay),
  }

  return (
    // Under the name the lines may be two or three, so the height can't be told before the row is drawn.
    <TableRow data-testid={`project-row-${project.id}`} className={inOwnLine ? '[--row-visibility:visible]' : undefined}>
      <TableCell className="relative flex items-center gap-2.5 self-stretch pl-3 md:pl-[18px]">
        <Folder className="h-4 w-4 shrink-0" aria-hidden="true" />
        <div className="min-w-0 py-1.5">
          <div className="flex min-w-0 items-center gap-2.5">
            {project.deleting_at ? (
              <>
                <span title={place} className={ROW_NAME}>{project.name}</span>
                <span className="shrink-0 text-xs">Deleting…</span>
              </>
            ) : (
              <Link href={`/projects/${project.id}`} title={place} className={cn(ROW_NAME, ROW_LINK, 'after:absolute after:inset-0')}>
                {project.name}
              </Link>
            )}
          </div>
          {inOwnLine && <CompactLine>{[pathText]}</CompactLine>}
          <CompactLine wrap={inOwnLine}>{[
            !inOwnLine && pathText,
            !fit.shown.includes('transcripts') && countLabel(transcripts, 'transcript', 'transcripts'),
            !fit.shown.includes('latest') && cells.latest,
          ]}</CompactLine>
        </div>
      </TableCell>
      {fit.shown.map((column) => (
        <TableCell key={column} className="truncate tabular-nums">{cells[column] ?? <NothingHere />}</TableCell>
      ))}
      <TableCell className="flex justify-end pl-0 pr-2 md:pl-0">
        <ProjectActionsMenu
          project={project}
          onRename={() => onRename(project)}
          onDelete={() => onDelete(project)}
        />
      </TableCell>
    </TableRow>
  )
})
