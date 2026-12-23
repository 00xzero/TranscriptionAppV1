/** Our sign-in page, coming back to `next` (a path on this app) afterwards. */
export function signInPath(next: string): string {
  return next === '/' ? '/auth' : `/auth?${new URLSearchParams({ next })}`
}

/** A full page load, not the router: nothing of this signed-out page may carry on. */
export function goToSignIn(): void {
  window.location.replace(signInPath(`${window.location.pathname}${window.location.search}`))
}
