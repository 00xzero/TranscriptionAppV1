/** @vitest-environment node */
import { afterEach, beforeEach, describe, expect, type MockInstance, test, vi } from 'vitest'

const getCurrentUserMock = vi.fn()
const rpcMock = vi.fn()
const storageFromMock = vi.fn()
const createAdminClientMock = vi.fn()
const trustedStorageFromMock = vi.fn()

vi.mock('@/lib/auth/current-user.server', () => ({
  getCurrentUser: () => getCurrentUserMock(),
}))

vi.mock('@/infra/supabase/server', () => ({
  createClient: async () => ({
    [Symbol.asyncDispose]: async () => {},
    rpc: rpcMock,
    storage: { from: storageFromMock },
  }),
}))

vi.mock('@/infra/supabase/admin', () => ({
  createAdminClient: () => createAdminClientMock(),
}))

import { ACCOUNT_CHANGED_CODE, ACCOUNT_CHANGED_MESSAGE, EXPECTED_USER_HEADER } from '@/lib/auth/account-boundary'
import { POST } from '@/app/api/projects/[id]/delete/route'

const PROJECT_ID = '11111111-1111-4111-8111-111111111111'
const USER = 'user-1'
const LOST = { code: '', message: 'TypeError: fetch failed' }

type RpcResult = { data: unknown; error: { code?: string; message?: string } | null }
type Args = { p_ids?: string[]; p_transcript_ids?: string[] }

function request(id = PROJECT_ID, expectedUserId: string | null = USER) {
  return POST(new Request(`http://localhost/api/projects/${id}/delete`, { method: 'POST', headers: expectedUserId === null ? {} : { [EXPECTED_USER_HEADER]: expectedUserId } }), {
    params: Promise.resolve({ id }),
  })
}

const refused = (code: string): RpcResult => ({ data: null, error: { code } })
const transcript = (index: number) => `t-${String(index).padStart(3, '0')}`
const file = (index: number, name = 'audio.m4a') => `${USER}/${transcript(index)}/${name}`

