import 'server-only'

import { NextResponse } from 'next/server'

type CookieOptions = Parameters<NextResponse['cookies']['set']>[2]

/** A cookie as its whole `Set-Cookie` line, attributes included, as Next writes it. */
export function setCookieLine(name: string, value: string, options: CookieOptions): string {
  const carrier = new NextResponse()
  carrier.cookies.set(name, value, options)
  return carrier.headers.getSetCookie()[0]
}
