/** @vitest-environment node */
import { beforeEach, describe, expect, test, vi } from 'vitest'

const getCurrentUserMock = vi.fn()
const rpcMock = vi.fn()
const storageFromMock = vi.fn()
/** Whether the transcript is still there, as the route asks before it refuses. */
const rowMock = vi.fn()
const trustedStorageFromMock = vi.fn()

vi.mock('@/lib/auth/current-user.server', () => ({
  getCurrentUser: () => getCurrentUserMock(),
}))

vi.mock('@/infra/supabase/server', () => ({
  createClient: async () => ({
    [Symbol.asyncDispose]: async () => {},
    rpc: rpcMock,
    storage: { from: storageFromMock },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: rowMock }) }) }),
  }),
}))

vi.mock('@/infra/supabase/admin', () => ({
  createAdminClient: () => ({ storage: { from: trustedStorageFromMock } }),
}))

import { ACCOUNT_CHANGED_CODE, ACCOUNT_CHANGED_MESSAGE, EXPECTED_USER_HEADER } from '@/lib/auth/account-boundary'
import { POST } from '@/app/api/transcripts/[id]/delete/route'

const TRANSCRIPT_ID = '33333333-3333-4333-8333-333333333333'
const MEDIA_KEY = `user-1/${TRANSCRIPT_ID}/audio.webm`
const WAVEFORM_KEY = `user-1/${TRANSCRIPT_ID}/waveform.json`

type RpcResult = { data: unknown; error: { code?: string; message?: string } | null }

function request(id = TRANSCRIPT_ID, expectedUserId: string | null = 'user-1') {
  return POST(new Request(`http://localhost/api/transcripts/${id}/delete`, { method: 'POST', headers: expectedUserId === null ? {} : { [EXPECTED_USER_HEADER]: expectedUserId } }), {
    params: Promise.resolve({ id }),
  })
}

function inventory(media: string[] = [MEDIA_KEY], waveforms: string[] = [WAVEFORM_KEY]): RpcResult {
  return { data: [{ media_keys: media, waveform_keys: waveforms }], error: null }
}

