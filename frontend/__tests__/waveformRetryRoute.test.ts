/** @vitest-environment node */
import { beforeEach, describe, expect, test, vi } from 'vitest'

/** Asking again, by hand, for a waveform that failed or never came. */

import { FakeAdmin, type Row } from './helpers/fakeAdmin'

const mockAdmin: { db: FakeAdmin } = { db: new FakeAdmin() }
const mockUser = vi.fn()
const mockSend = vi.fn()
vi.mock('@/infra/supabase/admin', () => ({ createAdminClient: () => mockAdmin.db.asClient() }))
vi.mock('@/infra/supabase/server', () => ({ createClient: async () => ({}) }))
vi.mock('@/lib/auth/current-user.server', () => ({ getCurrentUser: () => mockUser() }))
vi.mock('@/infra/inngest/client', () => ({ sendInngestEvent: (event: unknown) => mockSend(event) }))

import { NextRequest } from 'next/server'
import { EXPECTED_USER_HEADER } from '@/lib/auth/account-boundary'
import { POST } from '@/app/api/transcripts/[id]/waveform-retry/route'

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 60 * 60_000).toISOString()
const row = () => mockAdmin.db.rows('transcripts')[0]

function given(over: Partial<Row> = {}) {
  mockAdmin.db = new FakeAdmin()
  mockAdmin.db.tables.transcripts.push({
    id: 't', user_id: 'u', status: 'completed', source_object_key: 'u/t/a.m4a',
    waveform_status: 'error', waveform_retries: 0, updated_at: hoursAgo(0.1), ...over,
  })
}

async function post(expectedUser = 'u', query = '') {
  const response = await POST(
    new NextRequest('http://localhost/api/transcripts/t/waveform-retry' + query, { method: 'POST', headers: { [EXPECTED_USER_HEADER]: expectedUser } }),
    { params: Promise.resolve({ id: 't' }) },
  )
  return { status: response.status, body: await response.json() }
}

beforeEach(() => {
  mockUser.mockReset().mockResolvedValue({ id: 'u' })
  mockSend.mockReset().mockResolvedValue({ ids: [] })
})

test('asks only for a waveform, under an id of its own, even after the automatic retries ran out', async () => {
  given({ waveform_retries: 3 })
  expect(await post()).toEqual({ status: 200, body: { status: 'pending' } })
  expect(row()).toEqual(expect.objectContaining({ waveform_status: 'pending', waveform_retries: 4 }))
  expect(mockSend.mock.calls).toEqual([[{
    name: 'waveform/requested',
    id: 'waveform:t:u/t/a.m4a:retry:4',
    data: { transcriptId: 't', userId: 'u', sourceObjectKey: 'u/t/a.m4a', retry: 4 },
  }]])
})

test.each([[0, 'pending'], [2, 'pending'], [3, 'error'], [7, 'error']])(
  'opening a transcript with %i retries used answers %s', async (waveform_retries, status) => {
    given({ waveform_retries })
    expect(await post('u', '?on=open')).toEqual({ status: 200, body: { status } })
    expect(mockSend).toHaveBeenCalledTimes(status === 'pending' ? 1 : 0)
    expect(row().waveform_retries).toBe(status === 'pending' ? waveform_retries + 1 : waveform_retries)
  })

test('several clicks at once ask for one job', async () => {
  given()
  const answers = await Promise.all([post(), post(), post()])
  expect(answers.map(({ body }) => body.status)).toEqual(['pending', 'pending', 'pending'])
  expect(new Set(mockSend.mock.calls.map(([event]) => event.id))).toEqual(new Set(['waveform:t:u/t/a.m4a:retry:1']))
  expect(row().waveform_retries).toBe(1)
})

test.each([
  ['one never asked for', { waveform_status: 'skipped' }, 'pending', 1],
  ['one stuck for over an hour', { waveform_status: 'processing', updated_at: hoursAgo(1.1) }, 'pending', 1],
  ['one being made', { waveform_status: 'processing' }, 'processing', 0],
])('%s', async (_case, over, status, sent) => {
  given(over)
  expect(await post()).toEqual({ status: 200, body: { status } })
  expect(mockSend).toHaveBeenCalledTimes(sent)
})

test('one on its way is sent again under the id it had, on opening too, costing no retry', async () => {
  given({ waveform_status: 'pending', waveform_retries: 3 })
  await post()
  expect(await post('u', '?on=open')).toEqual({ status: 200, body: { status: 'pending' } })
  const sent = expect.objectContaining({ id: 'waveform:t:u/t/a.m4a:retry:3' })
  expect(mockSend.mock.calls).toEqual([[sent], [sent]])
  expect(row().waveform_retries).toBe(3)
})

