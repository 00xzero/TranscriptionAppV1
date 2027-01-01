import 'server-only'

import { getWorkOS } from '@workos-inc/authkit-nextjs'
import type { DbClient } from '@/infra/supabase/types'
import { inventoryKeys, removeTranscriptFiles } from '@/lib/transcripts/folder-cleanup'

/**
 * Deleting an account: app_users.deleting_at marks it, and everything else
 * follows from the mark (the delete-accounts job). Every step is safe to
 * repeat, and the account's row goes last, since it is the only record that
 * there is still something to remove.
 *
 * Nothing here logs or returns a file's name: it can hold an upload's title.
 */

/** No new batch after this, out of the 300 s an invocation may take: one can take 55 s. */
const START_BUDGET_MS = 200_000
/**
 * How long the row outlives the mark, to catch a file that lands late: the
 * address of a resumable upload works for up to 24 hours.
 */
const KEEP_ROW_MS = 24 * 3600_000

/** Our id for a WorkOS user, even once the account is marked and is nobody to `current_user_id()`. */
export async function findAccount(admin: DbClient, workosUserId: string): Promise<string | null> {
  const { data, error } = await admin.from('app_users').select('id').eq('workos_user_id', workosUserId).maybeSingle()
  if (error) throw error
  return data?.id ?? null
}

/** Locks the account everywhere. One already marked keeps its first time. */
export async function markAccountDeleted(admin: DbClient, userId: string): Promise<void> {
  const { error } = await admin
    .from('app_users')
    .update({ deleting_at: new Date().toISOString() })
    .eq('id', userId)
    .is('deleting_at', null)
  if (error) throw error
}

export async function deleteWorkosUser(workosUserId: string): Promise<void> {
  try {
    await getWorkOS().userManagement.deleteUser(workosUserId)
  } catch (error) {
    const { status, name } = (error ?? {}) as { status?: number; name?: string }
    if (status === 404) return
    // WorkOS's own message can hold the email address, and a failed step is kept.
    throw new Error(`WorkOS did not delete the user (${status ?? name ?? 'no answer'})`)
  }
}

/** Deletes what the account owns in the database. False when it ran out of time first. */
export async function deleteAccountRows(admin: DbClient, userId: string): Promise<boolean> {
  const started = Date.now()
  while (Date.now() - started <= START_BUDGET_MS) {
    const { data: done, error } = await admin.rpc('delete_account_rows', { p_user_id: userId })
    if (error) throw new Error(`Failed to delete an account's rows: ${error.message}`)
    if (done) return true
  }
  return false
}

/** Deletes the account's files. True once none is listed, false when it ran out of time first. */
export async function deleteAccountFiles(admin: DbClient, userId: string): Promise<boolean> {
  const started = Date.now()
  while (Date.now() - started <= START_BUDGET_MS) {
    const { data, error } = await admin.rpc('account_files_to_delete', { p_user_id: userId })
    if (error) throw new Error(`Failed to list an account's files: ${error.message}`)
    const keys = inventoryKeys(data)
    if (Object.values(keys).every((names) => names.length === 0)) return true
    const { failed } = await removeTranscriptFiles(admin, admin, userId, keys)
    // The next listing would only name them again.
    if (failed.length > 0) throw new Error(`${failed.length} of an account's files could not be removed`)
  }
  return false
}

/** Removes the account's row, once it has waited long enough for late files. */
export async function deleteAccountRow(admin: DbClient, userId: string): Promise<void> {
  const { error } = await admin
    .from('app_users')
    .delete()
    .eq('id', userId)
    .lt('deleting_at', new Date(Date.now() - KEEP_ROW_MS).toISOString())
  if (error) throw new Error(`Failed to delete an account's row: ${error.message}`)
}
