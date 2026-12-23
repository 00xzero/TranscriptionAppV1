/**
 * Development only. `next dev` compiles a route when it is first visited, so
 * after every start each page and API route was slow once. This compiles them
 * all in the background instead, pages first, through the dev server's own
 * `compile_route` tool: no request reaches the route, so it needs no sign-in
 * and runs none of its code.
 */

// The few real requests, made signed out. /auth loads the proxy and React's
// server rendering, which compiling alone does not. The editor waits for the
// other two before it shows a transcript, and in development the first request
// to a route with an [id] also waits for a process Next starts to look for
// static paths. Signed out, they answer 401 without reading the database.
const NO_TRANSCRIPT = '00000000-0000-0000-0000-000000000000'
const EDITOR_REQUESTS = ['media-url', 'waveform-url'].map((name) => `/api/transcripts/${NO_TRANSCRIPT}/${name}`)

type ToolResponse = { result?: { isError?: boolean; content?: { text?: string }[] }; error?: { message?: string } }

async function callDevTool(origin: string, name: string, args: Record<string, string> = {}): Promise<unknown> {
  const response = await fetch(`${origin}/_next/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  })
  const body = await response.text()
  // The answer comes as one server-sent event.
  const { result, error } = JSON.parse(body.match(/^data: (.*)$/m)?.[1] ?? body) as ToolResponse
  const text = result?.content?.[0]?.text
  if (!text || result?.isError) throw new Error(text ?? error?.message ?? `${name} answered ${response.status}`)
  return JSON.parse(text)
}

const request = (url: string) => fetch(url).then((response) => response.arrayBuffer())
const isPage = (route: string) => !route.startsWith('/api/') && !route.startsWith('/auth')

export async function warmRoutes(origin = `http://127.0.0.1:${process.env.PORT ?? 3000}`): Promise<void> {
  const startedAt = Date.now()
  try {
    const { appRouter } = await callDevTool(origin, 'get_routes') as { appRouter: string[] }
    await request(`${origin}/auth`)
    // One at a time, so a page someone is waiting for is not held up. A route
    // that doesn't compile says so when it is visited.
    for (const route of [...appRouter.filter(isPage), ...appRouter.filter((route) => !isPage(route))]) {
      await callDevTool(origin, 'compile_route', { routeSpecifier: route }).catch(() => undefined)
    }
    await Promise.all(EDITOR_REQUESTS.map((path) => request(`${origin}${path}`)))
    console.log(`✓ Warmed ${appRouter.length} routes in ${((Date.now() - startedAt) / 1000).toFixed(1)}s`)
  } catch (error) {
    // Pages still compile when visited, as they would without this.
    console.warn('Could not warm the routes:', error)
  }
}