describe('one that is ready', () => {
  const ready = (over: Partial<Row> = {}) => given({ waveform_status: 'ready', ...over })

  test.each(['', '?on=open'])('is made again when its file is gone, once however often asked (%s)', async (query) => {
    ready()
    const answers = await Promise.all([post('u', query), post('u', query), post('u', query)])
    expect(answers.map(({ body }) => body.status)).toEqual(['pending', 'pending', 'pending'])
    expect(new Set(mockSend.mock.calls.map(([event]) => event.id))).toEqual(new Set(['waveform:t:u/t/a.m4a:retry:1']))
    expect(row()).toEqual(expect.objectContaining({ waveform_status: 'pending', waveform_retries: 1 }))
  })

  const sound = JSON.stringify({ version: 1, duration_seconds: 60, points_per_second: 10, peaks: [0.1, 0.5] })
  const stored = (content: string) => {
    mockAdmin.db.files = ['u/t/waveform.json']
    mockAdmin.db.contents = { 'u/t/waveform.json': content }
  }

  test('is left alone while its file is sound', async () => {
    ready()
    stored(sound)
    expect(await post()).toEqual({ status: 200, body: { status: 'ready' } })
    expect(mockSend).not.toHaveBeenCalled()
    expect(row().waveform_retries).toBe(0)
  })

  test.each([
    ['empty', ''],
    ['cut short', sound.slice(0, 40)],
    ['not a waveform', '{"peaks":"none"}'],
  ])('is made again when its file is %s, once however often pressed', async (_case, content) => {
    ready()
    stored(content)
    const answers = await Promise.all([post(), post(), post()])
    expect(answers.map(({ body }) => body.status)).toEqual(['pending', 'pending', 'pending'])
    expect(new Set(mockSend.mock.calls.map(([event]) => event.id))).toEqual(new Set(['waveform:t:u/t/a.m4a:retry:1']))
    expect(row()).toEqual(expect.objectContaining({ waveform_status: 'pending', waveform_retries: 1 }))
  })

  test('with a damaged file is not made again on opening once the automatic retries ran out', async () => {
    ready({ waveform_retries: 3 })
    stored('{')
    expect((await post('u', '?on=open')).body).toEqual({ status: 'ready' })
    expect(mockSend).not.toHaveBeenCalled()
  })

  test('is left alone when Storage cannot hand the file over', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    ready()
    stored('{')
    mockAdmin.db.downloadError = { message: 'fetch failed' }
    expect((await post()).status).toBe(500)
    expect(mockSend).not.toHaveBeenCalled()
    expect(row()).toEqual(expect.objectContaining({ waveform_status: 'ready', waveform_retries: 0 }))
  })

  test('is not made again on opening once the automatic retries ran out, but is when pressed', async () => {
    ready({ waveform_retries: 3 })
    expect((await post('u', '?on=open')).body).toEqual({ status: 'ready' })
    expect(mockSend).not.toHaveBeenCalled()
    expect((await post()).body).toEqual({ status: 'pending' })
  })
})

test('one lost on its way gets a new id when pressed, but not on opening', async () => {
  given({ waveform_status: 'pending', updated_at: hoursAgo(5) })
  await post('u', '?on=open')
  expect(row().waveform_retries).toBe(0)
  await post()
  expect(mockSend).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'waveform:t:u/t/a.m4a:retry:1' }))
})

// Inngest may have taken it all the same: only the same id makes a resend safe.
test('a request whose send failed is sent again as the same one', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  given()
  mockSend.mockRejectedValueOnce(new Error('Inngest is down'))
  expect((await post()).status).toBe(500)
  expect(row()).toEqual(expect.objectContaining({ waveform_status: 'pending', waveform_retries: 1 }))

  expect((await post()).body).toEqual({ status: 'pending' })
  expect(mockSend).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'waveform:t:u/t/a.m4a:retry:1' }))
})

test.each([
  ['signed out', {}, null, 'u', 401],
  ['another account than the page', {}, { id: 'u' }, 'other', 409],
  ["someone else's transcript", { user_id: 'other' }, { id: 'u' }, 'u', 404],
  ['a transcript that is not finished', { status: 'error' }, { id: 'u' }, 'u', 409],
  ['a file outside its own folder', { source_object_key: 'other/t/a.m4a' }, { id: 'u' }, 'u', 409],
])('refuses %s, changing nothing', async (_case, over, user, expectedUser, status) => {
  given(over)
  mockUser.mockResolvedValue(user)
  expect((await post(expectedUser)).status).toBe(status)
  expect(mockSend).not.toHaveBeenCalled()
  expect(row()).toEqual(expect.objectContaining({ waveform_status: 'error', waveform_retries: 0 }))
})
