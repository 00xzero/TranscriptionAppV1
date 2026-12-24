/** @vitest-environment node */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

const getCurrentUserMock = vi.fn()
const singleMock = vi.fn()
const createSignedUrlMock = vi.fn()
const bucketMock = vi.fn((_bucket: string) => ({ createSignedUrl: createSignedUrlMock }))

vi.mock('@/lib/auth/current-user.server', () => ({
  getCurrentUser: () => getCurrentUserMock(),
}))

vi.mock('@/infra/supabase/server', () => ({
  createClient: async () => ({
    from: () => ({ select: () => ({ eq: () => ({ single: singleMock }) }) }),
    storage: { from: bucketMock },
  }),
}))

import { NextRequest } from 'next/server'
import { GET as mediaUrl } from '@/app/api/transcripts/[id]/media-url/route'
import { GET as waveformUrl } from '@/app/api/transcripts/[id]/waveform-url/route'

const ID = '11111111-1111-4111-8111-111111111111'
const USER = '22222222-2222-4222-8222-222222222222'
const MEDIA_KEY = `${USER}/${ID}/audio.m4a`
const WAVEFORM_KEY = `${USER}/${ID}/waveform.json`

const call = (route: typeof mediaUrl) =>
  route(new NextRequest(`http://localhost:3000/api/transcripts/${ID}`), { params: Promise.resolve({ id: ID }) })
const row = (fields: Record<string, unknown>) => singleMock.mockResolvedValue({ data: { id: ID, ...fields }, error: null })
const media = (fields = {}) => row({ status: 'completed', source_object_key: MEDIA_KEY, ...fields })
const waveform = (fields = {}) =>
  row({ user_id: USER, waveform_status: 'ready', waveform_object_key: WAVEFORM_KEY, ...fields })

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  getCurrentUserMock.mockResolvedValue({ id: USER, email: 'someone@example.com' })
  createSignedUrlMock.mockResolvedValue({ data: { signedUrl: 'https://storage.example/signed' }, error: null })
})

afterEach(() => vi.restoreAllMocks())

describe.each([
  // Long enough to listen through; a player asks for more of the file as it goes.
  ['media', mediaUrl, media, MEDIA_KEY, 'media', 3600],
  ['waveform', waveformUrl, waveform, WAVEFORM_KEY, 'waveforms', 600],
] as const)('%s URL', (_name, route, found, key, bucket, seconds) => {
  test('signs the stored file', async () => {
    found()

    const response = await call(route)

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ url: 'https://storage.example/signed' })
    expect(bucketMock).toHaveBeenCalledWith(bucket)
    expect(createSignedUrlMock).toHaveBeenCalledWith(key, seconds)
  })

  test('refuses someone signed out before reading anything', async () => {
    found()
    getCurrentUserMock.mockResolvedValue(null)

    expect((await call(route)).status).toBe(401)
    expect(singleMock).not.toHaveBeenCalled()
    expect(createSignedUrlMock).not.toHaveBeenCalled()
  })

  // RLS hides other people's rows, so theirs looks the same as none.
  test('answers 404 for a transcript the person cannot see', async () => {
    singleMock.mockResolvedValue({ data: null, error: { code: 'PGRST116' } })

    expect((await call(route)).status).toBe(404)
    expect(createSignedUrlMock).not.toHaveBeenCalled()
  })

  test('answers 500 without a URL when Storage cannot sign', async () => {
    found()
    createSignedUrlMock.mockResolvedValue({ data: null, error: { message: 'storage detail' } })

    const response = await call(route)

    expect(response.status).toBe(500)
    expect(await response.text()).not.toContain('storage detail')
  })
})

// Until then, media preparation may replace and delete the file.
test.each(['created', 'queued', 'processing', 'error'])('media URL refuses a transcript that is %s', async (status) => {
  media({ status })

  expect((await call(mediaUrl)).status).toBe(409)
  expect(createSignedUrlMock).not.toHaveBeenCalled()
})

test('media URL answers 404 when no file is linked', async () => {
  media({ source_object_key: null })

  expect((await call(mediaUrl)).status).toBe(404)
  expect(createSignedUrlMock).not.toHaveBeenCalled()
})

test.each([
  ['is not ready', { waveform_status: 'processing' }],
  ['has no file', { waveform_object_key: null }],
  ["points into another person's folder", { waveform_object_key: `someone-else/${ID}/waveform.json` }],
  ['points at another file', { waveform_object_key: `${USER}/${ID}/audio.m4a` }],
])('waveform URL refuses one that %s', async (_case, fields) => {
  waveform(fields)

  expect((await call(waveformUrl)).status).toBe(404)
  expect(createSignedUrlMock).not.toHaveBeenCalled()
})
