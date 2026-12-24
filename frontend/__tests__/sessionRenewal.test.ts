/** @vitest-environment node */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { NextRequest } from 'next/server'
import { createClient } from '@/infra/supabase/server'
import { POST as createTranscript } from '@/app/api/transcripts/route'
import { POST as startTranscript } from '@/app/api/transcripts/[id]/start/route'
import { GET as mediaUrl } from '@/app/api/transcripts/[id]/media-url/route'
import { GET as waveformUrl } from '@/app/api/transcripts/[id]/waveform-url/route'
import { GET as exportText } from '@/app/api/transcripts/[id]/export/txt/route'
import { POST as deleteTranscript } from '@/app/api/transcripts/[id]/delete/route'
import { POST as deleteProject } from '@/app/api/projects/[id]/delete/route'

vi.mock('@/infra/supabase/server', () => ({ createClient: vi.fn() }))

// Renewing the session makes a request wait for WorkOS. Only the deletes can
// outlast the token the proxy hands them.
describe('which routes renew the session', () => {
  const context = { params: Promise.resolve({ id: '00000000-0000-4000-8000-000000000001' }) }
  const request = (method: string) => new NextRequest('http://localhost:3000/api', { method })

  /** How the route opened its client; the rest of the route is not run. */
  async function clientOptions(route: () => Promise<unknown>) {
    vi.mocked(createClient).mockReset().mockRejectedValue(new Error('stop here'))
    await route().catch(() => {})
    expect(createClient).toHaveBeenCalledTimes(1)
    return vi.mocked(createClient).mock.calls[0][0]
  }

  beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}) })
  afterEach(() => vi.restoreAllMocks())

  test.each([
    ['create', () => createTranscript(request('POST'))],
    ['start', () => startTranscript(request('POST'), context)],
    ['media URL', () => mediaUrl(request('GET'), context)],
    ['waveform URL', () => waveformUrl(request('GET'), context)],
    ['export', () => exportText(request('GET'), context)],
  ])('%s does not', async (_name, route) => {
    expect(await clientOptions(route)).toBeUndefined()
  })

  test.each([
    ['transcript delete', () => deleteTranscript(request('POST'), context)],
    ['project delete', () => deleteProject(request('POST'), context)],
  ])('%s does', async (_name, route) => {
    expect(await clientOptions(route)).toEqual({ refreshSession: true })
  })
})