describe('transcript delete route', () => {
  let callOrder: string[]
  let inventoryResults: RpcResult[]
  let deleteResults: RpcResult[]

  beforeEach(() => {
    vi.clearAllMocks()
    callOrder = []
    inventoryResults = []
    deleteResults = []
    getCurrentUserMock.mockResolvedValue({ id: 'user-1', email: '' })
    rowMock.mockResolvedValue({ data: { id: TRANSCRIPT_ID }, error: null })
    rpcMock.mockImplementation(async (name: string) => {
      callOrder.push(name)
      if (name === 'transcript_delete_inventory') {
        return inventoryResults.shift() ?? inventory([], [])
      }
      if (name === 'delete_transcript') {
        return deleteResults.shift() ?? { data: null, error: null }
      }
      throw new Error(`unexpected rpc ${name}`)
    })
    storageFromMock.mockImplementation((bucket: string) => ({
      remove: vi.fn(async (keys: string[]) => {
        callOrder.push(`storage:${bucket}`)
        return { data: keys.map((name) => ({ name })), error: null }
      }),
      info: vi.fn(),
    }))
    trustedStorageFromMock.mockImplementation(() => ({
      info: vi.fn(async () => ({ data: null, error: { code: 'NoSuchKey' } })),
    }))
  })

  test('requires authentication before touching anything', async () => {
    getCurrentUserMock.mockResolvedValue(null)

    const response = await request()

    expect(response.status).toBe(401)
    expect(rpcMock).not.toHaveBeenCalled()
  })

  test('refuses a different owner before deletion', async () => {
    const response = await request(TRANSCRIPT_ID, 'other-user')
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ error: ACCOUNT_CHANGED_MESSAGE, code: ACCOUNT_CHANGED_CODE })
    expect(rpcMock).not.toHaveBeenCalled()
    expect(storageFromMock).not.toHaveBeenCalled()
  })

  test('rejects an invalid transcript id', async () => {
    const response = await request('not-a-uuid')

    expect(response.status).toBe(400)
    expect(rpcMock).not.toHaveBeenCalled()
  })

  test('sweeps the folder, deletes the row, then sweeps once more', async () => {
    inventoryResults = [inventory()]

    const response = await request()

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ deleted: true })
    expect(callOrder[0]).toBe('transcript_delete_inventory')
    expect(callOrder.slice(1, 3)).toEqual(
      expect.arrayContaining(['storage:media', 'storage:waveforms'])
    )
    expect(callOrder[3]).toBe('delete_transcript')
    expect(callOrder[4]).toBe('transcript_delete_inventory')
    expect(rpcMock).toHaveBeenCalledWith('delete_transcript', { p_id: TRANSCRIPT_ID })
  })

  test('never deletes the row while a file could not be removed', async () => {
    inventoryResults = [inventory()]
    storageFromMock.mockImplementation((bucket: string) => ({
      remove: vi.fn(async (keys: string[]) =>
        bucket === 'waveforms'
          ? { data: null, error: { message: 'storage unavailable' } }
          : { data: keys.map((name) => ({ name })), error: null }
      ),
      info: vi.fn(),
    }))

    const response = await request()

    expect(response.status).toBe(502)
    expect(rpcMock).not.toHaveBeenCalledWith('delete_transcript', expect.anything())
  })

  test('never deletes the row when the folder inventory cannot be read', async () => {
    inventoryResults = [{ data: null, error: { message: 'inventory unavailable' } }]

    const response = await request()

    expect(response.status).toBe(502)
    expect(rpcMock).not.toHaveBeenCalledWith('delete_transcript', expect.anything())
  })

  test.each([
    ['gone, when an earlier request had deleted it', { data: null, error: null }, 404, { error: 'Transcript not found', gone: true }],
    ['not confirmed, when that can’t be read either', { data: null, error: { code: '' } }, 502, { error: expect.stringContaining('couldn’t confirm'), unconfirmed: true }],
  ])('one whose folder can’t be read is said to be %s', async (_what, row, status, answer) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    inventoryResults = [{ data: null, error: { message: 'inventory unavailable' } }]
    rowMock.mockResolvedValue(row)

    const response = await request()

    expect(response.status).toBe(status)
    expect(await response.json()).toEqual(answer)
  })

  test('sweeps again when a file appeared before the delete (TR002)', async () => {
    const lateKey = `user-1/${TRANSCRIPT_ID}/late.webm`
    inventoryResults = [inventory(), inventory([lateKey], [])]
    deleteResults = [{ data: null, error: { code: 'TR002' } }]

    const response = await request()

    expect(response.status).toBe(200)
    expect(rpcMock.mock.calls.filter(([name]) => name === 'delete_transcript')).toHaveLength(2)
  })

  test('gives up with a retryable conflict after three refused attempts', async () => {
    deleteResults = Array.from({ length: 3 }, () => ({ data: null, error: { code: 'TR002' } }))

    const response = await request()

    expect(response.status).toBe(409)
    expect(rpcMock.mock.calls.filter(([name]) => name === 'delete_transcript')).toHaveLength(3)
  })

  test('reports an already-deleted transcript as gone after sweeping its folder', async () => {
    inventoryResults = [inventory()]
    deleteResults = [{ data: null, error: { code: 'TR001' } }]

    const response = await request()

    expect(response.status).toBe(404)
    expect(await response.json()).toMatchObject({ gone: true })
    expect(callOrder).toEqual(expect.arrayContaining(['storage:media', 'storage:waveforms']))
  })

  test('sweeps again before reporting gone, catching a file that landed after the first sweep', async () => {
    const lateKey = `user-1/${TRANSCRIPT_ID}/late.webm`
    inventoryResults = [inventory([], []), inventory([lateKey], [])]
    deleteResults = [{ data: null, error: { code: 'TR001' } }]
    const mediaRemoves: string[][] = []
    storageFromMock.mockImplementation((bucket: string) => ({
      remove: vi.fn(async (keys: string[]) => {
        if (bucket === 'media') mediaRemoves.push(keys)
        return { data: keys.map((name) => ({ name })), error: null }
      }),
      info: vi.fn(),
    }))

    const response = await request()

    expect(response.status).toBe(404)
    expect(callOrder).toEqual([
      'transcript_delete_inventory',
      'delete_transcript',
      'transcript_delete_inventory',
    ])
    expect(mediaRemoves).toContainEqual([lateKey])
  })

  test('refuses while the transcript project is being deleted (PJ002)', async () => {
    deleteResults = [{ data: null, error: { code: 'PJ002' } }]

    const response = await request()

    expect(response.status).toBe(409)
    expect(await response.json()).not.toHaveProperty('gone')
  })

  test('maps an unexpected database error to 500', async () => {
    deleteResults = [{ data: null, error: { code: 'XX000' } }]

    const response = await request()

    expect(response.status).toBe(500)
    expect(await response.json()).not.toHaveProperty('unconfirmed')
  })

  test.each([
    ['a lost connection to the database', { code: '', message: 'TypeError: fetch failed' }],
    ['a gateway’s page in place of its answer', { message: '<html>502</html>' }],
  ])('%s is said to be unconfirmed, not failed', async (_what, error) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    deleteResults = [{ data: null, error }]

    const response = await request()

    expect(response.status).toBe(502)
    expect(await response.json()).toEqual({ error: expect.stringContaining('couldn’t confirm'), unconfirmed: true })
  })

  test('a failed post-delete sweep is logged and still reports success', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    inventoryResults = [inventory(), { data: null, error: { message: 'inventory unavailable' } }]

    const response = await request()

    expect(response.status).toBe(200)
    expect(consoleError).toHaveBeenCalledWith(
      `[transcripts] Post-delete sweep failed for ${TRANSCRIPT_ID}:`,
      expect.objectContaining({ message: 'inventory unavailable' })
    )
    consoleError.mockRestore()
  })
})
