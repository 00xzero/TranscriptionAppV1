/** @vitest-environment node */
import { beforeEach, describe, expect, test, vi, type Mock } from 'vitest'

/** Deleting an account: the route that marks it, and the job that removes what it held. */

import { FakeAdmin } from '../helpers/fakeAdmin'

const mockAdmin: { db: FakeAdmin } = { db: new FakeAdmin() }
const send = vi.fn()
vi.mock('@/infra/supabase/admin', () => ({ createAdminClient: () => mockAdmin.db.asClient() }))
vi.mock('@/infra/supabase/server', () => ({ createClient: vi.fn() }))
vi.mock('@/infra/inngest/client', async (original) => ({
  ...(await original<typeof import('@/infra/inngest/client')>()), sendInngestEvent: (event: unknown) => send(event),
}))

import { getWorkOS, withAuth } from '@workos-inc/authkit-nextjs'
import { POST } from '@/app/api/account/delete/route'
import { deleteAccountFiles, deleteWorkosUser } from '@/lib/account/delete-account.server'
import { EXPECTED_USER_HEADER } from '@/lib/auth/account-boundary'
import { deleteAccounts } from '@/lib/inngest/functions'

const workos = getWorkOS().userManagement as unknown as Record<string, Mock>
const EMAIL = 'Ada@example.test'
const A = 'a0000000-0000-4000-8000-000000000001'
const B = 'b0000000-0000-4000-8000-000000000002'
const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3600_000).toISOString()
const people = () => mockAdmin.db.rows('app_users')
const person = (id: string) => people().find((row) => row.id === id)

beforeEach(() => {
  vi.resetAllMocks()
  mockAdmin.db = new FakeAdmin()
})

describe('POST /api/account/delete', () => {
  const ask = async (email: unknown = EMAIL, expected = A) => {
    const response = await POST(new Request('http://localhost/api/account/delete', {
      method: 'POST', headers: { [EXPECTED_USER_HEADER]: expected }, body: JSON.stringify({ email }),
    }))
    return { status: response.status, body: await response.json(), cookies: response.headers.getSetCookie() }
  }
  beforeEach(() => {
    ;(withAuth as unknown as Mock).mockResolvedValue({ user: { id: 'user_A', email: EMAIL }, sessionId: 's' })
    mockAdmin.db.tables.app_users = [
      { id: A, workos_user_id: 'user_A', deleting_at: null }, { id: B, workos_user_id: 'user_B', deleting_at: null },
    ]
  })

  test('marks only that account, starts the job, and touches no cookie', async () => {
    expect(await ask(' ada@EXAMPLE.test ')).toEqual({ status: 200, body: { deleted: true }, cookies: [] })
    expect(person(A)?.deleting_at).toEqual(expect.any(String))
    expect(person(B)?.deleting_at).toBeNull()
    expect(send).toHaveBeenCalledWith({ name: 'account/delete-requested', id: `account-delete:${A}`, data: { userId: A } })
  })

  test.each([
    ['another email', 'someone@example.test', A, 400],
    ['no email', undefined, A, 400],
    ['a page that belongs to another account', EMAIL, B, 409],
  ])('refuses %s', async (_name, email, expected, status) => {
    expect((await ask(email ?? null, expected)).status).toBe(status)
    expect(people().every((row) => row.deleting_at === null)).toBe(true)
    expect(send).not.toHaveBeenCalled()
  })

  test('answers 401 to nobody', async () => {
    ;(withAuth as unknown as Mock).mockResolvedValue({ user: null })
    expect((await ask()).status).toBe(401)
  })

  test('asked again, succeeds and keeps the first time', async () => {
    const first = hoursAgo(3)
    person(A)!.deleting_at = first
    expect((await ask()).status).toBe(200)
    expect(person(A)?.deleting_at).toBe(first)
  })

  test('is done even when the job could not be started: its hourly run finds the mark', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    send.mockRejectedValue(new Error('down'))
    expect((await ask()).status).toBe(200)
    expect(person(A)?.deleting_at).toEqual(expect.any(String))
    log.mockRestore()
  })

  test('does not say it is deleted when the mark could not be written', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockAdmin.db.failingUpdates.add('app_users')
    expect((await ask()).status).toBe(502)
    log.mockRestore()
  })
})

