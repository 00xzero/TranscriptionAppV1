/** @vitest-environment node */
import { afterAll, beforeEach, expect, test, vi } from 'vitest'

import { findLoggedRequest, listLoggedRequests, readLoggedRequest } from '@/infra/deepgram/request-log'

const PATH = '/v1/listen?model=nova-3&callback=https%3A%2F%2Fdeepgram%3Ahush%40app.test&keyterm=Private+Name' +
  '&extra=transcript_id%3At-1&extra=job_id%3Aj-1&extra=user_id%3Au-1'
const logged = (over: Record<string, unknown> = {}) => ({
  request_id: 'req-1', created: '2026-12-24T01:25:20Z', path: PATH,
  response: { code: 200, completed: '2026-12-24T01:25:21Z' }, callback: { attempts: 10, code: 500 }, ...over,
})

const ENV = { ...process.env }
const realFetch = global.fetch
const mockFetch = vi.fn()
/** Answers `/projects`, then each later call with the next of `answers`. */
function serve(...answers: unknown[]) {
  mockFetch.mockReset()
  for (const body of [{ projects: [{ project_id: 'p-1' }] }, ...answers]) mockFetch.mockResolvedValueOnce(Response.json(body))
}

beforeEach(() => {
  process.env = { ...ENV, DEEPGRAM_LOGS_API_KEY: 'logs-key' }
  global.fetch = mockFetch as unknown as typeof fetch
})
afterAll(() => {
  process.env = ENV
  global.fetch = realFetch
})

test('a logged request gives our own ids and its callback, and nothing else of its address', () => {
  const request = readLoggedRequest(logged())
  expect(request).toEqual({
    requestId: 'req-1', created: '2026-12-24T01:25:20Z', transcriptId: 't-1', jobId: 'j-1',
    report: { kind: 'known', status: 'completed', error: null, callback: { attempts: 10, code: 500, delivered: false } },
  })
  expect(JSON.stringify(request)).not.toMatch(/hush|Private/)
})

test.each([
  ['delivered', { callback: { attempts: 1, code: 200, completed: 'x' } }, { status: 'completed', callback: { attempts: 1, code: 200, delivered: true } }],
  ['never answered', { callback: { attempts: 10 } }, { callback: { attempts: 10, code: null, delivered: false } }],
  ['still running', { response: null, callback: null }, { status: 'running', callback: { attempts: null, code: null, delivered: null } }],
  ['refused by Deepgram', { response: { code: 400 } }, { status: 'error', error: 'Deepgram answered 400' }],
])('a request %s', (_label, over, report) => {
  expect(readLoggedRequest(logged(over)).report).toMatchObject(report)
})

test('a request Deepgram does not know is answered with null, not an error', async () => {
  serve(null)
  expect(await findLoggedRequest('req-9')).toBeNull()
})

test('reads every page, with the logs key', async () => {
  serve({ requests: Array.from({ length: 100 }, () => logged()) }, { requests: [logged({ request_id: 'last' })] })
  const requests = await listLoggedRequests(new Date('2026-12-20T10:00:00Z'))
  expect(requests).toHaveLength(101)
  expect(requests.at(-1)?.requestId).toBe('last')
  expect(mockFetch.mock.calls[2][0]).toContain('start=2026-12-20&limit=100&page=1')
  expect(mockFetch.mock.calls[2][1].headers.Authorization).toBe('Token logs-key')
})

test('a missing or refused key is an error, never "no record"', async () => {
  mockFetch.mockReset()
  mockFetch.mockResolvedValueOnce(new Response('{}', { status: 403 }))
  await expect(findLoggedRequest('req-1')).rejects.toThrow('403')
  delete process.env.DEEPGRAM_LOGS_API_KEY
  await expect(findLoggedRequest('req-1')).rejects.toThrow('DEEPGRAM_LOGS_API_KEY')
})
