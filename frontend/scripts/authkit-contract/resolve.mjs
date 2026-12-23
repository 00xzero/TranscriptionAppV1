import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const ROOT = new URL('../../', import.meta.url)

/** Our own `@/…` and extensionless relative imports, as tsconfig resolves them. */
function ownFile(specifier, parentURL) {
  const own = parentURL?.startsWith(ROOT.href) && !parentURL.includes('/node_modules/')
  const url = specifier.startsWith('@/') ? new URL(specifier.slice(2), ROOT)
    : own && specifier.startsWith('.') ? new URL(specifier, parentURL) : null
  return url && existsSync(fileURLToPath(`${url.href}.ts`)) ? `${url.href}.ts` : null
}

// Node's ESM loader hooks for running AuthKit and our proxy outside Next:
// Next's extensionless subpath imports (`next/cache`) get their `.js`, our own
// get their `.ts`, and `server-only` gets the empty module Next itself uses on
// the server.
export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'server-only') return nextResolve('next/dist/compiled/server-only/empty.js', context)
  const own = ownFile(specifier, context.parentURL)
  if (own) return nextResolve(own, context)
  try {
    return await nextResolve(specifier, context)
  } catch (error) {
    if (/^next\/[^.]+$/.test(specifier)) return nextResolve(`${specifier}.js`, context)
    throw error
  }
}
