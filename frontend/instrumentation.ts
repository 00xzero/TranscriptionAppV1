/** Next runs this once each time a server starts, before its first request. */
export async function register() {
  if (process.env.NODE_ENV === 'development' && process.env.NEXT_RUNTIME === 'nodejs') {
    const { warmRoutes } = await import('@/lib/dev/warm-routes')
    // Not awaited: the server answers nothing, this included, until register returns.
    void warmRoutes()
  }
}
