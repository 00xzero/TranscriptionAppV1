/** @vitest-environment node */
import { afterAll, beforeEach, expect, test, vi } from 'vitest'

import { NextRequest } from 'next/server'

vi.mock('@/infra/supabase/admin', () => ({
  createAdminClient: () => ({ from: () => ({ select: () => ({ limit: async () => ({ error: null }) }) }) }),
}))

import { GET } from '@/app/api/webhooks/deepgram/health/route'

const ENV = { ...process.env }
const URL = 'http://localhost:3000/api/webhooks/deepgram/health'

beforeEach(() => {
  process.env = {
    ...ENV,
    WEBHOOK_HEALTHCHECK_SECRET: 'health-secret',
    DEEPGRAM_API_KEY: 'key',
    INNGEST_EVENT_KEY: 'key',
    NEXT_PUBLIC_APP_URL: 'https://app.example',
  }
  delete process.env.DEEPGRAM_CALLBACK_URL
})

afterAll(() => {
  process.env = ENV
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
