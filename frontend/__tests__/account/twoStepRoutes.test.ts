/** @vitest-environment node */
import { beforeEach, describe, expect, test, vi, type Mock } from 'vitest'

import '../helpers/authEnv'
const mockUser = vi.fn()
vi.mock('@/infra/supabase/server', () => ({ createClient: async () => ({}) }))
vi.mock('@/lib/auth/current-user.server', () => ({ getCurrentUser: () => mockUser() }))

import { getWorkOS, withAuth } from '@workos-inc/authkit-nextjs'
import { GET as access } from '@/app/api/account/access/route'
import { POST as confirm } from '@/app/api/account/two-step/confirm/route'
import { POST as start } from '@/app/api/account/two-step/start/route'
import { POST as turnOff } from '@/app/api/account/two-step/turn-off/route'
import { EXPECTED_USER_HEADER } from '@/lib/auth/account-boundary'

const workos = getWorkOS() as unknown as Record<'userManagement' | 'multiFactorAuth', Record<string, Mock>>
const apps = workos.multiFactorAuth

/** WorkOS's side, as staging answered: only confirmed apps are listed, newest first, and one of several can come twice. */
interface App { id: string; owner: string; code: string; confirmed: number }
let held: App[]
let asked: string[]
let clock = 0
const failure = (status: number, code: string) => Object.assign(new Error(code), { status, code })

let n = 0
let me: string
const as = (workosUserId: string, userId: string, sessionId = 'session-1') => {
  mockUser.mockResolvedValue({ id: userId })
  ;(withAuth as unknown as Mock).mockResolvedValue({ user: { id: workosUserId, email: 'me@example.test' }, sessionId })
}
async function ask(route: (request: Request) => Promise<Response>, body: unknown = {}, expected = me) {
  const response = await route(new Request('http://localhost/api/account/two-step/x', {
    method: 'POST', headers: { [EXPECTED_USER_HEADER]: expected }, body: JSON.stringify(body),
  }))
  return { status: response.status, body: await response.json() }
}
const mine = () => held.filter(({ owner, confirmed }) => owner === 'user_01' && confirmed).map(({ id }) => id)
/** Starts a set-up; the app's code is `code-of` its place, as six digits. */
async function begin() {
  const { body } = await ask(start)
  return { setup: body.setup as string, app: held.at(-1)! }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.useRealTimers()
  me = `us-${++n}`
  held = []
  asked = []
  as('user_01', me)
  apps.listUserAuthFactors.mockImplementation(async ({ userId }: { userId: string }) => ({
    autoPagination: async () => {
      const listed = held.filter(({ owner, confirmed }) => owner === userId && confirmed).reverse()
      return (listed.length > 1 ? [...listed, listed[0]] : listed).map(({ id, confirmed }) => ({ id, updatedAt: new Date(confirmed) }))
    },
  }))
  apps.createUserAuthFactor.mockImplementation(async ({ userId }: { userId: string }) => {
    const app = { id: `app-${held.length + 1}`, owner: userId, code: String(100001 + held.length), confirmed: 0 }
    held.push(app)
    return { authenticationFactor: { id: app.id, totp: { qrCode: 'data:image/png;base64,QQ==', secret: 'ABCDEFGH', uri: 'otpauth://x' } } }
  })
  apps.challengeFactor.mockImplementation(async ({ authenticationFactorId: id }: { authenticationFactorId: string }) => {
    if (!held.some((app) => app.id === id)) throw failure(404, 'entity_not_found')
    asked.push(id)
    return { id: `ask-${id}` }
  })
  apps.verifyChallenge.mockImplementation(async ({ authenticationChallengeId, code }: { authenticationChallengeId: string; code: string }) => {
    const app = held.find(({ id }) => `ask-${id}` === authenticationChallengeId)!
    if (app.code !== code) return { valid: false }
    app.confirmed ||= ++clock
    return { valid: true }
  })
  apps.deleteFactor.mockImplementation(async (id: string) => {
    if (!held.some((app) => app.id === id)) throw failure(404, 'entity_not_found')
    held = held.filter((app) => app.id !== id)
  })
})

