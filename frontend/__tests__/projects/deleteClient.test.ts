/** @vitest-environment node */
import { beforeEach, describe, expect, test, vi } from 'vitest'

import {
  DeleteProjectRequestError,
  deleteProjectRequest,
} from '@/lib/projects/delete-client'

vi.mock('@/infra/workos/access-token', () => ({
  getAccessToken: vi.fn(async () => 'token-for-a'),
  notifyAccountChanged: vi.fn(),
}))

import { ACCOUNT_CHANGED_CODE, AccountChangedError, EXPECTED_USER_HEADER } from '@/lib/auth/account-boundary'
import { notifyAccountChanged } from '@/infra/workos/access-token'

const fetchMock = vi.fn()

describe('deleteProjectRequest', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    global.fetch = fetchMock
  })

  test('account changes propagate before domain parsing and never count as gone', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ code: ACCOUNT_CHANGED_CODE, error: 'Account changed', gone: true, stage: 'begin' }, { status: 409 }))
    await expect(deleteProjectRequest('project-1', 'a')).rejects.toBeInstanceOf(AccountChangedError)
    expect(notifyAccountChanged).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(new Headers(fetchMock.mock.calls[0][1].headers).get(EXPECTED_USER_HEADER)).toBe('a')
  })

  test('resolves once the project is deleted', async () => {
    fetchMock.mockResolvedValue(Response.json({ done: true }))

    await expect(deleteProjectRequest('project-1', 'a')).resolves.toBeUndefined()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledWith('/api/projects/project-1/delete', { method: 'POST', headers: expect.any(Headers) })
  })

  const left = (remaining: number) => Response.json({ done: false, remaining_transcripts: remaining })

  test('sends another request until the project is deleted, each for the account that started', async () => {
    fetchMock
      .mockResolvedValueOnce(left(75))
      .mockResolvedValueOnce(left(50))
      .mockResolvedValueOnce(Response.json({ done: true }))

    await expect(deleteProjectRequest('project-1', 'a')).resolves.toBeUndefined()

    expect(fetchMock).toHaveBeenCalledTimes(3)
    for (const [, init] of fetchMock.mock.calls) {
      expect(new Headers(init.headers).get(EXPECTED_USER_HEADER)).toBe('a')
    }
  })

  test('gives up when the number left has not fallen since the request before', async () => {
    fetchMock.mockResolvedValueOnce(left(50)).mockResolvedValueOnce(left(50))

    await expect(deleteProjectRequest('project-1', 'a')).rejects.toMatchObject({
      name: 'DeleteProjectRequestError',
      remainingTranscripts: 50,
      gone: false,
    } satisfies Partial<DeleteProjectRequestError>)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  test('stops when the account changes between requests', async () => {
    fetchMock
      .mockResolvedValueOnce(left(50))
      .mockResolvedValueOnce(Response.json({ code: ACCOUNT_CHANGED_CODE, error: 'Account changed', stage: 'begin' }, { status: 409 }))

    await expect(deleteProjectRequest('project-1', 'a')).rejects.toBeInstanceOf(AccountChangedError)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  test('a project gone between requests is reported as gone', async () => {
    fetchMock
      .mockResolvedValueOnce(left(50))
      .mockResolvedValueOnce(Response.json({ error: 'Project not found', stage: 'begin', gone: true }, { status: 404 }))

    await expect(deleteProjectRequest('project-1', 'a')).rejects.toMatchObject({ gone: true })
  })

  test('throws a typed error carrying the stage and how many remain', async () => {
    fetchMock.mockResolvedValue(Response.json({
      error: 'storage failed',
      stage: 'storage',
      remaining_transcripts: 7,
    }, { status: 502 }))

    await expect(deleteProjectRequest('project-1', 'a')).rejects.toMatchObject({
      name: 'DeleteProjectRequestError',
      status: 502,
      stage: 'storage',
      remainingTranscripts: 7,
      gone: false,
    } satisfies Partial<DeleteProjectRequestError>)
  })

  test('exposes gone for an already-completed finish', async () => {
    fetchMock.mockResolvedValue(Response.json({
      error: 'Project not found',
      stage: 'finish',
      gone: true,
      remaining_transcripts: 0,
    }, { status: 404 }))

    await expect(deleteProjectRequest('project-1', 'a')).rejects.toMatchObject({
      name: 'DeleteProjectRequestError',
      status: 404,
      stage: 'finish',
      gone: true,
      remainingTranscripts: 0,
    } satisfies Partial<DeleteProjectRequestError>)
  })

  test('keeps malformed server responses inside the typed error boundary', async () => {
    const parseError = new SyntaxError('Unexpected token <')
    const response = new Response('<html>unavailable</html>', { status: 504 })
    vi.spyOn(response, 'json').mockRejectedValue(parseError)
    fetchMock.mockResolvedValue(response)

    await expect(deleteProjectRequest('project-1', 'a')).rejects.toMatchObject({
      name: 'DeleteProjectRequestError',
      status: 504,
      stage: null,
      gone: false,
      cause: parseError,
    } satisfies Partial<DeleteProjectRequestError>)
  })
})