describe('project delete route', () => {
  // What the database and Storage hold, changed as the real ones would be.
  let project: 'here' | 'marked' | 'gone'
  let transcripts: Set<string>
  let files: Record<string, Set<string>>
  let now: number
  let calls: string[]
  // Runs around a database call, e.g. to land a file before it or lose its answer.
  // A result from `before` is a refusal: the call then changes nothing.
  let before: (name: string, args: Args) => RpcResult | void
  let after: (name: string, args: Args, result: RpcResult) => RpcResult
  let consoleError: MockInstance

  const inFolders = (bucket: string, ids: string[]) =>
    [...files[bucket]].filter((key) => ids.includes(key.split('/')[1]))

  const database: Record<string, (args: Args) => RpcResult> = {
    begin_project_delete: () => {
      if (project === 'gone') return refused('PJ001')
      project = 'marked'
      return {
        data: [{ project_ids: [PROJECT_ID], transcript_ids: [...transcripts], media_keys: ['unused'], waveform_keys: [], result_keys: [] }],
        error: null,
      }
    },
    transcript_delete_inventory: ({ p_ids = [] }) => ({
      data: [{
        media_keys: inFolders('media', p_ids),
        waveform_keys: inFolders('waveforms', p_ids),
        result_keys: inFolders('transcription-results', p_ids),
      }],
      error: null,
    }),
    delete_project_transcripts: ({ p_transcript_ids = [] }) => {
      if (project === 'gone') return refused('PJ001')
      const held = p_transcript_ids.filter((id) => transcripts.has(id))
      if (Object.keys(files).some((bucket) => inFolders(bucket, held).length > 0)) return refused('PJ005')
      held.forEach((id) => transcripts.delete(id))
      return { data: held.length, error: null }
    },
    finish_project_delete: () => {
      if (project === 'gone') return refused('PJ001')
      if (transcripts.size > 0) return refused('PJ004')
      project = 'gone'
      return { data: [{ deleted_projects: 1, deleted_transcripts: 0 }], error: null }
    },
  }

  const callsTo = (name: string) => rpcMock.mock.calls.filter(([called]) => called === name)
  const fill = (count: number) => {
    transcripts = new Set(Array.from({ length: count }, (_, index) => transcript(index)))
    files.media = new Set(Array.from({ length: count }, (_, index) => file(index)))
  }
  const remover = (client: string) => (bucket: string) => ({
    remove: vi.fn(async (keys: string[]) => {
      calls.push(`${client}:${bucket}`)
      const removed = keys.filter((key) => files[bucket].delete(key))
      return { data: removed.map((name) => ({ name })), error: null }
    }),
    info: vi.fn(async (key: string) =>
      files[bucket].has(key) ? { data: { name: key }, error: null } : { data: null, error: { code: 'NoSuchKey' } }
    ),
  })

  beforeEach(() => {
    vi.clearAllMocks()
    project = 'here'
    files = { media: new Set(), waveforms: new Set(), 'transcription-results': new Set() }
    fill(1)
    now = 1_000_000
    calls = []
    before = () => undefined
    after = (_name, _args, result) => result
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    getCurrentUserMock.mockResolvedValue({ id: USER, email: '' })
    rpcMock.mockImplementation(async (name: string, args: Args) => {
      calls.push(name)
      return after(name, args, before(name, args) ?? database[name](args))
    })
    storageFromMock.mockImplementation(remover('storage'))
    trustedStorageFromMock.mockImplementation(remover('trusted'))
    createAdminClientMock.mockReturnValue({ storage: { from: trustedStorageFromMock } })
  })

  afterEach(() => vi.restoreAllMocks())

  test('requires authentication before beginning', async () => {
    getCurrentUserMock.mockResolvedValue(null)

    const response = await request()

    expect(response.status).toBe(401)
    expect(await response.json()).toEqual({ error: 'Unauthorized', stage: 'begin' })
    expect(rpcMock).not.toHaveBeenCalled()
  })

  test('refuses a different owner before deletion', async () => {
    const response = await request(PROJECT_ID, 'other-user')
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ error: ACCOUNT_CHANGED_MESSAGE, code: ACCOUNT_CHANGED_CODE, stage: 'begin' })
    expect(rpcMock).not.toHaveBeenCalled()
    expect(storageFromMock).not.toHaveBeenCalled()
    expect(createAdminClientMock).not.toHaveBeenCalled()
  })

  test('rejects an invalid project id', async () => {
    const response = await request('not-a-uuid')

    expect(response.status).toBe(400)
    expect(rpcMock).not.toHaveBeenCalled()
  })

  test('marks the project, sweeps, deletes and sweeps its batch, then finishes', async () => {
    files.waveforms.add(file(0, 'waveform.json'))
    files['transcription-results'].add(file(0, 'job-1.json.gz'))

    const response = await request()

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ done: true })
    expect(calls.slice(0, 2)).toEqual(['begin_project_delete', 'transcript_delete_inventory'])
    // Results have no user policies, so the trusted client removes them.
    expect(calls.slice(2, 5).sort()).toEqual(['storage:media', 'storage:waveforms', 'trusted:transcription-results'])
    expect(calls.slice(5)).toEqual(['delete_project_transcripts', 'transcript_delete_inventory', 'finish_project_delete'])
    expect(rpcMock).toHaveBeenCalledWith('finish_project_delete', { p_id: PROJECT_ID, p_transcript_ids: [] })
    expect(project).toBe('gone')
  })

  test('deletes a large project in batches of 4', async () => {
    fill(10)

    const response = await request()

    expect(await response.json()).toEqual({ done: true })
    expect(callsTo('delete_project_transcripts').map(([, args]) => args.p_transcript_ids.length)).toEqual([4, 4, 2])
    expect(callsTo('finish_project_delete')).toHaveLength(1)
    expect(files.media.size).toBe(0)
  })

  test('a project with no transcripts goes straight to the finish', async () => {
    fill(0)

    expect(await (await request()).json()).toEqual({ done: true })
    expect(calls).toEqual(['begin_project_delete', 'finish_project_delete'])
  })

  test('maps PJ001 to gone without touching storage or finish', async () => {
    project = 'gone'

    const response = await request()

    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({ error: 'Project not found', stage: 'begin', gone: true })
    expect(storageFromMock).not.toHaveBeenCalled()
    expect(rpcMock).toHaveBeenCalledTimes(1)
  })

  test('maps an unexpected begin failure to 500 without touching storage or finish', async () => {
    before = () => refused('XX000')

    const response = await request()

    expect(response.status).toBe(500)
    expect(await response.json()).toEqual({
      error: 'The project could not be prepared for deletion.',
      stage: 'begin',
    })
    expect(storageFromMock).not.toHaveBeenCalled()
    expect(rpcMock).toHaveBeenCalledTimes(1)
    expect(project).toBe('here')
    expect(files.media.size).toBe(1)
  })

  test('fails safely when trusted storage verification is unavailable', async () => {
    createAdminClientMock.mockImplementationOnce(() => {
      throw new Error('Missing service role configuration')
    })

    const response = await request()

    expect(response.status).toBe(502)
    expect(await response.json()).toMatchObject({ stage: 'storage', remaining_transcripts: 1 })
    expect(storageFromMock).not.toHaveBeenCalled()
    expect(rpcMock).toHaveBeenCalledTimes(1)
    expect(consoleError).toHaveBeenCalledWith(
      '[projects] Trusted storage verification is unavailable:',
      expect.any(Error)
    )
  })

  test('a failure in the second batch says how many remain, and a retry finishes', async () => {
    fill(6)
    let broken = true
    storageFromMock.mockImplementation((bucket: string) => {
      const real = remover('storage')(bucket)
      return {
        ...real,
        remove: async (keys: string[]) =>
          broken && keys.includes(file(5))
            ? { data: null, error: { message: 'bucket unavailable' } }
            : real.remove(keys),
      }
    })

    const response = await request()
    const body = await response.json()

    expect(response.status).toBe(502)
    expect(body).toMatchObject({ stage: 'storage', remaining_transcripts: 2 })
    expect(body.error).not.toMatch(/nothing was deleted/i)
    expect(transcripts.size).toBe(2)
    expect(callsTo('finish_project_delete')).toHaveLength(0)

    broken = false
    expect(await (await request()).json()).toEqual({ done: true })
    expect(project).toBe('gone')
  })

  test('deletes no row while trusted verification finds an object hidden from the user client', async () => {
    const authenticatedInfo = vi.fn()
    storageFromMock.mockImplementation(() => ({
      remove: vi.fn(async () => ({ data: [], error: null })),
      info: authenticatedInfo,
    }))

    const response = await request()

    expect(response.status).toBe(502)
    expect(await response.json()).toMatchObject({ stage: 'storage', remaining_transcripts: 1 })
    expect(authenticatedInfo).not.toHaveBeenCalled()
    expect(callsTo('delete_project_transcripts')).toHaveLength(0)
  })

  test('starts no batch once its time is up, and the next request continues', async () => {
    fill(10)
    after = (name, _args, result) => {
      if (name === 'delete_project_transcripts') now += 100_000
      return result
    }

    const response = await request()

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ done: false, remaining_transcripts: 2 })
    expect(callsTo('finish_project_delete')).toHaveLength(0)

    expect(await (await request()).json()).toEqual({ done: true })
  })

  test('starts no second try at a batch once its time is up', async () => {
    before = (name) => {
      if (name !== 'delete_project_transcripts') return
      files.media.add(file(0, 'late.webm'))
      now += 180_000
    }

    expect(await (await request()).json()).toEqual({ done: false, remaining_transcripts: 1 })
    expect(callsTo('delete_project_transcripts')).toHaveLength(1)

    before = () => undefined
    expect(await (await request()).json()).toEqual({ done: true })
    expect(files.media.size).toBe(0)
  })

  test('finishes in the request that removed the last batch, however late', async () => {
    after = (name, _args, result) => {
      if (name === 'delete_project_transcripts') now += 240_000
      return result
    }

    expect(await (await request()).json()).toEqual({ done: true })
  })

  test('sweeps a batch again when a file lands before its delete', async () => {
    let landed = false
    before = (name) => {
      if (name !== 'delete_project_transcripts' || landed) return
      landed = true
      files.media.add(file(0, 'late.webm'))
    }

    expect(await (await request()).json()).toEqual({ done: true })
    expect(callsTo('delete_project_transcripts')).toHaveLength(2)
    expect(files.media.size).toBe(0)
  })

  test('gives up on a batch after three refusals, keeping its transcripts', async () => {
    before = (name) => {
      if (name === 'delete_project_transcripts') files.media.add(file(0, 'late.webm'))
    }

    const response = await request()

    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ stage: 'finish', remaining_transcripts: 1 })
    expect(callsTo('delete_project_transcripts')).toHaveLength(3)
    expect(transcripts.size).toBe(1)
  })

  test('sweeps a file that landed after the delete checked the folders', async () => {
    after = (name, _args, result) => {
      if (name === 'delete_project_transcripts') files.waveforms.add(file(0, 'waveform.json'))
      return result
    }

    expect(await (await request()).json()).toEqual({ done: true })
    expect(files.waveforms.size).toBe(0)
  })

  test.each([
    ['before it finishes', 0, { done: true }],
    ['when it runs out of time', 100_000, { done: false, remaining_transcripts: 2 }],
  ])('sweeps a file that landed in an earlier batch %s', async (_when, batchTakes, body) => {
    fill(10)
    after = (name, _args, result) => {
      if (name !== 'delete_project_transcripts') return result
      now += batchTakes
      // During the second batch, into the folder of one the first deleted.
      if (transcripts.size === 2) files.media.add(file(0, 'late.webm'))
      return result
    }

    expect(await (await request()).json()).toEqual(body)
    expect(files.media.has(file(0, 'late.webm'))).toBe(false)
  })

  test('a failed sweep after a batch is logged, and the delete carries on', async () => {
    after = (name, _args, result) =>
      name === 'transcript_delete_inventory' && transcripts.size === 0
        ? { data: null, error: { message: 'inventory unavailable' } }
        : result

    const response = await request()

    expect(await response.json()).toEqual({ done: true })
    expect(consoleError).toHaveBeenCalledWith(
      `[transcripts] Post-delete sweep failed for ${transcript(0)}:`,
      expect.objectContaining({ message: 'inventory unavailable' })
    )
  })

  test('two overlapping requests both end with the project gone', async () => {
    fill(10)

    const responses = await Promise.all([request(), request()])
    const bodies = await Promise.all(responses.map((response) => response.json()))

    for (const body of bodies) expect(body.done === true || body.gone === true).toBe(true)
    expect(bodies.some((body) => body.done === true)).toBe(true)
    expect(transcripts.size).toBe(0)
    expect(project).toBe('gone')
  })

  test.each(['delete_project_transcripts', 'finish_project_delete'])(
    'a project gone by the time of %s is reported as gone',
    async (step) => {
      before = (name) => {
        if (name === step) project = 'gone'
      }

      const response = await request()

      expect(response.status).toBe(404)
      expect(await response.json()).toEqual({
        error: 'Project not found',
        stage: 'finish',
        gone: true,
        remaining_transcripts: 0,
      })
    }
  )

  test('a batch whose answer is lost gives no count, and a retry finishes', async () => {
    fill(6)
    after = (name, _args, result) =>
      name === 'delete_project_transcripts' ? { data: null, error: LOST } : result

    const response = await request()
    const body = await response.json()

    expect(response.status).toBe(500)
    expect(body.stage).toBe('finish')
    expect(body).not.toHaveProperty('remaining_transcripts')
    expect(transcripts.size).toBe(2)

    after = (_name, _args, result) => result
    expect(await (await request()).json()).toEqual({ done: true })
  })

  test('a batch the database refuses says how many remain', async () => {
    before = (name) => (name === 'delete_project_transcripts' ? refused('XX000') : undefined)

    const response = await request()

    expect(response.status).toBe(500)
    expect(await response.json()).toMatchObject({ stage: 'finish', remaining_transcripts: 1 })
    expect(callsTo('finish_project_delete')).toHaveLength(0)
    expect(transcripts.size).toBe(1)
  })

  test('a finish whose answer is lost is found gone by the retry', async () => {
    after = (name, _args, result) =>
      name === 'finish_project_delete' ? { data: null, error: LOST } : result

    const response = await request()
    expect(response.status).toBe(500)
    expect(await response.json()).toMatchObject({ stage: 'finish', remaining_transcripts: 0 })

    const retry = await request()
    expect(retry.status).toBe(404)
    expect(await retry.json()).toMatchObject({ gone: true })
  })

  test('maps PJ004 to a retryable finish conflict', async () => {
    before = (name) => (name === 'finish_project_delete' ? refused('PJ004') : undefined)

    const response = await request()

    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ stage: 'finish' })
    expect(project).toBe('marked')
  })

  test.each([
    ['a batch', 6, 2],
    ['the last batch', 4, 0],
  ])('a request cut off right after %s commits is finished by the next', async (_batch, count, left) => {
    fill(count)
    after = (name, _args, result) => {
      if (name === 'delete_project_transcripts') throw new Error('the server stopped')
      return result
    }

    await expect(request()).rejects.toThrow('the server stopped')
    expect(transcripts.size).toBe(left)
    expect(project).toBe('marked')

    after = (_name, _args, result) => result
    expect(await (await request()).json()).toEqual({ done: true })
    expect(project).toBe('gone')
  })
})
