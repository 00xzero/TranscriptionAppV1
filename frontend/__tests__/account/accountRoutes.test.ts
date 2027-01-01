/** @vitest-environment node */
import { beforeEach, describe, expect, test, vi, type Mock } from 'vitest'

const mockUser = vi.fn()
const renewMark = vi.fn()
vi.mock('@/infra/supabase/server', () => ({ createClient: async () => ({}) }))
vi.mock('@/lib/auth/current-user.server', () => ({ getCurrentUser: () => mockUser() }))
vi.mock('@/lib/auth/account-marker.server', () => ({ renewAccountMark: () => renewMark() }))

import { getWorkOS, refreshSession, withAuth } from '@workos-inc/authkit-nextjs'
import { GET as access } from '@/app/api/account/access/route'
import { POST as changeName } from '@/app/api/account/name/route'
import { POST as signOutOthers } from '@/app/api/account/sign-out-others/route'
import { EXPECTED_USER_HEADER } from '@/lib/auth/account-boundary'

const workos = getWorkOS().userManagement as unknown as Record<string, Mock>
const SECRET = 'someone@example.test'

interface Session { id: string; status: string; userAgent: string | null; createdAt: string }
let sessions: Session[]
const session = (id: string, createdAt: string, over: Partial<Session> = {}): Session =>
  ({ id, status: 'active', userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/143.0.0.0 Safari/537.36', createdAt, ...over })

async function ask(route: (request: Request) => Promise<Response>, { body, expected = 'us-1' }: { body?: unknown; expected?: string } = {}) {
  const reads = route === access
  const response = await route(new Request('http://localhost/api/account/x', {
    method: reads ? 'GET' : 'POST',
    headers: reads ? {} : { [EXPECTED_USER_HEADER]: expected },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  }))
  return { status: response.status, body: await response.json() }
}

beforeEach(() => {
  vi.clearAllMocks()
  mockUser.mockResolvedValue({ id: 'us-1', email: SECRET })
  ;(withAuth as unknown as Mock).mockResolvedValue({ user: { id: 'user_01' }, sessionId: 'here' })
  sessions = [session('old', '2026-09-01T08:00:00.000Z'), session('here', '2026-09-20T08:00:00.000Z'), session('new', '2026-10-01T08:00:00.000Z')]
  // As the SDK does it: with a limit, only the first page ever comes.
  workos.listSessions.mockImplementation(async (_user: string, options?: { limit?: number }) => ({
    autoPagination: async () => (options?.limit ? sessions.slice(0, options.limit) : [...sessions]),
  }))
  workos.getUserIdentities.mockResolvedValue([])
  workos.revokeSession.mockImplementation(async ({ sessionId }: { sessionId: string }) => {
    if (!sessions.some(({ id }) => id === sessionId)) throw Object.assign(new Error('gone'), { status: 404 })
    sessions = sessions.filter(({ id }) => id !== sessionId)
  })
  workos.updateUser.mockResolvedValue({})
})

describe.each([
  ['access', access], ['name', changeName], ['sign-out-others', signOutOthers],
])('/api/account/%s', (_name, route) => {
  test('answers 401 to nobody, and never asks WorkOS', async () => {
    mockUser.mockResolvedValue(null)
    expect((await ask(route, { body: route === changeName ? { name: 'Ada' } : undefined })).status).toBe(401)
    for (const call of ['listSessions', 'revokeSession', 'updateUser', 'getUserIdentities']) expect(workos[call]).not.toHaveBeenCalled()
  })

  test('calls a WorkOS outage an outage, and keeps its words out of the answer and the log', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const down = Object.assign(new Error(`No answer for ${SECRET}`), { status: 503 })
    workos.listSessions.mockRejectedValue(down)
    workos.updateUser.mockRejectedValue(down)
    const { status, body } = await ask(route, { body: route === changeName ? { name: 'Ada' } : undefined })
    expect(status).toBe(502)
    expect(JSON.stringify([body, log.mock.calls])).not.toContain(SECRET)
    log.mockRestore()
  })
})

test.each([['name', changeName], ['sign-out-others', signOutOthers]])(
  '%s refuses a page that belongs to another account', async (_name, route) => {
    const { status, body } = await ask(route, { body: { name: 'Ada' }, expected: 'us-2' })
    expect(status).toBe(409)
    expect(body.code).toBe('ACCOUNT_CHANGED')
    expect(workos.updateUser).not.toHaveBeenCalled()
    expect(workos.revokeSession).not.toHaveBeenCalled()
  })

describe('access', () => {
  test('lists this browser first, then the newest, without ended sessions or ids', async () => {
    sessions.push(session('ended', '2026-10-02T08:00:00.000Z', { status: 'revoked' }))
    workos.getUserIdentities.mockResolvedValue([{ provider: 'MicrosoftOAuth' }, { provider: 'GitHubOAuth' }])
    const { body } = await ask(access)
    expect(body.connected).toEqual(['microsoft'])
    expect(body.devices.map((device: { signedInAt: string; current: boolean }) => [device.signedInAt.slice(0, 10), device.current]))
      .toEqual([['2026-09-20', true], ['2026-10-01', false], ['2026-09-01', false]])
    expect(JSON.stringify(body)).not.toContain('here')
  })
})

describe('sign-out-others', () => {
  test('ends every session but this one, however many there are', async () => {
    sessions.push(...Array.from({ length: 130 }, (_, n) => session(`more-${n}`, '2026-08-01T08:00:00.000Z')))
    expect((await ask(signOutOthers)).status).toBe(200)
    expect(sessions.map(({ id }) => id)).toEqual(['here'])
  })

  test('counts one that had already ended as ended', async () => {
    workos.revokeSession.mockImplementation(async () => {
      sessions = sessions.filter(({ id }) => id === 'here')
      throw Object.assign(new Error('gone'), { status: 404 })
    })
    expect((await ask(signOutOthers)).status).toBe(200)
  })

  test('never says it is done while another is still signed in', async () => {
    workos.revokeSession.mockRejectedValue(new Error('down'))
    expect((await ask(signOutOthers)).status).toBe(502)
  })
})

describe('name', () => {
  test.each([
    ['  Ada   King Lovelace ', 'Ada King Lovelace', 'Ada', 'King Lovelace'],
    ['Cher', 'Cher', 'Cher', ''],
  ])('saves %j in two parts, and renews the session that holds a copy', async (name, saved, firstName, lastName) => {
    expect(await ask(changeName, { body: { name } })).toEqual({ status: 200, body: { name: saved } })
    expect(workos.updateUser).toHaveBeenCalledWith({ userId: 'user_01', firstName, lastName })
    expect(refreshSession).toHaveBeenCalledTimes(1)
    expect(renewMark).toHaveBeenCalledTimes(1)
  })

  test('is still saved when the session could not be renewed', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    ;(refreshSession as unknown as Mock).mockRejectedValueOnce(new Error('down'))
    expect((await ask(changeName, { body: { name: 'Ada' } })).status).toBe(200)
    warn.mockRestore()
  })

  test.each([[{ name: '   ' }], [{ name: 'x'.repeat(81) }], [{}], [undefined]])('refuses %j', async (body) => {
    expect((await ask(changeName, { body })).status).toBe(400)
    expect(workos.updateUser).not.toHaveBeenCalled()
  })
})
