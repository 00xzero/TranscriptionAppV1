import { toast } from '@/components/ui/toaster'
import { transcriptIdFromEditorPathname } from '@/lib/projects/routes'
import { deleteQueue } from './deleteQueue'

/** Whether an address opens a transcript that this tab is deleting, or has deleted. If so it says so. */
export function refuseOpening(href: string): boolean {
  const id = transcriptIdFromEditorPathname(href.split(/[?#]/)[0])
  if (!id) return false
  const { deleting, deleted } = deleteQueue.getState()
  const gone = deleted.has(id)
  if (!gone && !deleting.has(id)) return false
  toast({ title: gone ? 'That transcript has been deleted' : 'That transcript is being deleted' })
  return true
}
