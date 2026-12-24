/** @vitest-environment node */
import { expect, test, vi } from 'vitest'
import { StorageClient } from '@supabase/storage-js'
import { transferToStorage } from '@/lib/capture/storageTransfer'

vi.mock('@/infra/workos/access-token', () => ({ getAccessToken: vi.fn(async () => 'fixture-token') }))

/** Uploads through the installed Storage library, which takes the type from the File, not its options. */
async function sentFile(name: string, reportedType: string, contentType: string) {
  let body: FormData | undefined
  const storage = new StorageClient('http://localhost/storage/v1', {}, async (_url, init) => {
    body = init?.body as FormData
    return Response.json({ Id: 'id', Key: 'media/key' })
  })
  const file = new File(['sound'], name, { type: reportedType, lastModified: 1 })
  await transferToStorage({ storage } as never, `u/t/${name}`, file, { userId: 'u', contentType, upsert: true })
  const sent = body!.get('') as File
  return { sent, text: await sent.text() }
}

test.each([
  ['a wrong type', 'talk.mp3', 'application/octet-stream', 'audio/mpeg'],
  ['no type', 'talk.m4a', '', 'audio/mp4'],
  ['an alias Storage refuses', 'talk.wav', 'audio/wave', 'audio/wav'],
])('a small file reported with %s is sent with the worked-out one', async (_case, name, reported, expected) => {
  const { sent, text } = await sentFile(name, reported, expected)
  expect(sent.type).toBe(expected)
  expect(sent.name).toBe(name)
  expect(text).toBe('sound')
})

test.each([
  ['talk.mp3', 'audio/mpeg'],
  ['recording.webm', 'audio/webm'],
  ['recording.mp4', 'audio/mp4'],
])('%s already typed %s is sent as it is', async (name, type) => {
  const { sent, text } = await sentFile(name, type, type)
  expect(sent.type).toBe(type)
  expect(text).toBe('sound')
})
