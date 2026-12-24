/** @vitest-environment node */
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest'
import { warmRoutes } from '@/lib/dev/warm-routes'

const ORIGIN = 'http://dev.test'
const answer = (result: unknown) => new Response(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: 1, result })}\n\n`)
const text = (value: unknown, isError = false) => answer({ isError, content: [{ type: 'text', text: JSON.stringify(value) }] })

describe('warmRoutes', () => {
  const realFetch = global.fetch
  let compiled: string[]
  let requested: string[]
  let log: MockInstance
  let warn: MockInstance

  beforeEach(() => {
    compiled = []
    requested = []
    log = vi.spyOn(console, 'log').mockImplementation(() => {})
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    global.fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (!init) {
        requested.push(url.replace(ORIGIN, ''))
        return new Response('')
      }
      const { params } = JSON.parse(String(init.body))
      if (params.name === 'get_routes') {
        return text({ appRouter: ['/', '/api/a', '/api/inngest', '/api/webhooks/b', '/auth', '/broken', '/gone', '/icon.svg', '/people'] })
      }
      const route = params.arguments.routeSpecifier
      compiled.push(route)
      if (route === '/gone') return text({ notFound: true }, true)
      return text({ routeSpecifier: route, issues: route === '/broken' ? [{ severity: 'error' }] : [{ severity: 'warning' }] })
    }) as unknown as typeof fetch
  })

  afterEach(() => {
    global.fetch = realFetch
    vi.restoreAllMocks()
  })

  it('compiles the app pages only', async () => {
    await warmRoutes(ORIGIN)
    expect(compiled).toEqual(['/', '/broken', '/gone', '/people'])
    expect(requested).toEqual(['/auth', expect.stringMatching(/media-url$/), expect.stringMatching(/waveform-url$/)])
  })

  it('counts only the pages that compiled, and names the others', async () => {
    await warmRoutes(ORIGIN)
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/^✓ Warmed 2 of 4 pages in /))
    expect(warn).toHaveBeenCalledWith('Could not warm /broken, /gone')
  })

  it('never throws when the dev server has no such tool', async () => {
    global.fetch = vi.fn(async () => new Response('Not found', { status: 404 })) as unknown as typeof fetch
    await expect(warmRoutes(ORIGIN)).resolves.toBeUndefined()
    expect(log).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledTimes(1)
  })
})
