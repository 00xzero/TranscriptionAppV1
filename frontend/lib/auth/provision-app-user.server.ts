import 'server-only'

import type { DbClient } from '@/infra/supabase/types'

/**
 * Our UUID for a WorkOS user, creating its app_users row on first sign-in.
 *
 * Safe under concurrent sign-ins: the insert is ON CONFLICT DO NOTHING on the
 * unique workos_user_id, and the id is then read back, so every sign-in of
 * one identity resolves to the same row. Accounts are never linked by email:
 * an account made before WorkOS is linked by its id, by hand. No email is
 * kept: WorkOS owns it, and a copy here would go stale.
 *
 * `deleting`: the person deleted this account, and nobody may sign in to it.
 */
export async function provisionAppUser(
  admin: DbClient,
  workosUserId: string
): Promise<{ id: string; deleting: boolean }> {
  const { error: insertError } = await admin
    .from('app_users')
    .upsert(
      { workos_user_id: workosUserId },
      { onConflict: 'workos_user_id', ignoreDuplicates: true }
    )
  if (insertError) throw insertError

  const { data, error } = await admin
    .from('app_users')
    .select('id, deleting_at')
    .eq('workos_user_id', workosUserId)
    .single()
  if (error) throw error
  return { id: data.id, deleting: Boolean(data.deleting_at) }
}
