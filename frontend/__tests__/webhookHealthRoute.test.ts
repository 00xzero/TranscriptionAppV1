/** @vitest-environment node */
import { beforeEach, expect, test, vi } from 'vitest'

import { NextRequest } from 'next/server'

vi.mock('@/infra/supabase/admin', () => ({
  createAdminClient: () => ({ from: () => ({ select: () => ({ limit: async () => ({ error: null }) }) }) }),
}))

import { GET } from '@/app/api/webhooks/deepgram/health/route'

const URL = 'http://localhost:3000/api/webhooks/deepgram/health'

beforeEach(() => {
  vi.stubEnv('WEBHOOK_HEALTHCHECK_SECRET', 'health-secret')
  vi.stubEnv('DEEPGRAM_API_KEY', 'key')
  vi.stubEnv('INNGEST_EVENT_KEY', 'key')
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://app.example')
  vi.stubEnv('DEEPGRAM_CALLBACK_URL', undefined)
})

test('is healthy with the public address alone, as in production', async () => {
  const response = await GET(new NextRequest(URL, { headers: { 'x-health-token': 'health-secret' } }))

  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({ status: 'healthy' })
})

test.each([
  ['a wrong token', URL, { 'x-health-token': 'wrong' }],
  ['no token', URL, {}],
  ['the token in the address', `${URL}?token=health-secret`, {}],
])('refuses %s', async (_case, url, headers) => {
  expect((await GET(new NextRequest(url, { headers: headers as Record<string, string> }))).status).toBe(401)
})