describe('the delete-accounts job', () => {
  /** What each account still has, as the database functions would answer. */
  let rows: Record<string, number>
  let files: Record<string, string[]>
  let stuck: Set<string>
  const calls: string[] = []

  beforeEach(() => {
    calls.length = 0
    rows = { [A]: 2, [B]: 0 }
    files = { [A]: [`${A}/t/Secret title.mp3`, `${A}/t/b.mp3`], [B]: [] }
    stuck = new Set()
    mockAdmin.db.tables.app_users = [
      { id: A, workos_user_id: 'user_A', deleting_at: hoursAgo(25) },
      { id: B, workos_user_id: 'user_B', deleting_at: hoursAgo(1) },
      { id: 'live', workos_user_id: 'user_live', deleting_at: null },
    ]
    workos.deleteUser = vi.fn(async (id: string) => void calls.push(`workos ${id}`))
    Object.assign(mockAdmin.db, {
      rpc: async (name: string, { p_user_id: id }: { p_user_id: string }) => {
        calls.push(`${name} ${id}`)
        if (name === 'delete_account_rows') return Number.isNaN(rows[id]) ? { data: null, error: { message: 'locked' } } : { data: rows[id]-- <= 0, error: null }
        return { data: [{ media_keys: files[id], waveform_keys: [], result_keys: [] }], error: null }
      },
      storage: {
        from: () => ({
          remove: async (keys: string[]) => {
            const gone = keys.filter((key) => !stuck.has(key))
            for (const id of Object.keys(files)) files[id] = files[id].filter((key) => !gone.includes(key))
            return { data: gone.map((name) => ({ name })), error: null }
          },
          info: async () => ({ data: {}, error: null }),
        }),
      },
    })
  })
  /** The job with every step run once. The test engine can't be used: it ends a run at a failed step, which this job goes on from. */
  const run = () => deleteAccounts['fn']({ step: { run: (_id: string, work: () => unknown) => work() } } as never)

  test('empties every marked account, and drops the row of one that has waited a day', async () => {
    await expect(run()).resolves.toEqual({ accounts: 2 })
    expect(calls.filter((call) => call.startsWith('workos'))).toEqual(['workos user_A', 'workos user_B'])
    expect(files[A]).toEqual([])
    expect(calls.filter((call) => call === `delete_account_rows ${A}`)).toHaveLength(3)
    expect(people().map((row) => row.id)).toEqual([B, 'live'])
    expect(calls.join()).not.toContain('live')
  })

  test('takes a person WorkOS no longer has for deleted', async () => {
    workos.deleteUser.mockRejectedValue(Object.assign(new Error('gone'), { status: 404 }))
    await run()
    expect(person(A)).toBeUndefined()
  })

  test('a WorkOS outage does not hold up the data, and keeps the row for the next run', async () => {
    workos.deleteUser.mockImplementation(async (id: string) => {
      if (id === 'user_A') throw Object.assign(new Error(`No answer for ${EMAIL}`), { status: 503 })
    })
    await expect(run()).rejects.toThrow('1 of 2')
    expect(files[A]).toEqual([])
    expect(person(A)).toBeDefined()
    await expect(deleteWorkosUser('user_A')).rejects.toThrow(/^WorkOS did not delete the user \(503\)$/)
    // The other account went through.
    expect(calls).toContain(`account_files_to_delete ${B}`)
  })

  test('rows that cannot be deleted keep the account\'s own row, and do not hold up the files', async () => {
    rows[A] = NaN
    await expect(run()).rejects.toThrow('1 of 2')
    expect(files[A]).toEqual([])
    expect(person(A)).toBeDefined()
  })

  test('a file that stays keeps the row, is not tried for ever, and is not named', async () => {
    stuck.add(`${A}/t/Secret title.mp3`)
    await expect(run()).rejects.toThrow('1 of 2')
    await expect(deleteAccountFiles(mockAdmin.db.asClient(), A)).rejects.toThrow(/^1 of an account's files could not be removed$/)
    expect(person(A)).toBeDefined()
    expect(files[A]).toEqual([`${A}/t/Secret title.mp3`])
  })
})
