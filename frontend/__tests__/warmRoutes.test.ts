/** @jest-environment node */
import { warmRoutes } from '@/lib/dev/warm-routes'

const ORIGIN = 'http://dev.test'
const answer = (result: unknown) => new Response(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: 1, result })}\n\n`)
const text = (value: unknown, isError = false) => answer({ isError, content: [{ type: 'text', text: JSON.stringify(value) }] })

describe('warmRoutes', () => {
  const realFetch = global.fetch
  let compiled: string[]
  let requested: string[]

  beforeEach(() => {
    compiled = []
    requested = []
    jest.spyOn(console, 'log').mockImplementation(() => {})
    global.fetch = jest.fn(async (url: string, init?: RequestInit) => {
      if (!init) {
        requested.push(url.replace(ORIGIN, ''))
        return new Response('')
      }
      const { params } = JSON.parse(String(init.body))
      if (params.name === 'get_routes') return text({ appRouter: ['/api/a', '/auth', '/broken', '/people'] })
      compiled.push(params.arguments.routeSpecifier)
      return text({}, params.arguments.routeSpecifier === '/broken')
    }) as unknown as typeof fetch
  })

  afterEach(() => {
    global.fetch = realFetch
    jest.restoreAllMocks()
  })

  it('compiles every route, pages first, past one that fails', async () => {
    await warmRoutes(ORIGIN)
    expect(compiled).toEqual(['/broken', '/people', '/api/a', '/auth'])
    expect(requested[0]).toBe('/auth')
  })

  it('never throws when the dev server has no such tool', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    global.fetch = jest.fn(async () => new Response('Not found', { status: 404 })) as unknown as typeof fetch
    await expect(warmRoutes(ORIGIN)).resolves.toBeUndefined()
    expect(warn).toHaveBeenCalledTimes(1)
  })
})
