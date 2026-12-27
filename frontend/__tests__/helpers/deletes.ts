import { setAccessTokenGetter } from '@/infra/workos/access-token'
import { deleteQueue } from '@/lib/transcripts/deleteQueue'

/** These are being deleted from this tab, and no answer comes. End it with `deleteQueue.close()`. */
export function holdDeletes(...ids: string[]) {
  setAccessTokenGetter(() => new Promise(() => {}))
  deleteQueue.add(ids.map((id) => ({ id, title: id })), 'user-a')
}
