/** @vitest-environment node */
import { beforeEach, expect, test, vi } from 'vitest'

import { InngestTestEngine } from '@inngest/test'
import { FakeAdmin } from './helpers/fakeAdmin'

const mockAdmin: { db: FakeAdmin } = { db: new FakeAdmin() }

vi.mock('@/infra/supabase/admin', () => ({ createAdminClient: () => mockAdmin.db.asClient() }))

import { expireFailedEvents } from '@/lib/inngest/functions'

const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString()
const run = () => new InngestTestEngine({ function: expireFailedEvents }).execute()

beforeEach(() => {
  mockAdmin.db = new FakeAdmin()
  mockAdmin.db.tables.failed_events.push(
    { id: 'old', failed_at: daysAgo(31), resolved_at: null },
    { id: 'old-resolved', failed_at: daysAgo(90), resolved_at: daysAgo(80) },
    { id: 'recent', failed_at: daysAgo(29), resolved_at: null },
  )
})

test('records older than 30 days go, resolved or not, and newer ones stay', async () => {
  await run()
  expect(mockAdmin.db.rows('failed_events').map((row) => row.id)).toEqual(['recent'])
})

test('a database error fails the run, so it is tried again', async () => {
  mockAdmin.db.failingUpdates.add('failed_events')
  const { error } = await run()
  expect(error).toMatchObject({ message: expect.stringContaining('write failed') })
  expect(mockAdmin.db.rows('failed_events')).toHaveLength(3)
})