describe.each([['start', start], ['confirm', confirm], ['turn-off', turnOff]])('/api/account/two-step/%s', (_name, route) => {
  test('does nothing for nobody, or for a page that belongs to another account', async () => {
    expect((await ask(route, { setup: 'x', code: '123456' }, 'us-someone-else'))).toMatchObject({ status: 409, body: { code: 'ACCOUNT_CHANGED' } })
    mockUser.mockResolvedValue(null)
    expect((await ask(route, { setup: 'x', code: '123456' })).status).toBe(401)
    for (const call of Object.values(apps)) expect(call).not.toHaveBeenCalled()
  })

  test('stops someone guessing codes', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    for (let tries = 0; tries < 20; tries++) expect((await ask(turnOff, { code: '000000' })).status).not.toBe(429)
    vi.clearAllMocks()
    expect(await ask(route, { setup: 'x', code: '123456' })).toMatchObject({ status: 429, body: { code: 'TOO_MANY_TRIES' } })
    for (const call of Object.values(apps)) expect(call).not.toHaveBeenCalled()
    vi.setSystemTime(Date.now() + 10 * 60_000 + 1)
    expect((await ask(route, { setup: 'x', code: '123456' })).status).not.toBe(429)
  })
})

test('an outage is called one, without WorkOS’s words', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  apps.listUserAuthFactors.mockRejectedValue(Object.assign(new Error('No answer for me@example.test'), { status: 503 }))
  const { status, body } = await ask(start)
  expect(status).toBe(502)
  expect(JSON.stringify([body, log.mock.calls])).not.toContain('me@example.test')
  log.mockRestore()
})

describe('turning it on', () => {
  test('takes the app’s first code, and nothing is on before it', async () => {
    const { body } = await ask(start)
    expect(body).toEqual({ setup: expect.any(String), qrCode: 'data:image/png;base64,QQ==', key: 'ABCDEFGH' })
    expect(apps.createUserAuthFactor).toHaveBeenCalledWith({ userId: 'user_01', type: 'totp', totpIssuer: 'Olivetti', totpUser: 'me@example.test' })
    expect(mine()).toEqual([])

    expect(await ask(confirm, { setup: body.setup, code: '100001' })).toEqual({ status: 200, body: { twoStep: true } })
    expect(mine()).toEqual(['app-1'])
  })

  test('a wrong code leaves it off, and the next try asks WorkOS afresh', async () => {
    const { setup } = await begin()
    for (let tries = 0; tries < 4; tries++) {
      expect(await ask(confirm, { setup, code: '000000' })).toMatchObject({ status: 400, body: { code: 'WRONG_CODE' } })
    }
    expect(asked).toHaveLength(4)
    expect(mine()).toEqual([])
    expect((await ask(confirm, { setup, code: '100001' })).status).toBe(200)
  })

  test('a lost answer can be asked for again, with any code', async () => {
    const { setup } = await begin()
    await ask(confirm, { setup, code: '100001' })
    expect(await ask(confirm, { setup, code: '999999' })).toEqual({ status: 200, body: { twoStep: true } })
    expect(mine()).toEqual(['app-1'])
  })

  test('someone else’s set-up, another session’s, a changed one and an old one are all refused', async () => {
    const { setup } = await begin()
    const refused = { status: 400, body: { code: 'SETUP_OVER' } }
    as('user_02', me)
    expect(await ask(confirm, { setup, code: '100001' })).toMatchObject(refused)
    as('user_01', me, 'session-2')
    expect(await ask(confirm, { setup, code: '100001' })).toMatchObject(refused)
    as('user_01', me)
    expect(await ask(confirm, { setup: `${setup.slice(0, -8)}AAAAAAAA`, code: '100001' })).toMatchObject(refused)
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 2 * 60 * 60 * 1000 })
    expect(await ask(confirm, { setup, code: '100001' })).toMatchObject(refused)
    expect(asked).toEqual([])
    expect(held[0].confirmed).toBe(0)
  })

  test.each(['authentication_challenge_expired', 'one_time_code_expired'])('asked again in the same moment (%s) is a code to try again', async (code) => {
    const { setup } = await begin()
    apps.verifyChallenge.mockRejectedValueOnce(failure(422, code))
    expect(await ask(confirm, { setup, code: '100001' })).toMatchObject({ status: 400, body: { code: 'WRONG_CODE' } })
  })

  test('is never said to be on when it was turned off in the same moment', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { setup } = await begin()
    const check = apps.verifyChallenge.getMockImplementation()!
    apps.verifyChallenge.mockImplementation(async (code) => {
      const answer = await check(code)
      held = []
      return answer
    })
    expect((await ask(confirm, { setup, code: '100001' })).status).toBe(502)
    log.mockRestore()
  })

  test('is refused while another app is on', async () => {
    const first = await begin()
    const second = await begin()
    await ask(confirm, { setup: first.setup, code: first.app.code })
    expect(await ask(confirm, { setup: second.setup, code: second.app.code })).toMatchObject({ status: 409, body: { code: 'ALREADY_ON' } })
    expect(await ask(start)).toMatchObject({ status: 409, body: { code: 'ALREADY_ON' } })
    expect(mine()).toEqual(['app-1'])
  })

  describe('two tabs finishing at once leave one app, and only its tab says it is on', () => {
    /** Each tab's code is answered when `gate` lets it. */
    async function finish(gate: (app: string) => Promise<void> | undefined) {
      const tabs = [await begin(), await begin()]
      const check = apps.verifyChallenge.getMockImplementation()!
      apps.verifyChallenge.mockImplementation(async (sent) => {
        await gate(sent.authenticationChallengeId.slice('ask-'.length))
        return check(sent)
      })
      return { tabs, send: (place: number) => ask(confirm, { setup: tabs[place].setup, code: tabs[place].app.code }) }
    }

    test('when neither is answered before both are sent', async () => {
      let sent = 0
      let both = () => {}
      const bothSent = new Promise<void>((resolve) => { both = resolve })
      const { tabs, send } = await finish(() => {
        if (++sent === 2) both()
        return bothSent
      })
      const answers = await Promise.all([send(0), send(1)])
      expect(answers.map(({ status }) => status).sort()).toEqual([200, 409])
      expect(mine()).toEqual([tabs[answers.findIndex(({ status }) => status === 200)].app.id])
    })

    test.each([0, 1])('when tab %i is done before the other is answered', async (first) => {
      const late = 1 - first
      let answer = () => {}
      const held = new Promise<void>((resolve) => { answer = resolve })
      const { tabs, send } = await finish((app) => (app === tabs[late].app.id ? held : undefined))
      const waiting = send(late)
      await vi.waitFor(() => expect(asked).toContain(tabs[late].app.id))
      expect((await send(first)).status).toBe(200)
      answer()
      expect(await waiting).toMatchObject({ status: 409, body: { code: 'ALREADY_ON' } })
      expect(mine()).toEqual([tabs[first].app.id])
    })
  })
})

