/** @vitest-environment node */
import { describe, expect, test, vi } from 'vitest'

/** The mode the shared client starts in with these settings. */
async function modeWith(env: Record<string, string>) {
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value)
  vi.resetModules()
  return ((await import('@/infra/inngest/client')).inngest as unknown as { mode: string }).mode
}

describe('Inngest dev mode', () => {
  test('is on locally with INNGEST_DEV=1', async () => {
    expect(await modeWith({ INNGEST_DEV: '1', VERCEL_ENV: '' })).toBe('dev')
  })

  test.each(['production', 'preview'])('is never on in a %s deployment, whose endpoint must check signatures', async (VERCEL_ENV) => {
    expect(await modeWith({ INNGEST_DEV: '1', VERCEL_ENV })).toBe('cloud')
  })
})
