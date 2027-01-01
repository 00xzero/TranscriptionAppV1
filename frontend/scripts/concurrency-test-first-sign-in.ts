/**
 * Someone who opens several tabs and signs in to all of them for the first
 * time gets one account. On a real local database, since only its unique key
 * decides who is first. Run by npm run test:db.
 *
 * LOCAL STACK ONLY. It makes throwaway accounts and deletes them again.
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { Pool } from 'pg'
import type { Database } from '@/infra/supabase/database.types'
import { provisionAppUser } from '@/lib/auth/provision-app-user.server'

const { SUPABASE_URL: url = '', SUPABASE_SERVICE_ROLE_KEY: key = '', SUPABASE_DB_URL: dbUrl = '' } = process.env
for (const address of [url, dbUrl]) {
  if (!['127.0.0.1', 'localhost'].includes(new URL(address).hostname)) {
    throw new Error('This test refuses to run against anything but the local stack')
  }
}

const PEOPLE = 10
const TABS = 8
const admin = createClient<Database>(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
const pg = new Pool({ connectionString: dbUrl })
const people = Array.from({ length: PEOPLE }, () => `user_race${randomUUID().replaceAll('-', '')}`)

async function main() {
  try {
    for (const person of people) {
      const signIns = await Promise.allSettled(Array.from({ length: TABS }, () => provisionAppUser(admin, person)))
      const ids = signIns.map((result) => {
        if (result.status === 'rejected') throw result.reason
        return result.value.id
      })
      assert.equal(new Set(ids).size, 1, 'the tabs were given different accounts')
      const { data, error } = await admin.from('app_users').select('id').eq('workos_user_id', person)
      if (error) throw error
      assert.deepEqual(data, [{ id: ids[0] }])
    }
    console.log(`${PEOPLE} people, ${TABS} tabs each: one account each`)
  } finally {
    await pg.query('DELETE FROM app_users WHERE workos_user_id = ANY($1)', [people])
    await pg.end()
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
