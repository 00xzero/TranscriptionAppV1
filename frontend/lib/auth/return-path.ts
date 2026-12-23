// A path to send someone after sign-in, kept to this app and never an auth
// route. One too long to carry through sign-in (in a URL, and in an attempt's
// cookie) is dropped; ours are under 100 characters.
const MAX_LENGTH = 500

export function safeReturnPath(path: string | null | undefined): string {
  if (!path || !path.startsWith('/') || path.startsWith('//') || path.startsWith('/\\')) return '/'
  const base = 'https://app.invalid'
  const url = new URL(path, base)
  if (url.origin !== base) return '/'
  if (url.pathname === '/auth' || url.pathname.startsWith('/auth/')) return '/'
  // Measured as the URL encodes it: an accent is six characters, not one.
  const safe = `${url.pathname}${url.search}`
  return safe.length > MAX_LENGTH ? '/' : safe
}