describe('turning it off', () => {
  const on = (id: string, code: string): App => ({ id, owner: 'user_01', code, confirmed: ++clock })

  test('takes a current code', async () => {
    held = [on('app-1', '111111')]
    expect(await ask(turnOff, { code: '222222' })).toMatchObject({ status: 400, body: { code: 'WRONG_CODE' } })
    expect(await ask(turnOff, {})).toMatchObject({ status: 400, body: { code: 'WRONG_CODE' } })
    expect(mine()).toEqual(['app-1'])
    expect(await ask(turnOff, { code: '111111' })).toEqual({ status: 200, body: { twoStep: false } })
    expect(mine()).toEqual([])
  })

  test('is done already when nothing is on, so it can be asked again', async () => {
    expect(await ask(turnOff, { code: '111111' })).toEqual({ status: 200, body: { twoStep: false } })
  })

  test('removes every app, and the one they have only once the others are gone', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    held = [on('app-1', '111111'), on('app-2', '222222')]
    const remove = apps.deleteFactor.getMockImplementation()!
    apps.deleteFactor.mockRejectedValueOnce(failure(503, 'down'))
    expect((await ask(turnOff, { code: '111111' })).status).toBe(502)
    expect(mine()).toEqual(['app-1', 'app-2'])

    apps.deleteFactor.mockImplementation(remove)
    expect((await ask(turnOff, { code: '111111' })).status).toBe(200)
    expect(apps.deleteFactor.mock.calls.map(([id]) => id)).toEqual(['app-2', 'app-2', 'app-1'])
    expect(mine()).toEqual([])
    log.mockRestore()
  })

  test('is never said to be done while an app is still listed', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    held = [on('app-1', '111111')]
    apps.deleteFactor.mockResolvedValue(undefined)
    expect((await ask(turnOff, { code: '111111' })).status).toBe(502)
    log.mockRestore()
  })
})

test('Settings reads whether it is on', async () => {
  workos.userManagement.listSessions.mockResolvedValue({ autoPagination: async () => [] })
  workos.userManagement.getUserIdentities.mockResolvedValue([])
  const read = async () => (await (await access(new Request('http://localhost/api/account/access'))).json()).twoStep
  expect(await read()).toBe(false)
  held = [{ id: 'app-1', owner: 'user_01', code: '111111', confirmed: ++clock }]
  expect(await read()).toBe(true)
})
