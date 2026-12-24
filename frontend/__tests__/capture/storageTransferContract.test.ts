/** @vitest-environment node */
import { expect, test, vi } from 'vitest'
import http from 'node:http'
import { transferToStorage } from '@/lib/capture/storageTransfer'

// Only authentication is replaced. Use the installed, unmocked TUS client over TCP.
vi.mock('@/infra/workos/access-token', () => ({ getAccessToken: vi.fn(async () => 'fixture-token') }))
const CHUNK = 6 * 1024 * 1024
vi.setConfig({ testTimeout: 20_000 })

async function exercise(failures: number, advance: boolean) {
  const size = (failures + 1) * CHUNK
  const bytes = Buffer.alloc(size) as Buffer & { size: number }
  Object.defineProperty(bytes, 'size', { value: size })
  let offset = 0
  let errors = 0
  let patches = 0
  const failed = new Set<number>()
  const server = http.createServer((req, res) => {
    let sent = 0
    req.on('data', chunk => { sent += chunk.length })
    req.on('end', () => {
      res.setHeader('Tus-Resumable', '1.0.0')
      if (req.method === 'POST') {
        offset = sent
        res.writeHead(201, { Location: '/storage/v1/upload/resumable/fixture', 'Upload-Offset': String(offset) })
      } else if (req.method === 'HEAD') {
        res.writeHead(200, { 'Upload-Offset': String(offset), 'Upload-Length': String(size) })
      } else if (req.method === 'PATCH') {
        patches++
        const position = Number(req.headers['upload-offset'])
        expect(position).toBe(offset)
        if (!advance || !failed.has(position)) {
          failed.add(position); errors++; res.writeHead(500)
        } else {
          offset += sent
          res.writeHead(204, { 'Upload-Offset': String(offset) })
        }
      } else res.writeHead(405)
      res.end()
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address() as { port: number }
  const oldUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const oldKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  process.env.NEXT_PUBLIC_SUPABASE_URL = `http://127.0.0.1:${address.port}`
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'fixture-anon'
  try {
    let error: unknown
    try {
      await transferToStorage({} as never, 'u/t/fixture.webm', bytes as unknown as File,
        { userId: 'u', contentType: 'audio/webm', upsert: true })
    } catch (caught) { error = caught }
    return { errors, patches, offset, size, error }
  } finally {
    if (oldUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL
    else process.env.NEXT_PUBLIC_SUPABASE_URL = oldUrl
    if (oldKey === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
    else process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = oldKey
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
  }
}

test.each([5, 8])('%s separated chunk failures finish with the real installed client', async count => {
  const result = await exercise(count, true)
  expect(result.error).toBeUndefined()
  expect(result.errors).toBe(count)
  expect(result.offset).toBe(result.size)
})
test('four retries without accepted progress still stop', async () => {
  const result = await exercise(1, false)
  expect(result.error).toBeInstanceOf(Error)
  expect(result.errors).toBe(5) // Original request plus four bounded retries.
  expect(result.offset).toBe(CHUNK)
})
